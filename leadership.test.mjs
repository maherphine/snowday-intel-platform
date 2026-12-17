import test from "node:test";
import assert from "node:assert/strict";
import { leadership } from "./leadership.mjs";
import { evaluate } from "./historical/benchmark.mjs";
test("actual leadership transition and continuous interim service", () => {
  assert.equal(leadership("2025-06-30").superintendent, "Term A");
  assert.equal(leadership("2025-07-01").superintendent, "Term B");
  assert.equal(
    leadership("2025-10-01").termId,
    leadership("2026-12-01").termId,
  );
  assert.equal(leadership("2026-12-01", "Other"), null);
});
test("new tenure resets only the adjustment and uses earlier winters for fitting", () => {
  const rows = [2023, 2024, 2025, 2026].flatMap((year) =>
    Array.from({ length: 30 }, (_, i) => {
      const day = year + "-12-" + String(i + 1).padStart(2, "0");
      return {
        day,
        id: year * 100 + i,
        leadership: leadership(day),
        horizon: "21:00",
        mode: "ndfd-proxy",
        earliest: day + "T10:00Z",
        cutoff: day + "T03:00Z",
        announcementTimeVerified: true,
        v2: 0.5,
        snow: 1,
        ruralSnow: 1,
        ice: 0,
        low: 31,
        y: Number(i < (year < 2025 ? 10 : 25)),
      };
    }),
  );
  const result = evaluate(rows, "21:00", "ndfd-proxy", "leadership");
  const first = result.folds[1].predictions[0],
    later = result.folds[2].predictions[0];
  assert.equal(first.candidate, first.districtOnly);
  assert.ok(later.candidate > later.districtOnly);
  assert.equal(result.promotionGate.automaticPromotion, false);
  assert.ok(result.promotionGate.eligibleEvents >= 30);
});
