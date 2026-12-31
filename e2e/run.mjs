// End-to-end test against the real Supabase project, driving headless Chrome through a
// local build. It creates a temporary account with made-up decisions, and always removes
// that account and its history afterward.
//
//   npm run build && npm run e2e -- <folder for screenshots>
//
// Serve the build first with the test account allowed, pinned to a Monday so nothing in
// the week of Nov 2 has passed, plus a second server pinned to the Wednesday after, for
// the checks on days that have passed:
//   ALLOWED_EMAILS=dew2-e2e@example.com DEW_TODAY=2026-11-02 npx next start --port 3400
//   ALLOWED_EMAILS=dew2-e2e@example.com DEW_TODAY=2026-11-11 npx next start --port 3401
//
// Set E2E_OWNER_EMAIL to your real account, which the suite checks is left untouched.

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const outDir = process.argv[2] ?? "/tmp/dew2-e2e";
mkdirSync(outDir, { recursive: true });
const BASE = "http://localhost:3400";
const WEDNESDAY = "http://localhost:3401"; // the same app on Wed, Nov 11
const EMAIL = "dew2-e2e@example.com";
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(URL_, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const projectRef = new URL(URL_).hostname.split(".")[0];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, passes = 0;
const check = (label, ok, extra = "") => { if (ok) passes++; else failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label} ${ok ? "" : extra}`); };
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

// ---------- the temporary account ----------
// Temporary catalog rows. None of them can reach a real account: the events are either
// inactive or in past weeks, and a week only shows up in Past Weeks with choices in it.
const REMOVED = "e2e-removed", HIDDEN = "e2e-hidden";
const PAST = [
  { start: "2026-10-05", id: "e2e-past-decided", name: "E2E Past Decided" },
  { start: "2026-09-28", id: "e2e-past-skipped", name: "E2E Past Skipped" },
  { start: "2026-09-21", id: "e2e-past-partial", name: "E2E Past Partial" },
  { start: "2026-09-14", id: "e2e-past-untouched", name: "E2E Past Untouched" },
  { start: "2026-09-07", id: "e2e-past-older", name: "E2E Past Older" },
];
const SECOND = "e2e-past-second"; // a second commitment in the first past week
const OTHER_EMAIL = "dew2-e2e-other@example.com"; // someone else, whose answers must stay private
const plusDays = (iso, n) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

async function removeTestAccount() {
  const { data } = await admin.auth.admin.listUsers();
  for (const user of data?.users.filter((u) => [EMAIL, OTHER_EMAIL].includes(u.email)) ?? []) {
    await admin.auth.admin.deleteUser(user.id);
    await admin.from("response_log").delete().eq("user_id", user.id);
  }
  await admin.from("events").delete().in("id", [REMOVED, HIDDEN, SECOND, ...PAST.map((p) => p.id)]);
  await admin.from("weeks").delete().in("start_date", PAST.map((p) => p.start));
}

async function addPastWeeks(userId) {
  must(await admin.from("weeks").insert(PAST.map((p) => ({ start_date: p.start, days: [1, 2, 3].map((n) => plusDays(p.start, n)), is_ready: true }))));
  must(await admin.from("events").insert(PAST.map((p) => ({ id: p.id, name: p.name, event_date: plusDays(p.start, 1), start_time: "19:00", price: 10 }))));
  must(await admin.from("events").insert({ id: SECOND, name: "E2E Past Second", event_date: plusDays(PAST[0].start, 2), start_time: "20:00", end_time: "22:00" }));
  must(await admin.from("responses").insert([
    { user_id: userId, event_id: SECOND, answer: "yes", shortlist_rank: 2 },
    { user_id: userId, event_id: PAST[4].id, answer: "yes", shortlist_rank: 1 },
    { user_id: userId, event_id: PAST[0].id, answer: "yes", shortlist_rank: 1 },
    { user_id: userId, event_id: PAST[1].id, answer: "maybe", shortlist_rank: null },
    { user_id: userId, event_id: PAST[2].id, answer: "maybe", shortlist_rank: null },
  ]));
  must(await admin.from("plan_entries").insert([
    { user_id: userId, event_id: PAST[0].id, booking: "booked" },
    { user_id: userId, event_id: SECOND, booking: null },
    { user_id: userId, event_id: PAST[4].id, booking: "waitlist" },
  ]));
  must(await admin.from("week_states").insert([
    { user_id: userId, week_start: PAST[0].start, is_saved: true, is_skipped: false, days: [1, 2, 3].map((n) => plusDays(PAST[0].start, n)) },
    { user_id: userId, week_start: PAST[4].start, is_saved: true, is_skipped: false, days: [1, 2, 3].map((n) => plusDays(PAST[4].start, n)) },
    { user_id: userId, week_start: PAST[1].start, is_saved: false, is_skipped: true, days: [1, 2, 3].map((n) => plusDays(PAST[1].start, n)) },
  ]));
}

// Made-up decisions for the three weeks before the one under review: one commitment that
// isn't booked (on a sold-out event if there is one), one of each status, and one booked.
async function buildFixture(userId) {
  const responses = [], plan = [], states = [];
  const decide = async (monday, start, end, pick) => {
    const events = must(await admin.from("events").select("id, name, availability").eq("is_active", true).gte("event_date", start).lte("event_date", end).order("event_date").order("start_time"));
    const { yes, committed } = pick(events);
    const maybe = events.find((e) => !yes.includes(e));
    events.forEach((e) => {
      const rank = yes.indexOf(e);
      responses.push({ user_id: userId, event_id: e.id, answer: rank >= 0 ? "yes" : e === maybe ? "maybe" : "no", shortlist_rank: rank >= 0 ? rank + 1 : null });
    });
    committed.forEach(([e, booking]) => plan.push({ user_id: userId, event_id: e.id, booking }));
    states.push({ user_id: userId, week_start: monday, is_saved: true, days: [1, 2, 3].map((n) => plusDays(monday, n)) });
    return { committed, noCount: events.length - yes.length - 1 };
  };
  const notBooked = await decide("2026-11-02", "2026-11-03", "2026-11-05", (events) => {
    const first = events.find((e) => e.availability === "Sold Out") ?? events[0];
    return { yes: [first, ...events.filter((e) => e !== first).slice(0, 2)], committed: [[first, null]] };
  });
  const both = await decide("2026-11-09", "2026-11-10", "2026-11-12", (events) => ({ yes: events.slice(0, 4), committed: [[events[0], "waitlist"], [events[1], "booked"]] }));
  const booked = await decide("2026-11-16", "2026-11-17", "2026-11-19", (events) => ({ yes: events.slice(0, 4), committed: [[events[0], "booked"]] }));
  must(await admin.from("responses").insert(responses));
  must(await admin.from("plan_entries").insert(plan));
  must(await admin.from("week_states").insert(states));
  return { notBooked, both, booked };
}

async function createTestAccount() {
  await removeTestAccount();
  const owner = process.env.E2E_OWNER_EMAIL;
  const users = must(await admin.auth.admin.listUsers()).users;
  const source = users.find((u) => u.email === owner);
  if (!source) throw new Error("Set E2E_OWNER_EMAIL to the real account, which the suite checks is left untouched");
  const user = must(await admin.auth.admin.createUser({ email: EMAIL, email_confirm: true })).user;
  const fixture = await buildFixture(user.id);
  const link = must(await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL }));
  const anon = createClient(URL_, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { session } = must(await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" }));
  return { user, session, source, fixture };
}

// ---------- the browser ----------
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=9340", `--user-data-dir=${outDir}/profile`, "--window-size=1280,1250", "about:blank"], { stdio: "ignore" });
let id = 0, ws; const pending = new Map(), pageErrors = [];
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => { const r = await send("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
const go = async (path, base = BASE) => { await send("Page.navigate", { url: base + path }); await sleep(1500); };
const shot = async (name) => { const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }); writeFileSync(`${outDir}/${name}.png`, Buffer.from(r.data, "base64")); };
const text = () => ev(`document.body.innerText`);
const has = async (t) => (await text()).includes(t);
const click = async (label, within) => {
  const ok = await ev(`(()=>{const root=${within ? `[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent.startsWith(${JSON.stringify(within)}))` : "document"};if(!root)return false;const b=[...root.querySelectorAll('button,a')].find(x=>x.textContent.trim()===${JSON.stringify(label)}||x.getAttribute('aria-label')===${JSON.stringify(label)});if(!b||b.disabled)return false;b.click();return true})()`);
  if (!ok) throw new Error(`could not click ${label}${within ? ` in ${within}` : ""}`);
  await sleep(350);
};
const menu = async (label) => { await click("More options"); await click(label); };
const viewport = (width, height, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
const noSideways = () => ev(`document.documentElement.scrollWidth<=window.innerWidth`);

let account;
const db = {
  responses: async () => must(await admin.from("responses").select("event_id, answer, shortlist_rank").eq("user_id", account.user.id)),
  plan: async () => must(await admin.from("plan_entries").select("event_id, booking").eq("user_id", account.user.id)),
  log: async () => must(await admin.from("response_log").select("kind, value").eq("user_id", account.user.id)),
  week: async (start) => must(await admin.from("week_states").select("is_saved, is_skipped, days, custom_days").eq("user_id", account.user.id).eq("week_start", start).maybeSingle()),
};
const eventId = async (name, date) => must(await admin.from("events").select("id").ilike("name", `${name}%`).eq("event_date", date).single()).id;

function sessionCookies(session) {
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  const name = `sb-${projectRef}-auth-token`;
  const size = 3180;
  return Object.fromEntries(value.length <= size ? [[name, value]] : Array.from({ length: Math.ceil(value.length / size) }, (_, i) => [`${name}.${i}`, value.slice(i * size, (i + 1) * size)]));
}
async function setSession(session) {
  for (const [name, value] of Object.entries(sessionCookies(session))) await send("Network.setCookie", { name, value, domain: "localhost", path: "/" });
}

async function main() {
  account = await createTestAccount();
  const { notBooked, both, booked } = account.fixture;
  const notBookedEvent = notBooked.committed[0][0];
  const bothFirst = both.committed[0][0];
  const ownerData = async () => JSON.stringify(await Promise.all(["responses", "plan_entries", "week_states", "attendance", "response_log"].map(async (table) => must(await admin.from(table).select("*").eq("user_id", account.source.id)).map((r) => JSON.stringify(r)).sort())));
  const ownerBefore = await ownerData();

  let t0; for (let i = 0; i < 40 && !t0; i++) { await sleep(500); try { t0 = (await (await fetch("http://localhost:9340/json")).json()).find((t) => t.type === "page"); } catch {} }
  ws = new WebSocket(t0.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === "Runtime.exceptionThrown") pageErrors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result || d); pending.delete(d.id); } };
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await viewport(1280, 1250);
  await setSession(account.session);

  // ---------- home ----------
  await go("/"); let t = await text();
  check("home lists 7 weeks", ["Nov 2", "Nov 9", "Nov 16", "Nov 23", "Nov 30", "Dec 7", "Dec 14"].every((w) => t.includes(`Week of ${w}`)), t);
  const weekRows = must(await admin.from("weeks").select("start_date, is_ready").order("start_date"));
  const notReady = weekRows.filter((w) => !w.is_ready);
  // A week with nothing on Tuesday to Thursday isn't ready either.
  const eventDates = new Set(must(await admin.from("events").select("event_date").eq("is_active", true)).map((e) => e.event_date));
  const emptyWeeks = weekRows.filter((w) => !w.is_ready || ![1, 2, 3].some((n) => eventDates.has(plusDays(w.start_date, n)))).length;
  check("home statuses", (t.match(/Decided/g) || []).length === 3 && (t.match(/To review/g) || []).length === weekRows.length - emptyWeeks - 3 && (t.match(/Not ready/g) || []).length === emptyWeeks, t);
  check("date ranges", ["Mon Nov 2 - Sun Nov 8", "Mon Nov 30 - Sun Dec 6"].every((r) => t.includes(r)));
  const row = (start) => ev(`document.getElementById('week-${start}').innerText`);
  check("past weeks aren't listed", !t.includes("Past\n"));
  const n9 = await row("2026-11-09");
  check("nov 9 row", n9.includes(bothFirst.name) && n9.includes("(+1 other)") && n9.includes("1 booked, 1 on waitlist"), n9);
  check("nov 2 row says Not booked", (await row("2026-11-02")).includes("Not booked"));
  check("nov 16 row says Booked", (await row("2026-11-16")).includes("Booked"));
  check("nov 23 row counts options", (await row("2026-11-23")).includes("5 options to go through"));
  check("home images load", await ev(`[...document.images].every(i=>i.complete&&i.naturalWidth>0)`));
  check("cream background", await ev(`getComputedStyle(document.body).backgroundColor==='rgb(248, 242, 230)'`));
  check("display font loaded", await ev(`getComputedStyle(document.querySelector('.heading')).fontFamily.toLowerCase().includes('baloo')`));
  await shot("home");

  // ---------- decided weeks ----------
  for (const [start, want] of [["2026-11-02", [notBookedEvent.name, "Not booked", "Booked?", `${notBooked.noCount} you said no to`]], ["2026-11-09", [bothFirst.name, "Waitlist", "Booked", `${both.noCount} you said no to`]], ["2026-11-16", [booked.committed[0][0].name, "Booked", `${booked.noCount} you said no to`]]]) {
    await go("/"); await ev(`document.getElementById('week-${start}').click()`); await sleep(1500); t = await text();
    check(`${start} opens decided`, want.every((x) => t.includes(x)) && t.includes("Your plan") && t.includes("All Options") && !t.includes("Prices and availability as of"), t.slice(0, 400));
    check(`${start} plan tagged in All Options`, await ev(`[...document.querySelectorAll('.plan-card')].length>0&&[...document.querySelectorAll('.plan-card')].every(c=>document.getElementById(c.id.replace('plan-','item-'))?.querySelector('.tag.booked,.tag.waitlist,.tag.notbooked'))`));
    await ev(`window.scrollTo(0,99999)`); await sleep(600);
    check(`${start} images load`, await ev(`[...document.images].every(i=>i.complete&&i.naturalWidth>0)`), await ev(`[...document.images].filter(i=>!i.naturalWidth).map(i=>i.src).join()`));
    await shot(start);
  }
  await go("/weeks/2026-11-09"); check("a booking status replaces the availability tag", await ev(`[...document.querySelectorAll('.plan-card')].every(c=>c.querySelectorAll('.tags .tag').length===1)`));
  if (notBookedEvent.availability === "Sold Out") { await go("/weeks/2026-11-02"); check("a not booked plan still shows Sold out", await ev(`document.querySelector('.plan-card').innerText.includes('Sold out')`)); }

  // ---------- new events in open and locked weeks ----------
  // An unanswered event is what a newly added one looks like to the app.
  const extraNo = must(await admin.from("responses").select("event_id").eq("user_id", account.user.id).eq("answer", "no").in("event_id", must(await admin.from("events").select("id").gte("event_date", "2026-11-03").lte("event_date", "2026-11-05").eq("is_active", true)).map((e) => e.id)).limit(2)).map((r) => r.event_id);
  must(await admin.from("responses").delete().eq("user_id", account.user.id).in("event_id", extraNo));
  await go("/");
  let nov2 = await row("2026-11-02");
  check("home shows options to review", nov2.includes("Not booked") && nov2.includes("2 options to review"), nov2);
  await shot("home-to-review");
  await go("/weeks/2026-11-02");
  check("decided page shows the banner", (await ev(`document.getElementById('review-banner')?.innerText`) ?? "").includes("2 options to review"));
  check("All Options lists them with a tag", (await ev(`[...document.querySelectorAll('#your-week .tag')].filter(t=>t.textContent==='To review').length`)) === 2);
  await shot("decided-to-review");
  const noteTag = (id) => ev(`document.getElementById('item-${id}')?.innerText`);
  await click(`Booked: ${notBookedEvent.name}`);
  check("booking locks the week: no banner", !(await ev(`!!document.getElementById('review-banner')`)));
  check("booking locks the week: no tags", (await ev(`[...document.querySelectorAll('#your-week .tag')].filter(t=>t.textContent==='To review').length`)) === 0);
  check("a locked week hides unanswered events", !(await noteTag(extraNo[0])));
  await go("/"); check("locked week has no prompt on home", !(await row("2026-11-02")).includes("to review"));
  await go("/weeks/2026-11-02"); await click(`Booked: ${notBookedEvent.name}`);
  check("removing the booking brings the banner back", await ev(`!!document.getElementById('review-banner')`));
  await viewport(1280, 500);
  await click("Review options"); await sleep(400);
  check("review opens at the first unanswered event", await ev(`(()=>{const c=document.getElementById('event-${extraNo[0]}');if(!c)return false;const r=c.getBoundingClientRect();return r.top>=document.getElementById('save-bar').getBoundingClientRect().bottom&&r.top<innerHeight})()`));
  await viewport(1280, 1250);
  await ev(`document.querySelector('#event-${extraNo[0]} .answers button').click()`); await sleep(350);
  await ev(`document.querySelector('#event-${extraNo[1]} .answers button').click()`); await sleep(350);
  await click("Save your plan");
  check("answering them clears the banner", !(await ev(`!!document.getElementById('review-banner')`)));
  await go("/"); check("and clears the home prompt", !(await row("2026-11-02")).includes("to review"));
  await go("/weeks/2026-11-02"); check("plan cards show the checked date", /Checked \w+ \d+/.test(await ev(`document.querySelector('.plan-card').innerText`)));
  check("every plan card links to Google Calendar", await ev(`[...document.querySelectorAll('.plan-card')].every(c=>{const a=c.querySelector('a.calendar-link');return a&&a.target==='_blank'&&a.textContent==='Add to Google Calendar'&&a.href.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE')})`));
  check("All Options has no calendar link", !(await ev(`!!document.querySelector('#your-week .calendar-link')`)));

  // ---------- events removed from Notion ----------
  must(await admin.from("events").insert([
    { id: REMOVED, name: "E2E Removed Event", event_date: "2026-11-18", start_time: "19:00", is_active: false },
    { id: HIDDEN, name: "E2E Hidden Event", event_date: "2026-11-18", start_time: "20:00", is_active: false },
  ]));
  must(await admin.from("responses").insert([
    { user_id: account.user.id, event_id: REMOVED, answer: "yes", shortlist_rank: 9 },
    { user_id: account.user.id, event_id: HIDDEN, answer: "maybe", shortlist_rank: null },
  ]));
  must(await admin.from("plan_entries").insert({ user_id: account.user.id, event_id: REMOVED, booking: null }));
  await go("/weeks/2026-11-16"); t = await text();
  check("a removed committed event stays on the plan", t.includes("E2E Removed Event") && t.includes("No longer listed"));
  check("its booking buttons still work", await ev(`!!document.querySelector('#plan-${REMOVED} .booked-btns button')`));
  check("it can still be added to Google Calendar", await ev(`!!document.querySelector('#plan-${REMOVED} .calendar-link')`));
  check("a removed uncommitted event is hidden", !t.includes("E2E Hidden Event"));
  check("a removed event isn't up for review", !(await ev(`!!document.getElementById('review-banner')`)));
  check("a missing poster doesn't break the page", await ev(`!!document.querySelector('#plan-${REMOVED} .no-poster')`));
  await shot("removed-event");
  await click("Change my answers"); check("the review also marks it", (await ev(`document.getElementById('pick-${REMOVED}').innerText`)).includes("No longer listed"));
  await go("/weeks/2026-11-16");
  must(await admin.from("responses").delete().eq("user_id", account.user.id).in("event_id", [REMOVED, HIDDEN]));

  // ---------- past weeks ----------
  await go("/past-weeks"); check("past weeks starts empty", await has("No past weeks yet."));
  await addPastWeeks(account.user.id);
  await go("/past-weeks"); t = await text();
  const pastOrder = await ev(`[...document.querySelectorAll('#past-weeks .row')].map(r=>r.id).join()`);
  check("past weeks are most recent first, without untouched ones", pastOrder === "week-2026-10-05,week-2026-09-28,week-2026-09-21,week-2026-09-07", pastOrder);
  check("past rows show their state", t.includes("E2E Past Decided") && t.includes("Did you go?") && !t.includes("Booked") && t.includes("Skipped") && t.includes("No plan") && t.includes("1 of 1 answered"), t);
  await shot("past-weeks");
  await go("/"); check("home leaves past weeks out", !(await has("Week of Oct 5")));
  await click("Account"); check("menu order", (await ev(`[...document.querySelectorAll('#account-menu a,#account-menu button')].map(x=>x.textContent.trim()).join()`)) === "Settings,Past Weeks,Log out");
  await click("Past Weeks"); await sleep(1000); check("menu opens past weeks", (await ev(`location.pathname`)) === "/past-weeks");
  await ev(`document.querySelector('#week-2026-10-05 .week-link').click()`); await sleep(1200); t = await text();
  check("a past week is read-only", t.includes("E2E Past Decided") && !t.includes("Change my answers") && !t.includes("Booked?") && !t.includes("Checked") && t.includes("← Past weeks"), t.slice(0, 200));
  check("a past week has no calendar link", !t.includes("Add to Google Calendar"));
  await click("← Past weeks"); await sleep(1000); check("back goes to past weeks", (await ev(`location.pathname`)) === "/past-weeks");
  await go("/weeks/2026-09-28"); t = await text(); check("a skipped past week can't be unskipped", t.includes("You skipped this week") && !t.includes("Review this week"));
  await go("/weeks/2026-09-21"); t = await text(); check("a past week without a plan says so", t.includes("You didn't save a plan") && t.includes("E2E Past Partial") && !t.includes("Are you interested?"), t.slice(0, 200));

  // ---------- did you go? ----------
  const [firstPast, , , , olderPast] = PAST;
  const logged = async (id) => must(await admin.from("attendance").select("*").eq("user_id", account.user.id).eq("event_id", id).maybeSingle());
  const history = async (id, kind) => must(await admin.from("response_log").select("value").eq("user_id", account.user.id).eq("event_id", id).eq("kind", kind).order("id")).map((r) => r.value);
  const PANE = `document.querySelector('.log-dialog .pane:not([inert])')`;
  const pane = async () => (await ev(`${PANE}?.innerText`)) ?? "";
  const modalOpen = () => ev(`!!document.querySelector('.log-dialog[open]')`);
  // Presses a button by its text, inside the named question if there is one.
  const press = async (label, question) => {
    const ok = await ev(`(()=>{const p=${PANE};const root=${question ? `p?.querySelector('[role="group"][aria-label=${JSON.stringify(question)}]')` : "p"};const b=root&&[...root.querySelectorAll('button')].find(x=>x.innerText.trim()===${JSON.stringify(label)}||x.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return false;b.focus();b.click();return true})()`);
    if (!ok) throw new Error(`could not press ${label}${question ? ` in ${question}` : ""}`);
    await sleep(650);
  };
  const openLog = async (eventId) => { await ev(`document.querySelector('[data-log="${eventId}"]').click()`); await sleep(400); };
  const type = async (selector, value) => { await ev(`${PANE}.querySelector(${JSON.stringify(selector)}).focus()`); await send("Input.insertText", { text: value }); await sleep(600); };
  const size = () => ev(`(()=>{const r=document.querySelector('.log-dialog').getBoundingClientRect();return r.width+'x'+r.height})()`);

  await go("/"); check("home counts what's left to log", (await ev(`document.getElementById('to-log')?.innerText`)) === "3 events to log");
  await click("3 events to log"); await sleep(1200);
  check("which opens past weeks, with the same count", (await ev(`location.pathname`)) === "/past-weeks" && (await ev(`document.getElementById('to-log').innerText`)) === "3 events to log");
  check("every commitment is listed once, in date order", (await ev(`[...document.querySelectorAll('[data-log]')].map(b=>b.dataset.log).join()`)) === [firstPast.id, SECOND, olderPast.id].join());
  await openLog(firstPast.id); t = await pane();
  const before = await size();
  check("the modal asks one question first", t.includes("Did you go?") && t.includes(firstPast.name) && !t.includes("How was it?"), t);
  check("it's a labelled modal with focus inside", await ev(`document.querySelector('.log-dialog').matches(':modal')&&document.getElementById('log-title').innerText===${JSON.stringify(firstPast.name)}&&document.querySelector('.log-dialog').contains(document.activeElement)`));
  await shot("log-ask");
  await press("I went"); t = await pane();
  check("one tap saves", (await logged(firstPast.id))?.went === true && t.includes("Woohoo!") && t.includes("Saved. Everything below is optional."), t);
  check("confetti the first time", await ev(`!!${PANE}.querySelector('.confetti')`));
  check("the modal keeps its size", (await size()) === before && before === "600x560", await size());
  check("only one step is left after sliding", (await ev(`document.querySelectorAll('.log-dialog .pane').length`)) === 1);
  check("no rating, so neither good nor bad", !t.includes("What made it good?") && !t.includes("What made it bad?"));
  await press("It was okay", "How was it?"); t = await pane();
  check("It was okay asks both", t.includes("What made it good?") && t.includes("What made it bad?"));
  await press("The venue", "What made it good?"); await press("The price", "What made it bad?"); await press("Other", "What made it bad?");
  await type(".neutral + .input", "Too loud");
  await press("Yes", "Would you do something like this again?"); await press("Solo", "Who were you with?"); await press("Met someone new"); await type("textarea", "A note");
  let entry = await logged(firstPast.id);
  check("every answer is in the database", entry.rating === 3 && entry.again === "yes" && entry.company === "solo" && entry.met_someone && entry.good.join() === "venue" && entry.bad.join() === "price,other" && entry.bad_other === "Too loud" && entry.note === "A note", JSON.stringify(entry));
  await shot("log-form");
  await press("Liked it", "How was it?"); t = await pane(); entry = await logged(firstPast.id);
  check("a better rating drops what made it bad", !t.includes("What made it bad?") && entry.rating === 4 && !entry.bad.length && entry.bad_other === null && entry.good.join() === "venue");
  await press("Solo", "Who were you with?"); check("tapping again clears an answer", (await logged(firstPast.id)).company === null);
  await press("Hated it", "How was it?"); t = await pane(); entry = await logged(firstPast.id);
  check("a low rating is thanked, and drops what made it good", t.includes("Thanks for giving it a try.") && !t.includes("What made it good?") && !entry.good.length);
  await press("Liked it", "How was it?");
  check("the history has every change", (await history(firstPast.id, "rating")).join() === "3,4,1,4" && (await history(firstPast.id, "went")).join() === "yes" && (await history(firstPast.id, "company")).join() === "solo,", JSON.stringify(await history(firstPast.id, "rating")));
  await press("Next: E2E Past Second"); check("Next asks about the next one in the list", (await pane()).includes("E2E Past Second") && (await pane()).includes("Didn't make it"));
  await press("Didn't make it"); t = await pane();
  check("missing one is met kindly", t.includes("No worries, it happens.") && t.includes("What got in the way?") && !t.includes("How was it?"));
  check("a past week has no Next up", !t.includes("Next up"));
  await press("Went to a different event", "What got in the way?"); await press("Work", "What got in the way?");
  check("a different event still counts as getting out", (await pane()).includes("You still got out. Nice!") && (await logged(SECOND)).reasons.join() === "different_event,work");
  await shot("log-missed");
  await press(`Next: ${olderPast.name}`); await press("I went"); t = await pane();
  check("Next goes away after the last one", !t.includes("Next:") && t.includes("Done"));
  await press("Done"); check("Done closes it", !(await modalOpen()));
  t = await text(); check("the list shows the results", (t.match(/✓ Went/g) || []).length === 2 && t.includes("Didn't make it") && t.includes("You're all caught up!"), t);
  await shot("past-weeks-logged");
  await go("/past-weeks"); check("results survive reload", (await text()).includes("You're all caught up!"));
  await openLog(firstPast.id); t = await pane(); check("a result reopens its answers", t.includes("How was it?") && (await ev(`${PANE}.querySelector('.scale [aria-pressed="true"]').innerText`)) === "Liked it" && !(await ev(`!!${PANE}.querySelector('.confetti')`)));
  await press("Back to Did you go?"); await press("Didn't make it"); entry = await logged(firstPast.id);
  check("changing the answer drops what no longer applies", entry.went === false && entry.rating === null && entry.again === null && !entry.met_someone && entry.note === "A note");
  await press("Back to Did you go?"); await press("I went"); check("changing back restores it", (await logged(firstPast.id)).rating === 4);
  await press("Clear my answer"); check("clearing asks again", !(await logged(firstPast.id)) && (await pane()).includes("Did you go?") && !(await pane()).includes("✓"));
  check("clearing is in the history", (await history(firstPast.id, "went")).join() === "yes,no,yes,");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(400);
  check("escape closes it, and focus goes back to the event", !(await modalOpen()) && (await ev(`document.activeElement.dataset.log`)) === firstPast.id);
  check("one is left again", await has("1 event to log"));
  await openLog(firstPast.id); await ev(`document.querySelector('.log-dialog').click()`); await sleep(400); check("clicking outside closes it", !(await modalOpen()));
  await openLog(firstPast.id); await ev(`[...${PANE}.querySelectorAll('button')].find(b=>b.innerText.trim()==='I went').click();document.querySelector('.log-dialog').close()`); await sleep(1200);
  check("closing right after a tap keeps the answer", (await logged(firstPast.id))?.went === true);
  await go("/weeks/2026-10-05"); await openLog(firstPast.id); await press("Loved it", "How was it?"); await press("Done");
  t = await ev(`document.getElementById('plan-${firstPast.id}').innerText`);
  check("the week's page shows the result, a summary and Edit", t.includes("✓ Went") && !t.includes("Booked") && t.includes("Loved it") && t.includes("Edit"), t);
  await shot("week-logged");

  // A save that fails says so, then goes through once the connection is back.
  await openLog(firstPast.id);
  await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await press("Maybe", "Would you do something like this again?"); await sleep(1500);
  check("a failed save says so", (await pane()).includes("That didn't save.") && !(await pane()).includes("Saved."), await pane());
  await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await sleep(6500);
  check("and then saves by itself", (await pane()).includes("Saved.") && (await logged(firstPast.id)).again === "maybe");
  await press("Done");

  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await go("/past-weeks"); await openLog(firstPast.id); await ev(`${PANE}.querySelector('[aria-label^="Back"]').click()`); await sleep(80);
  check("reduced motion skips the slide", (await ev(`document.querySelectorAll('.log-dialog .pane').length`)) === 1 && (await ev(`getComputedStyle(${PANE}).animationName`)) === "none");
  await send("Emulation.setEmulatedMedia", { features: [] });

  for (const [w, h] of [[390, 844], [320, 568]]) {
    await viewport(w, h, true); await go("/past-weeks"); check(`past weeks fit ${w}`, await noSideways()); await shot(`phone-${w}-past-weeks`);
    await openLog(firstPast.id);
    check(`the modal fills a ${w} phone`, (await size()) === `${w}x${h}`, await size());
    check(`its questions fit ${w}`, await ev(`(()=>{const p=${PANE};return p.scrollWidth<=p.clientWidth&&[...p.querySelectorAll('.log-body,.seg')].every(x=>x.scrollWidth<=x.clientWidth)&&[...p.querySelectorAll('button')].every(b=>b.getBoundingClientRect().height>=44)})()`));
    check(`Done stays in view at ${w}`, await ev(`${PANE}.querySelector('.log-foot').getBoundingClientRect().bottom<=innerHeight`));
    await shot(`phone-${w}-log-form`); await press("Back to Did you go?"); await shot(`phone-${w}-log-ask`);
  }
  await viewport(1280, 1250);

  // Straight to the database, the way someone would to get around the page.
  const other = must(await admin.auth.admin.createUser({ email: OTHER_EMAIL, email_confirm: true })).user;
  must(await admin.from("responses").insert({ user_id: other.id, event_id: firstPast.id, answer: "yes", shortlist_rank: 1 }));
  must(await admin.from("plan_entries").insert({ user_id: other.id, event_id: firstPast.id }));
  must(await admin.from("attendance").insert({ user_id: other.id, event_id: firstPast.id, went: true, note: "Private" }));
  const direct = async (query, method = "GET", body, token = account.session.access_token) => {
    const r = await fetch(`${URL_}/rest/v1/attendance${query}`, { method, headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", Prefer: "return=representation" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { ok: r.ok, rows: r.ok ? await r.json() : [] };
  };
  const mine = (await direct("?select=user_id")).rows;
  check("you only see your own answers", mine.length === 3 && mine.every((r) => r.user_id === account.user.id), JSON.stringify(mine));
  check("and can't change or delete anyone else's", !(await direct(`?user_id=eq.${other.id}`, "PATCH", { went: false })).rows.length && !(await direct(`?user_id=eq.${other.id}`, "DELETE")).rows.length && must(await admin.from("attendance").select("went").eq("user_id", other.id).single()).went === true);
  check("or add answers for them", !(await direct("", "POST", { user_id: other.id, event_id: SECOND, went: true })).ok);
  check("signed out sees nothing", !(await direct("?select=user_id", "GET", undefined, null)).rows.length);
  check("only a committed event can be logged", !(await direct("", "POST", { event_id: PAST[2].id, went: true })).ok);
  check("answers that don't apply are refused", !(await direct(`?event_id=eq.${SECOND}`, "PATCH", { rating: 5 })).ok);

  // ---------- booking saves ----------
  const alone = notBookedEvent.name;
  const aloneId = notBookedEvent.id;
  const planTag = () => ev(`document.querySelector('.plan-card .tag').textContent`);
  await go("/weeks/2026-11-02"); check("starts not booked", (await planTag()) === "Not booked");
  await click(`Booked: ${alone}`); check("Yes sets Booked", (await planTag()) === "Booked");
  check("booking is in the database", (await db.plan()).find((p) => p.event_id === aloneId)?.booking === "booked");
  await go("/weeks/2026-11-02"); check("booking survives reload", (await planTag()) === "Booked");
  await click(`Waitlist: ${alone}`); check("Waitlist replaces it", (await planTag()) === "Waitlist");
  await click("← All weeks"); await sleep(1200); check("home line follows", (await row("2026-11-02")).includes("Waitlist"));
  await go("/weeks/2026-11-02"); await click(`Waitlist: ${alone}`); check("tap again clears it", (await planTag()) === "Not booked");
  check("clearing is in the database", (await db.plan()).find((p) => p.event_id === aloneId)?.booking === null);
  await click(`Booked: ${alone}`);
  await click("Change my answers"); await click("Save your plan"); check("booking survives changing answers", (await planTag()) === "Booked");
  await click("Change my answers"); await click(`Commit: ${alone}`); await click(`Commit: ${alone}`); await click("Save your plan");
  check("uncommitting clears the booking", (await planTag()) === "Not booked");
  await click("Change my answers"); await click(`Commit: ${alone}`);
  await click("All weeks"); await sleep(1200);
  check("no commitments left reads as To review", (await row("2026-11-02")).includes("To review"));
  await go("/weeks/2026-11-02"); check("and opens the review", await has("Are you interested?"));

  // ---------- review ----------
  const W = "/weeks/2026-11-23";
  await go(W); t = await text();
  check("review opens", t.includes("Are you interested?") && t.includes("Thanksgiving. Nothing is listed") && t.includes("Mon Nov 23 - Sun Nov 29"));
  check("question in every card above the answers", await ev(`[...document.querySelectorAll('.card')].length===5&&[...document.querySelectorAll('.card')].every(c=>{const q=c.querySelector('.ask'),a=c.querySelector('.answers');const qr=q.getBoundingClientRect(),ar=a.getBoundingClientRect();return q.nextElementSibling===a&&qr.bottom<=ar.top&&ar.top-qr.bottom<12&&Math.abs((qr.left+qr.right)/2-(ar.left+ar.right)/2)<1})`));
  check("save starts disabled", await ev(`document.getElementById('save-plan').disabled`));
  await viewport(1280, 500); await sleep(300);
  const stuck = (i) => ev(`Math.abs(document.querySelectorAll('.day-head')[${i}].getBoundingClientRect().top-document.getElementById('save-bar').getBoundingClientRect().bottom)<1`);
  const y1 = await ev(`document.querySelectorAll('.section')[1].getBoundingClientRect().top+scrollY`);
  await ev(`window.scrollTo(0,${y1 - 300})`); await sleep(150); check("day header sticks under the bar", await stuck(0));
  await ev(`window.scrollTo(0,${y1 + 120})`); await sleep(150); check("next day takes over", await stuck(1));
  await ev(`window.scrollTo(0,0)`); await viewport(1280, 1250); await sleep(200);

  await click("Yes", "When Art"); await click("Yes", "Ink"); await click("Maybe", "Zoe"); await click("No", "The Evolutionary");
  t = await text();
  check("summary counts", t.includes("4 of 5 answered") && t.includes("2 on your shortlist"), t.slice(0, 200));
  check("No collapses to a row", t.includes("No: The Evolutionary Psychology of Infidelity"));
  check("maybe listed", /Your maybes\s+Zoe Bayani/.test(t));
  const ink = await eventId("Ink & Drink", "2026-11-24"), art = await eventId("When Art", "2026-11-25"), evo = await eventId("The Evolutionary", "2026-11-24");
  let rs = await db.responses();
  check("answers are in the database", rs.find((r) => r.event_id === art)?.shortlist_rank === 1 && rs.find((r) => r.event_id === ink)?.shortlist_rank === 2 && rs.find((r) => r.event_id === evo)?.answer === "no");
  await click("Restore The Evolutionary Psychology of Infidelity");
  check("Restore brings the card back and clears the answer", (await ev(`[...document.querySelectorAll('article h3')].some(h=>h.textContent.startsWith('The Evolutionary'))`)) && !(await db.responses()).some((r) => r.event_id === evo));
  await click("No", "The Evolutionary");
  const order = () => ev(`[...document.querySelectorAll('#shortlist b')].map(b=>b.textContent)`);
  const a = await order(); await click("Move When Art Was Dangerous: Surrealism During World War II down"); const b = await order();
  check("re-rank", a[0] === b[1] && a[1] === b[0]);
  rs = await db.responses(); check("rank is in the database", rs.find((r) => r.event_id === ink)?.shortlist_rank === 1 && rs.find((r) => r.event_id === art)?.shortlist_rank === 2);
  await go(W); check("answers survive reload", (await order())[0] === "Ink & Drink" && (await has("4 of 5 answered")));

  check("shortlist rows show the checked date", /Checked \w+ \d+/.test(await ev(`document.querySelector('.pick').innerText`)));
  check("commit button label", (await ev(`[...document.querySelectorAll('#shortlist .pick-actions .btn')].map(b=>b.textContent).join()`)) === "Commit,Commit");
  check("warning shows before commit", await has("Commit to at least one to save your plan."));
  await click("Commit: When Art Was Dangerous: Surrealism During World War II");
  check("committed label and save enabled", (await has("Committed")) && !(await ev(`document.getElementById('save-plan').disabled`)));
  await shot("review");
  await click("Save your plan"); t = await text();
  check("save shows decided", t.includes("Your plan") && t.includes("Not booked") && t.includes("Booked?") && t.includes("1 you said no to"));
  check("saved in the database", (await db.week("2026-11-23"))?.is_saved === true);
  await go(W); check("plan survives reload", await has("Your plan"));
  await click("All weeks").catch(() => click("← All weeks")); await sleep(1200);
  check("home shows it decided", (await row("2026-11-23")).includes("Decided"));

  // Leaving straight after a change still saves it.
  await go(W); await click("Change my answers"); await ev(`[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Commit: Ink & Drink').click();[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='All weeks').click()`); await sleep(2000);
  check("leaving right after a change keeps it", (await row("2026-11-23")).includes("(+1 other)"), await row("2026-11-23"));

  // The back button must not show stale choices.
  await ev(`document.getElementById('week-2026-11-23').click()`); await sleep(1500);
  await click(`Booked: Ink & Drink`); await click("← All weeks"); await sleep(1200);
  await send("Page.navigate", { url: `${BASE}/` }); await sleep(800);
  await ev(`history.back()`); await sleep(1800);
  check("back button shows current choices", await ev(`[...document.querySelectorAll('.plan-card')].find(c=>c.innerText.includes('Ink & Drink'))?.querySelector('.tag').textContent==='Booked'`));

  // A change from another device shows up on returning to the page.
  const inkPlan = { booking: "waitlist" };
  must(await admin.from("plan_entries").update(inkPlan).eq("user_id", account.user.id).eq("event_id", ink));
  await ev(`document.dispatchEvent(new Event('visibilitychange'))`); await sleep(1200);
  check("another device's change appears", await ev(`[...document.querySelectorAll('.plan-card')].find(c=>c.innerText.includes('Ink & Drink'))?.querySelector('.tag').textContent==='Waitlist'`));

  // ---------- reset ----------
  await click("Change my answers"); await menu("Reset Choices");
  const dialogOpen = () => ev(`document.getElementById('confirm-reset').open`);
  check("reset asks first", (await dialogOpen()) && (await has("Your answers and plan will be cleared.")));
  await click("Cancel"); check("cancel keeps the week", !(await dialogOpen()) && (await has("2 on your shortlist")));
  const logBefore = (await db.log()).length;
  await menu("Reset Choices"); await click("Reset"); await sleep(500);
  t = await text(); check("reset clears the page", t.includes("0 of 5 answered") && !t.includes("Your plan"), t.slice(0, 300));
  const inWeek = (await db.responses()).filter((r) => [ink, art, evo].includes(r.event_id));
  check("reset clears the database", inWeek.length === 0 && (await db.week("2026-11-23")).is_saved === false);
  check("history survives a reset", (await db.log()).length > logBefore);
  await go(W); check("reset survives reload", await has("0 of 5 answered"));
  await menu("Reset Choices"); check("blank week skips the confirmation", !(await dialogOpen()));

  // ---------- skip ----------
  await click("Yes", "Ink"); await menu("Skip this week"); t = await text();
  check("skip shows the skipped page", t.includes("You're skipping this week") && !t.includes("Are you interested?"));
  await click("← All weeks"); await sleep(1200); check("home shows Skipped", (await row("2026-11-23")).includes("Skipped")); await shot("home-skipped");
  await go(W); check("skip survives reload", await has("You're skipping this week"));
  await click("Review this week"); t = await text(); check("undo skip keeps answers", t.includes("1 on your shortlist") && t.includes("Are you interested?"));
  await menu("Reset Choices"); await click("Reset");
  await go("/weeks/2026-11-09"); await click("Change my answers"); await menu("Skip this week"); await click("Review this week");
  check("unskip returns a decided week to its plan", await has("Your plan"));

  // ---------- menus ----------
  await go(W); const menuOpen = () => ev(`!!document.getElementById('more-menu')`);
  check("menu starts closed", !(await menuOpen())); await click("More options"); check("menu opens", await menuOpen());
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(100);
  check("escape closes the menu", !(await menuOpen()));
  await click("More options"); await ev(`document.querySelector('.main').click()`); await sleep(100); check("clicking elsewhere closes the menu", !(await menuOpen()));

  // ---------- shortlist scrolls on its own ----------
  await viewport(1280, 500); await go(W);
  for (const n of ["When Art", "Ink", "Zoe", "The Slim"]) await click("Yes", n);
  const sl = `document.getElementById('shortlist')`;
  check("shortlist overflows and the rail fits", await ev(`${sl}.scrollHeight>${sl}.clientHeight&&document.querySelector('.rail').getBoundingClientRect().bottom<=innerHeight`));
  const m = JSON.parse(await ev(`(()=>{const r=${sl}.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})})()`));
  const wheel = async (d) => { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: m.x, y: m.y, deltaX: 0, deltaY: d }); await sleep(500); };
  await wheel(150); check("scroll over the shortlist moves the list", await ev(`${sl}.scrollTop>0&&scrollY===0`));
  const kept = await ev(`${sl}.scrollTop`); await click("Commit: Ink & Drink"); check("list scroll survives a click", (await ev(`${sl}.scrollTop`)) === kept);
  await wheel(5000); await wheel(300); await wheel(300); check("page scrolls once the list ends", await ev(`${sl}.scrollTop+${sl}.clientHeight>=${sl}.scrollHeight-1&&scrollY>0`));
  await ev(`window.scrollTo(0,0)`); await menu("Reset Choices"); await click("Reset");

  // ---------- settings ----------
  await viewport(1280, 1250); await go("/");
  const acct = () => ev(`!!document.getElementById('account-menu')`);
  check("account menu starts closed", !(await acct())); await click("Account"); t = await text(); check("account menu items", t.includes("Settings") && t.includes("Log out")); await shot("home-account-menu");
  await click("Settings"); await sleep(1000); t = await text();
  const selectedDays = () => ev(`[...document.querySelectorAll('#settings-days button[aria-pressed=true]')].map(b=>b.getAttribute('aria-label')).join()`);
  check("days start as Tuesday to Thursday", (await selectedDays()) === "Tuesday,Wednesday,Thursday" && (await ev(`document.querySelectorAll('#settings-days li').length`)) === 7);
  const sourceNames = [...new Set(must(await admin.from("events").select("source").eq("is_active", true)).map((e) => e.source).filter(Boolean))].sort().join();
  check("sources", (await ev(`[...document.querySelectorAll('#settings-sources li.on')].map(l=>l.textContent).join()`)) === sourceNames && t.includes("Sources can't be changed yet."));
  check("no Save until something changes", !(await ev(`!!document.getElementById('save-days')`)));
  await shot("settings");
  await click("Wednesday"); await click("Thursday"); await click("Tuesday");
  check("the last day can't be removed", (await selectedDays()) === "Tuesday" && (await ev(`document.getElementById('days-message').textContent`)) === "Keep at least one day.");
  await click("Sunday"); check("Sunday can be selected", (await selectedDays()) === "Tuesday,Sunday");
  await click("Sunday"); await click("Wednesday"); await click("Thursday"); await click("Friday"); await click("Tuesday");
  check("days can change to Wednesday to Friday", (await selectedDays()) === "Wednesday,Thursday,Friday");
  await click("Save"); await sleep(1500);
  t = await ev(`document.getElementById('days-message').textContent`);
  check("saving names the first week it applies to", /^Saved\. Your new days apply from the week of \w+ \d+\.$/.test(t), t);
  await go("/settings"); check("the new days are kept", (await selectedDays()) === "Wednesday,Thursday,Friday");
  await go("/weeks/2026-11-23"); check("an open week follows the new days", await ev(`!document.getElementById('day-2026-11-24')&&['25','26','27'].every(d=>!!document.getElementById('day-2026-11-'+d))`));
  await go("/weeks/2026-11-09"); t = await text();
  check("a settled week keeps its days", await ev(`['10','11','12'].every(d=>!!document.getElementById('day-2026-11-'+d))&&!document.getElementById('day-2026-11-13')`));
  check("a settled week shows the preferences banner", t.includes("Your preferences have changed since you set this plan. Reset this week if you want to see new options."));
  await go("/weeks/2026-11-16"); await click("Reset this week");
  t = await ev(`document.getElementById('reset-text').textContent`);
  check("its reset mentions the booking", t === "Your answers and plan will be cleared, including 1 booked. This doesn't cancel any tickets.", t);
  await click("Reset"); await sleep(800);
  check("reset picks up the new days", (await has("Are you interested?")) && (await ev(`!document.getElementById('day-2026-11-17')&&!!document.getElementById('day-2026-11-18')`)));
  check("reset releases the week's days", (await db.week("2026-11-16")).days === null);
  await go("/settings"); await click("Friday"); await click("Tuesday"); await click("Save"); await sleep(1500);
  await go("/weeks/2026-11-09"); check("changing back removes the banner", !(await has("Your preferences have changed")));

  // ---------- custom days for one week ----------
  const openDays = () => menu("Change days for this week");
  const daysOpen = () => ev(`!!document.getElementById('week-days')?.open`);
  const pickDay = async (name) => { await ev(`document.querySelector('#week-days button[aria-label^="${name},"]').click()`); await sleep(100); };
  const pressed = () => ev(`[...document.querySelectorAll('#week-days button[aria-pressed=true]')].map(b=>b.getAttribute('aria-label').split(',')[0]).join()`);
  const byId = async (id) => { await ev(`document.getElementById('${id}').click()`); await sleep(500); };
  const shownDays = () => ev(`[...document.querySelectorAll('[id^="day-2026-"]')].map(d=>d.id.slice(-2)).join()`);
  const customLabel = () => ev(`document.getElementById('custom-days')?.textContent ?? null`);
  const inWeekRows = async () => JSON.stringify([(await db.responses()).map((r) => [r.event_id, r.answer, r.shortlist_rank]).sort(), (await db.plan()).map((r) => [r.event_id, r.booking]).sort()]);
  await go(W);
  check("an uncustomized week has no label", (await customLabel()) === null);
  await click("Yes", "Ink"); await click("Yes", "When Art"); await click("Commit: Ink & Drink");
  const answersBefore = await inWeekRows();
  await openDays();
  check("the panel starts from the default days", (await daysOpen()) && (await pressed()) === "Tuesday,Wednesday,Thursday" && !(await ev(`!!document.getElementById('use-default-days')`)));
  check("the panel counts events", (await ev(`document.getElementById('week-days-total').textContent`)) === "5 events on these days");
  await shot("days-panel");
  await pickDay("Tuesday"); await pickDay("Thursday"); await pickDay("Wednesday");
  check("the panel keeps at least one day", (await pressed()) === "Wednesday" && (await ev(`document.getElementById('week-days-total').textContent`)) === "Keep at least one day.");
  await byId("week-days-cancel"); check("cancel changes nothing", !(await daysOpen()) && (await shownDays()) === "24,25,26");
  check("focus returns to the menu button", await ev(`document.activeElement.id==='more'`));
  await openDays(); await pickDay("Tuesday"); await pickDay("Thursday"); await pickDay("Friday"); await byId("week-days-save");
  check("only the picked days show", (await shownDays()) === "25,27" && (await customLabel()) === "Wed and Fri only", `${await shownDays()} ${await customLabel()}`);
  check("custom days are in the database", String((await db.week("2026-11-23")).custom_days) === "2026-11-25,2026-11-27" && (await db.week("2026-11-23")).days === null);
  check("hidden answers are kept", (await inWeekRows()) === answersBefore && !(await has("Ink & Drink")));
  await go(W); check("custom days survive reload", (await shownDays()) === "25,27"); await shot("custom-review");
  await go("/weeks/2026-11-30"); check("another week isn't changed", (await customLabel()) === null && (await shownDays()) === "01,02,03", await shownDays());
  await go("/"); check("home has no custom days label", !(await row("2026-11-23")).includes("only"));
  await go("/settings"); check("the default days aren't changed", (await selectedDays()) === "Tuesday,Wednesday,Thursday");
  await click("Friday"); await click("Save"); await sleep(1500);
  await go(W); check("Settings doesn't change a customized week", (await shownDays()) === "25,27");
  await openDays(); await byId("use-default-days");
  check("default days include later changes to Settings", (await shownDays()) === "24,25,26,27" && (await customLabel()) === null && (await db.week("2026-11-23")).custom_days === null);
  check("hidden answers come back", (await inWeekRows()) === answersBefore && (await has("Ink & Drink")));
  await go("/settings"); await click("Friday"); await click("Save"); await sleep(1500);

  // On a saved week, with its commitment on a day that's removed.
  await go(W); await click("Save your plan"); await click("Change my answers"); await openDays();
  await pickDay("Tuesday"); check("the panel says a commitment stays", (await ev(`document.getElementById('week-days-staying')?.textContent ?? ''`)).includes("on Tuesday will stay on your plan"));
  await pickDay("Thursday"); await pickDay("Monday"); await byId("week-days-save");
  await go(W); t = await text();
  check("a saved week keeps its plan without a reset", t.includes("Your plan") && t.includes("Ink & Drink") && (await inWeekRows()) === answersBefore && (await db.week("2026-11-23")).is_saved, t.slice(0, 300));
  check("the commitment's day stays", (await shownDays()) === "23,24,25" && (await customLabel()) === "Mon and Wed only", `${await shownDays()} ${await customLabel()}`);
  check("a removed day only shows its commitment", (await ev(`document.querySelectorAll('#day-2026-11-24 .item').length`)) === 1 && !(await ev(`document.getElementById('day-2026-11-24').innerText.includes('To review')`)));
  check("no preferences banner on a customized week", !(await ev(`!!document.getElementById('preferences-banner')`)));
  await shot("custom-decided");
  const mondayEvents = must(await admin.from("events").select("id").eq("event_date", "2026-11-23").eq("is_active", true)).length;
  if (mondayEvents) check("events on an added day are up for review", await ev(`!!document.getElementById('review-banner')`));
  await click("Change my answers"); await menu("Skip this week"); await click("Review this week");
  check("skipping and un-skipping keeps custom days", (await customLabel()) === "Mon and Wed only");
  await click("Change my answers"); await menu("Reset Choices");
  check("reset says custom days stay", (await ev(`document.getElementById('reset-text').textContent`)).endsWith("This week keeps its custom days."));
  await click("Reset"); await sleep(500);
  check("reset keeps custom days", (await shownDays()) === "23,25" && (await db.week("2026-11-23")).is_saved === false && String((await db.week("2026-11-23")).custom_days) === "2026-11-23,2026-11-25", await shownDays());

  // Thanksgiving has nothing listed, so this empties the week.
  await openDays(); await pickDay("Thursday"); await pickDay("Monday"); await pickDay("Wednesday"); await byId("week-days-save");
  check("an empty week offers a way back", (await has("Nothing is listed on these days")) && (await has("Use my default days")));
  await shot("custom-empty");
  await go("/"); check("an empty customized week opens from home", await ev(`document.getElementById('week-2026-11-23').tagName==='A'`)); await shot("home-custom-empty");
  await go(W); check("an empty customized week still opens", (await ev(`location.pathname`)) === W);
  await viewport(390, 844, true); await openDays(); check("the panel fits a phone", (await noSideways()) && (await ev(`document.getElementById('week-days').getBoundingClientRect().right<=390`))); await shot("phone-days-panel");
  await viewport(320, 568, true); await sleep(200); check("the panel fits a small phone", await ev(`(()=>{const d=document.getElementById('week-days');return d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().right<=320&&Math.abs(document.getElementById('week-days-save').offsetTop-document.getElementById('week-days-cancel').offsetTop)<4})()`)); await shot("phone-320-days-panel");
  await byId("week-days-cancel"); await viewport(1280, 1250);
  await click("Use my default days"); await sleep(500); check("going back restores the week", (await shownDays()) === "24,25,26" && (await customLabel()) === null);

  if (notReady.length) { await go(`/weeks/${notReady[0].start_date}`); check("a week that isn't ready goes home", (await ev(`location.pathname`)) === "/"); }
  await go("/weeks/not-a-date"); check("a bad address shows not found", await has("doesn't exist"));

  // ---------- phone ----------
  for (const [w, h] of [[390, 844], [320, 568]]) {
    await viewport(w, h, true);
    for (const path of ["/", W, "/weeks/2026-11-09", "/settings"]) { await go(path); check(`no sideways scroll ${w} ${path}`, await noSideways()); await shot(`phone-${w}${path.replaceAll("/", "-")}`); }
  }
  await viewport(390, 844, true); await go(W);
  const rail = `document.getElementById('rail')`, vis = `getComputedStyle(${rail}).visibility==='visible'`;
  check("bar is one row", await ev(`document.getElementById('save-bar').offsetHeight<=64`), await ev(`document.getElementById('save-bar').offsetHeight`));
  check("bar holds week, shortlist, save", await ev(`(()=>{const t=document.getElementById('save-bar').innerText;return t.includes('Nov 23')&&t.includes('Shortlist (0)')&&t.includes('Save')&&!!document.getElementById('more')})()`));
  check("dates and progress on the page", await ev(`document.querySelector('.phone-sum').innerText.includes('Mon Nov 23 - Sun Nov 29')&&document.querySelector('.phone-sum').innerText.includes('0 of 5 answered')`));
  check("answers run full width", await ev(`Math.abs(document.querySelector('.answers').getBoundingClientRect().width-(document.querySelector('.card').getBoundingClientRect().width-24))<1`));
  check("buttons are tall enough", await ev(`[...document.querySelectorAll('.answers .btn,#save-bar .btn,#save-bar .save,#save-bar .more')].every(b=>b.offsetHeight>=44)`));
  check("sheet starts closed", !(await ev(vis)));
  await click("Yes", "Ink"); await click("Yes", "When Art");
  check("count updates, sheet stays closed", (await ev(`document.getElementById('open-sheet').textContent==='Shortlist (2)'`)) && !(await ev(vis)));
  await click("No", "The Evolutionary"); await click("No", "Zoe");
  const noRows = `[...document.querySelectorAll('.said-no')]`;
  const noRowChecks = (width) => ev(`${noRows}.length===2&&${noRows}.every(r=>{const b=r.querySelector('.link').getBoundingClientRect(),c=r.getBoundingClientRect(),i=r.querySelector('span').getBoundingClientRect(),tm=r.querySelector('.said-no-time').getClientRects();return tm.length===1&&i.right<=b.left&&Math.abs(c.right-b.right)<=14&&Math.abs((b.top+b.bottom)/2-(c.top+c.bottom)/2)<2})&&document.documentElement.scrollWidth<=${width}`);
  check("No rows keep Restore in its own column", await noRowChecks(390));
  check("a long No row wraps its title", await ev(`${noRows}[0].querySelector('span').getClientRects()[0].height>30`));
  await shot("phone-no-rows");
  await viewport(320, 568, true); await sleep(200); check("No rows hold up at 320", await noRowChecks(320));
  await viewport(390, 844, true); await sleep(200);
  await click("Restore The Evolutionary Psychology of Infidelity"); await click("Restore Zoe Bayani");
  await click("Shortlist (2)"); await sleep(350);
  check("sheet opens below the bar", (await ev(vis)) && (await ev(`Math.round(${rail}.getBoundingClientRect().bottom)<=innerHeight&&${rail}.getBoundingClientRect().top>=document.getElementById('save-bar').getBoundingClientRect().bottom`)));
  check("focus moves to Done", await ev(`document.activeElement.id==='close-sheet'`)); await shot("phone-sheet");
  await click("Move When Art Was Dangerous: Surrealism During World War II up"); check("sheet stays open while ranking", await ev(`${rail}.classList.contains('open')`));
  await click("Done"); await sleep(350); check("Done closes", !(await ev(vis)));
  await click("Shortlist (2)"); await sleep(100); await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(350); check("escape closes the sheet", !(await ev(vis)));
  await click("Shortlist (2)"); await sleep(350); await ev(`document.getElementById('scrim').click()`); await sleep(350); check("tapping outside closes the sheet", !(await ev(vis)));
  await click("Shortlist (2)"); await click("Commit: Ink & Drink"); await click("Save your plan"); await sleep(400);
  t = await text(); check("save from the bar shows the plan", t.includes("Your plan") && t.includes("Booked?"));
  await click("Change my answers"); check("sheet closed after reopening", !(await ev(`${rail}.classList.contains('open')`)));
  await menu("Reset Choices"); await click("Reset"); await sleep(300);
  await viewport(820, 1100); await go(W); check("tablet uses the sheet too", await ev(`getComputedStyle(document.getElementById('open-sheet')).display!=='none'&&!(${vis})`));
  await viewport(1280, 1250); await go(W); check("desktop hides the sheet button", await ev(`getComputedStyle(document.getElementById('open-sheet')).display==='none'&&${vis}`));

  // ---------- days that have passed, on Wednesday, Nov 11 ----------
  // Sign-in cookies ignore the port, so the second server shares the session.
  await go("/", WEDNESDAY); t = await text();
  check("the week of Nov 2 is past by Nov 11", !t.includes("Week of Nov 2\n") && (await row("2026-11-09")).includes("This week"));
  await go("/weeks/2026-11-09", WEDNESDAY);
  const tuesdayPlan = must(await admin.from("events").select("id").eq("event_date", "2026-11-10").in("id", (await db.plan()).map((p) => p.event_id))).map((e) => e.id);
  check("the week has a plan entry on Tuesday", tuesdayPlan.length > 0);
  check("Tuesday plan cards ask Did you go? and can't be booked", await ev(`${JSON.stringify(tuesdayPlan)}.every(id=>{const c=document.getElementById('plan-'+id);return c&&!!c.querySelector('[data-log]')&&!c.querySelector('.booked-btns')&&!c.querySelector('.calendar-link')&&!c.innerText.includes('Checked')})`));
  check("later plan cards stay open", await ev(`[...document.querySelectorAll('.plan-card')].filter(c=>!c.querySelector('[data-log]')).every(c=>[...c.querySelectorAll('.booked-btns button')].every(b=>!b.disabled)&&!!c.querySelector('.calendar-link'))`));
  check("Tuesday in All Options says it has passed", await ev(`document.getElementById('day-2026-11-10').classList.contains('passed')&&document.getElementById('day-2026-11-10').innerText.includes('This day has passed')&&!document.getElementById('day-2026-11-11').classList.contains('passed')`));
  await shot("passed-decided");
  await go("/", WEDNESDAY); const thisWeek = await row("2026-11-09");
  check("home asks about this week's event once its day is over", thisWeek.includes("Did you go?") && thisWeek.includes("Decided") && (await ev(`document.querySelectorAll('#week-2026-11-09 [data-log]').length`)) === tuesdayPlan.length, thisWeek);
  await shot("home-ask");
  await openLog(tuesdayPlan[0]); await press("Didn't make it"); t = await pane();
  check("missing this week's event shows what's next", t.includes("Next up") && (await ev(`document.getElementById('next-up').getAttribute('href').startsWith('/weeks/2026-11-')`)), t);
  await shot("log-next-up");
  await ev(`document.getElementById('next-up').click()`); await sleep(1500);
  check("and opens it", (await ev(`location.pathname`)).startsWith("/weeks/2026-11-") && !(await modalOpen()));
  await go("/weeks/2026-11-09", WEDNESDAY);
  await click("Change my answers");
  check("Tuesday's answers are disabled", await ev(`(()=>{const b=[...document.querySelectorAll('#day-2026-11-10 .answers button')];return b.length>0&&b.every(x=>x.disabled)})()`));
  check("Wednesday's answers still work", await ev(`[...document.querySelectorAll('#day-2026-11-11 .answers button')].every(x=>!x.disabled)`));
  check("Tuesday's Restore links are disabled", await ev(`[...document.querySelectorAll('#day-2026-11-10 .said-no .link')].every(x=>x.disabled)`));
  check("Tuesday's shortlist entries are locked", await ev(`${JSON.stringify(tuesdayPlan)}.every(id=>{const p=document.getElementById('pick-'+id);return p&&p.classList.contains('passed')&&[...p.querySelectorAll('button')].every(b=>b.disabled)})`));
  await menu("Reset Choices"); t = await ev(`document.getElementById('reset-text').textContent`);
  check("reset on a started week only clears today on", t.startsWith("Your answers and plan from today on will be cleared") && t.endsWith("Earlier days stay as they are."), t);
  await click("Cancel");
  await shot("passed-review");
  const rowsBefore = await inWeekRows();
  await openDays();
  check("passed days can't be switched", await ev(`document.querySelector('#week-days button[aria-label^="Tuesday,"]').disabled&&!document.querySelector('#week-days button[aria-label^="Friday,"]').disabled`));
  await pickDay("Thursday"); await pickDay("Friday"); await byId("week-days-save");
  check("a started week keeps its passed days", (await shownDays()).startsWith("10,11") && (await shownDays()).endsWith("13") && (await inWeekRows()) === rowsBefore, await shownDays());
  await openDays(); await byId("use-default-days"); check("and goes back", (await customLabel()) === null && (await inWeekRows()) === rowsBefore);

  // ---------- automations, for admins only ----------
  // Asks the database directly, the way someone would to get around the page.
  const ask = async (table, method = "GET", body) => {
    const r = await fetch(`${URL_}/rest/v1/${table}`, { method, headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${account.session.access_token}`, "Content-Type": "application/json", Prefer: "return=representation" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { ok: r.ok, rows: r.ok ? await r.json() : [] };
  };
  const visible = async () => (await Promise.all(["admins", "import_runs", "source_events"].map(async (table) => (await ask(`${table}?limit=5`)).rows.length))).join();
  await go("/"); await click("Account");
  check("others don't see the Automations link", !(await has("Automations")) && (await has("Past Weeks")));
  await go("/automations"); t = await text();
  check("others get Not Found", t.includes("That page doesn't exist") && !t.includes("Next Run") && !(await ev("document.title")).includes("Automations"), t);
  check("others can't read the data directly", (await visible()) === "0,0,0", await visible());
  check("nobody can make themselves an admin", !(await ask("admins", "POST", { user_id: account.user.id })).ok && must(await admin.from("admins").select("user_id").eq("user_id", account.user.id)).length === 0);
  must(await admin.from("admins").insert({ user_id: account.user.id }));
  await go("/"); await click("Account"); await click("Automations"); await sleep(1500); t = await text();
  const cells = (n) => ev(`[...document.querySelectorAll('.automations tbody tr')].map(r=>r.children[${n}].innerText)`);
  check("an admin sees every automation", (await ev("location.pathname")) === "/automations" && (await cells(0)).join() === "Black Link Up,Baby's All Right,Lectures on Tap,The Moth,Recess Grove,Notion to dew", t.slice(0, 600));
  check("each one has a status", (await cells(1)).every((s) => ["Success", "Failed", "Sync in Progress", "Warning", "Missed"].includes(s)), await cells(1));
  check("each one has a last run, result, last updates and next run", (await cells(2)).every((s) => /at \d+:\d+ [AP]M$/.test(s)) && (await cells(3)).every(Boolean) && (await cells(4)).every((s) => /^None yet$|^\d+ events? .+\n.+ at \d/.test(s)) && (await cells(5)).every((s) => /^(Daily|Weekly|Monthly) Sync\n.+ at \d/.test(s)), t.slice(0, 900));
  check("the summary line and recent runs are gone", !/are working|need a look|needs a look|Recent runs/.test(t));
  check("events to check come first, if there are any", await ev(`(()=>{const c=document.getElementById('events-to-check');return !c||!!(c.compareDocumentPosition(document.getElementById('automations'))&4)&&c.querySelectorAll('li').length>0})()`));
  check("an admin only sees their own admin entry", (await ask("admins")).rows.length === 1);
  // No run has the id 0, so this can't change anything even if it's allowed.
  const changes = await Promise.all([ask("import_runs?id=eq.0", "PATCH", { alerted: true }), ask("import_runs?id=eq.0", "DELETE"), ask("source_events?id=eq.0", "DELETE"), ask("admins?user_id=eq.00000000-0000-0000-0000-000000000000", "DELETE")]);
  check("even an admin can't change any of it", changes.every((c) => !c.ok));
  await shot("automations");
  const lefts = () => ev(`[...document.querySelector('.automations tbody tr').children].slice(0,3).map(c=>Math.round(c.getBoundingClientRect().left))`);
  await viewport(800, 900); await sleep(300);
  const [source, status, lastRun] = await lefts();
  await ev(`document.querySelector('.scroll').scrollLeft=200`); await sleep(300);
  const moved = await lefts();
  check("source and status stay put when the table scrolls", moved[0] === source && moved[1] === status && moved[2] < lastRun && (await ev(`document.querySelector('.scroll').classList.contains('is-scrolled')`)), [source, status, lastRun, moved]);
  check("only the table scrolls sideways", await noSideways()); await shot("automations-scrolled");
  await viewport(320, 800, true); await sleep(300);
  check("automations fit a small phone", (await noSideways()) && (await ev(`(()=>{const s=document.querySelector('.scroll');return s.scrollWidth<=s.clientWidth})()`)));
  await viewport(390, 844, true); await go("/automations"); await shot("automations-phone");
  check("links are easy to tap", await ev(`[...document.querySelectorAll('.flagged-links .link')].every(x=>x.getBoundingClientRect().height>=44)`));
  await viewport(1280, 1250);

  // ---------- the page the email opens ----------
  {
    // Nothing here sends an email. It only follows the links one would hold.
    const went = (id, answer) => `/went/${id}${answer ? `?answer=${answer}` : ""}`;
    const forget = async (id) => must(await admin.from("attendance").delete().eq("user_id", account.user.id).eq("event_id", id));
    const at = () => ev(`location.pathname+location.search`);
    const cookies = Object.entries(sessionCookies(account.session)).map(([n, v]) => `${n}=${v}`).join("; ");
    await forget(firstPast.id);
    const scan = await fetch(BASE + went(firstPast.id, "yes"), { headers: { cookie: cookies } });
    check("loading the link without a browser saves nothing", scan.status === 200 && (await scan.text()).includes(firstPast.name) && !(await logged(firstPast.id)), scan.status);
    await go(went(firstPast.id)); t = await text();
    check("without an answer it just asks", t.includes("Did you go?") && !t.includes("Woohoo") && !(await logged(firstPast.id)), t);
    await go(went(firstPast.id, "yes")); await sleep(1000); t = await text();
    check("I went is saved and shows the questions", t.includes("Woohoo!") && t.includes("How was it?") && (await logged(firstPast.id))?.went === true, t);
    check("the answer leaves the address", (await at()) === went(firstPast.id), await at());
    check("there's no modal and no Next", !(await modalOpen()) && (await ev(`document.getElementById('log-done')?.textContent`)) === "Done" && !(await ev(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Next')`)));
    await shot("went-page");
    await click("Loved it"); await sleep(800);
    check("a question saves there", !!(await logged(firstPast.id)).rating);
    const kept = JSON.stringify(await logged(firstPast.id));
    await go(went(firstPast.id, "no")); await sleep(1000);
    check("an answered event opens as it was", (await has("Woohoo!")) && JSON.stringify(await logged(firstPast.id)) === kept && (await at()) === went(firstPast.id));
    for (const [w, h] of [[390, 844], [320, 568]]) {
      await viewport(w, h, true); await sleep(300);
      check(`it fits a ${w} phone`, (await noSideways()) && (await ev(`[...document.querySelectorAll('.log-page button,.log-done')].every(b=>b.getBoundingClientRect().height>=44)`)));
      await shot(`went-page-${w}`);
    }
    await viewport(1280, 1250);
    await click("Done"); await sleep(1200); check("Done goes home", (await at()) === "/");
    await forget(firstPast.id);
    await go(went(firstPast.id, "no")); await sleep(1000);
    check("Didn't make it is saved", (await logged(firstPast.id))?.went === false && (await has("What got in the way?")));
    await click("Clear my answer"); await sleep(800);
    await ev(`location.reload()`); await sleep(1800);
    check("clearing sticks after a reload", !(await logged(firstPast.id)) && !(await has("What got in the way?")));
    await go(went(PAST[2].id, "yes")); check("an event off the plan goes home", (await at()) === "/" && !(await logged(PAST[2].id)));
    await go(went("no-such-event", "yes")); check("so does one that doesn't exist", (await at()) === "/");
    await go(went(notBookedEvent.id, "yes")); check("and one that hasn't happened", (await at()) === "/" && !(await logged(notBookedEvent.id)));

    await send("Network.clearBrowserCookies");
    const returnCookie = async () => (await send("Network.getCookies", { urls: [BASE] })).cookies.find((c) => c.name === "dew-return");
    await go(went(firstPast.id, "yes"));
    check("signed out, it asks to sign in first", (await at()) === "/login" && (await has("Sign in and dew will save your answer.")) && !(await logged(firstPast.id)));
    const back = await returnCookie();
    check("and remembers the event", decodeURIComponent(back?.value ?? "") === went(firstPast.id, "yes") && back.httpOnly, JSON.stringify(back));
    await send("Network.setCookie", { name: "dew-return", value: encodeURIComponent("//example.com/?answer=yes"), domain: "localhost", path: "/" });
    await go("/login"); check("another website is never remembered", !(await has("dew will save your answer")));
    await send("Network.clearBrowserCookies");
    await go("/past-weeks"); check("other pages aren't remembered", (await at()) === "/login" && !(await returnCookie()));
    await setSession(account.session);
    await go(went(firstPast.id, "yes")); await sleep(1000);
    check("signed in again, the answer is saved", (await logged(firstPast.id))?.went === true);
  }

  // ---------- security and the real data ----------
  check("the owner's data is untouched", ownerBefore === (await ownerData()));
  check("no page errors", pageErrors.length === 0, [...new Set(pageErrors)].join(" | ").slice(0, 500));

  // ---------- log out, last because it ends the session ----------
  await go("/"); await click("Account"); await click("Log out"); await sleep(1200);
  check("log out goes to login", (await ev(`location.pathname`)) === "/login" && (await has("Continue with Google")));
  await go("/"); check("signed out stays out", (await ev(`location.pathname`)) === "/login");
}

try {
  await main();
} catch (error) {
  failures++;
  console.error("ERROR", error.message);
  if (ws) await shot("error").catch(() => {});
} finally {
  await removeTestAccount();
  console.log(`test account removed. ${passes} passed, ${failures} failed.`);
  ws?.close(); chrome.kill(); process.exit(failures ? 1 : 0);
}
