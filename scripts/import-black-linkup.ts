// Adds a month of The Black Linkup's NYC events to the Notion Activity Database, and
// updates ones that changed. It never deletes. Run `npm run sync` afterward.
//
//   npm run import:black-linkup -- --month 2027-01            preview, changes nothing
//   npm run import:black-linkup -- --month 2027-01 --write    writes to Notion

import { planImport, newPage, readFeed, SITE, SOURCE } from "./lib/black-linkup.ts";
import { DATA_SOURCE_ID, fetchPages, notion } from "./lib/notion-api.ts";
import { todayInNewYork } from "../src/lib/weeks/format.ts";

const month = process.argv[process.argv.indexOf("--month") + 1];
const write = process.argv.includes("--write");
if (!process.argv.includes("--month") || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "")) throw new Error("Pass a month, like --month 2027-01");

const [year, monthNumber] = month.split("-").map(Number);
const today = todayInNewYork();
const first = `${month}-01` < today ? today : `${month}-01`;
const last = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
if (first > last) throw new Error(`${month} is over`);

const response = await fetch(`${SITE}api/events`, { signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`The Black Linkup returned ${response.status}`);
const listings = readFeed(await response.json(), "NYC", first, last);
if (listings.length === 0) throw new Error(`No NYC events listed for ${first} to ${last}`);

const [pages, database] = await Promise.all([fetchPages(first, last), notion("GET", `data_sources/${DATA_SOURCE_ID}`)]);
const plan = planImport(listings, pages);

const count = (values: string[]) =>
  Object.entries(values.reduce<Record<string, number>>((all, v) => ({ ...all, [v]: (all[v] ?? 0) + 1 }), {}))
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `${name} ${n}`)
    .join(", ");
const missingOptions = (property: string, values: (string | null)[]) => {
  const known = new Set(database.properties[property].select.options.map((o: { name: string }) => o.name));
  return [...new Set(values)].filter((v): v is string => !!v && !known.has(v)).sort();
};

console.log(`${first} to ${last}: ${listings.length} listed, ${plan.create.length} new, ${plan.update.length} changed, ${plan.unchanged} unchanged.`);
for (const l of plan.create) {
  const gaps = [!l.start && "no time", !l.neighborhood && "no neighborhood", !l.poster && "no poster"].filter(Boolean).join(", ");
  console.log(`New: ${l.date} | ${l.name} | ${l.start ?? "?"} to ${l.end ?? "?"} | ${l.venue ?? "?"} | ${l.neighborhood ?? "?"} | ${l.type}${gaps ? ` | ${gaps}` : ""}`);
}
for (const u of plan.update) console.log(`Changed: ${u.label}: ${u.changes.join("; ")}`);
for (const e of plan.elsewhere) console.log(`Already listed: ${e}`);
for (const m of plan.missing) console.log(`No longer listed, left as is: ${m}`);
if (plan.create.length) {
  console.log(`Types: ${count(plan.create.map((l) => l.type))}`);
  console.log(`Neighborhoods: ${count(plan.create.map((l) => l.neighborhood ?? "blank"))}`);
  const options = { Source: [SOURCE], Neighborhood: plan.create.map((l) => l.neighborhood), Type: plan.create.map((l) => l.type) };
  for (const [property, values] of Object.entries(options)) {
    const added = missingOptions(property, values);
    if (added.length) console.log(`New ${property} options in Notion: ${added.join(", ")}`);
  }
}

if (!write) {
  console.log("Preview only. Nothing was changed. Add --write to save to Notion.");
} else {
  // One at a time, to stay under Notion's rate limit. If this stops partway, running it
  // again picks up where it left off.
  for (const l of plan.create) await notion("POST", "pages", { parent: { type: "data_source_id", data_source_id: DATA_SOURCE_ID }, ...newPage(l) });
  for (const u of plan.update) await notion("PATCH", `pages/${u.id}`, { properties: u.properties });
  console.log(`Saved to Notion: ${plan.create.length} added, ${plan.update.length} updated. Run npm run sync to load them.`);
}
