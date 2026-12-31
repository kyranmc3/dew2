import assert from "node:assert/strict";
import { test } from "node:test";
import { timeText, shortDate, time12 } from "../../../src/lib/weeks/format.ts";
import { readAnswer, returnPath } from "../../../src/lib/attendance/link.ts";
import { answerUrl, buildEmail, subject, when, type Due, type EmailEvent } from "./email.ts";

const event = (extra: Partial<EmailEvent> = {}): EmailEvent => ({ id: "a-1", name: "Art", start_time: "18:00:00", end_time: "21:00:00", place: "Gallery, Clinton Hill", poster: "https://x.test/p.jpg", ...extra });
const due = (events: EmailEvent[], days_ago = 1): Due => ({ user_id: "u", email: "you@example.com", event_date: "2027-01-07", days_ago, events });

test("the subject names the event", () => {
  const of = (...names: string[]) => subject(due(names.map((name) => event({ name }))));
  assert.equal(of("Keep Warm"), "How was Keep Warm?");
  assert.equal(of("My Kid Could Paint That: Chao Williams' Debut Solo Art Exhibition"), "How was My Kid Could Paint That?");
  assert.equal(of("Trivia: The Sequel"), "How was Trivia: The Sequel?");
  assert.equal(of("Who Gets to Decide?"), "How was Who Gets to Decide?");
  assert.equal(of("Poetry", "Qendresa"), "How were Poetry and Qendresa?");
  assert.equal(of("A", "B", "C"), "How were your 3 events on Thursday?");
});

test("dates and times read the way they do in the app", () => {
  for (const [start_time, end_time] of [["18:00:00", "21:00:00"], ["11:30:00", "13:00:00"], ["22:00:00", null], ["00:15:00", null]] as const)
    assert.equal(when("2027-01-07", { start_time, end_time }), `${shortDate("2027-01-07")}, ${timeText({ start: time12(start_time), end: time12(end_time) })}`);
  assert.equal(when("2027-01-07", { start_time: null, end_time: null }), "Thu, Jan 7");
});

test("each button carries its own event and answer, and works after sign-in", () => {
  const { html, text } = buildEmail(due([event(), event({ id: "b-2", name: "Music" })]), "https://dew.test");
  for (const id of ["a-1", "b-2"]) for (const answer of ["yes", "no"] as const) {
    const url = answerUrl("https://dew.test", id, answer);
    assert.equal(html.split(`<a ses:no-track href="${url}"`).length, 2);
    assert.ok(text.includes(url));
    const { pathname, search, searchParams } = new URL(url);
    assert.equal(returnPath(pathname + search), pathname + search);
    assert.equal(readAnswer(searchParams.get("answer")), answer === "yes");
  }
});

test("names can't break the email, and it holds nothing private", () => {
  const { html } = buildEmail(due([event({ name: `<script>"Tom" & Jerry's` })]), "https://dew.test");
  assert.ok(!html.includes("<script>") && html.includes("&#60;script&#62;"));
  assert.ok(!html.includes("you@example.com"));
});

test("it works without a poster or a place", () => {
  const { html } = buildEmail(due([event({ poster: null, place: "" })]), "https://dew.test");
  assert.ok(!html.includes("<img") && !html.includes("null") && !html.includes("undefined"));
});
