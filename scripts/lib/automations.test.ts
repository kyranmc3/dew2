import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AUTOMATIONS, ENOUGH, STARTS, SYNC } from "../../src/lib/automations/schedule.ts";
import { babys } from "./babys.ts";
import { blackLinkup } from "./black-linkup.ts";
import { lecturesOnTap } from "./lectures-on-tap.ts";
import { recessGrove } from "./recess-grove.ts";
import { theMoth } from "./the-moth.ts";

// A name that doesn't match would run a monthly source every day.
test("the shared list matches each source's name", () => {
  assert.deepEqual(AUTOMATIONS, [...[blackLinkup, babys, lecturesOnTap, theMoth, recessGrove].map((info) => info.name), SYNC]);
  assert.deepEqual(Object.keys(ENOUGH), [lecturesOnTap, theMoth, recessGrove].map((info) => info.name));
});

test("the shared start times match the GitHub schedule", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/sync.yml", import.meta.url), "utf8");
  const starts = [...workflow.matchAll(/cron: "(\d+) (\d+) \* \* \*"/g)].map(([, minute, hour]) => `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`);
  assert.deepEqual(starts, STARTS);
});
