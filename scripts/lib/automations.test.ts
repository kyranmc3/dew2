import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTOMATIONS, ENOUGH, SYNC } from "../../src/lib/automations/schedule.ts";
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
