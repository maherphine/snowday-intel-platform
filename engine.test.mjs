import { test } from "node:test";
import assert from "node:assert/strict";
import { estimate } from "./engine.mjs";
test("weighted scenario calculation", () =>
  assert.equal(
    estimate([
      { weight: 30, closure: 20 },
      { weight: 50, closure: 60 },
      { weight: 20, closure: 95 },
    ]),
    55,
  ));
test("invalid totals and null inputs rejected", () => {
  assert.throws(() =>
    estimate([
      { weight: 10, closure: 20 },
      { weight: 20, closure: 60 },
      { weight: 20, closure: 95 },
    ]),
  );
  assert.throws(() =>
    estimate([
      { weight: null, closure: 20 },
      { weight: 80, closure: 60 },
      { weight: 20, closure: 95 },
    ]),
  );
});
