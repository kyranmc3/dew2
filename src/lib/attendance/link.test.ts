import assert from "node:assert/strict";
import { test } from "node:test";
import { readAnswer, returnPath, wentPath } from "./link.ts";

test("an email link survives the trip through sign-in", () => {
  const id = "40ae9a68-b53c-8012-adfc-000bc54e0785";
  for (const path of [wentPath(id), wentPath(id, "yes"), wentPath(id, "no")]) assert.equal(returnPath(path), path);
});

test("sign-in never leads anywhere but an event page", () => {
  for (const value of [undefined, "", "/", "/settings", "https://example.com", "//example.com", "/went/", "/went/a/b", "/went/..%2f", "/went//example.com", "/went/a?answer=maybe", "/went/a?answer=yes&next=//example.com", "/went/a\n", "/\\example.com", "javascript:alert(1)"])
    assert.equal(returnPath(value), null, String(value));
});

test("only yes and no are answers", () => {
  assert.deepEqual(["yes", "no", "maybe", undefined, ["yes"]].map(readAnswer), [true, false, null, null, null]);
});
