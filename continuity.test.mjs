import test from "node:test";
import assert from "node:assert/strict";
import { reading, enrichPoints, observePoints } from "./continuity.mjs";
import { snow } from "./model.mjs";
const hour = 3600000;
const start = Date.parse("2026-12-14T06:00Z");
const stamp = (i) => new Date(start + i * hour).toISOString();
const entry = (offset, duration, amount) => ({
  validTime: stamp(offset) + "/PT" + duration + "H",
  value: amount,
});
const point = {
  name: "Defiance",
  grid: "test",
  gridAt: stamp(-1),
  snow: [entry(0, 6, 25.4)],
};
test("elapsed intervals survive rolloff without being reclassified as observations", () => {
  const fresh = { ...point, gridAt: stamp(3), snow: [entry(3, 6, 50.8)] };
  const [merged] = enrichPoints([fresh], [point], start + 3 * hour);
  assert.equal(merged.continuity.retainedHours, 3);
  assert.equal(snow(merged.snow, start, start + 9 * hour), 2.5);
  assert.equal(merged.snow[0].issuedAt, stamp(-1));
  const [again] = enrichPoints([fresh], [merged], start + 4 * hour);
  assert.deepEqual(again.snow, merged.snow);
  assert.equal(
    snow(
      enrichPoints([fresh], [point], start + 2 * hour)[0].snow,
      start,
      start + 9 * hour,
    ),
    null,
  );
});
test("duplicates, stale intervals and wrong locations cannot hide an evidence gap", () => {
  for (const old of [
    { ...point, gridAt: stamp(-20) },
    { ...point, grid: "other" },
    { ...point, snow: [entry(0, 6, 25.4), entry(0, 1, 10)] },
  ]) {
    const [result] = enrichPoints(
      [{ ...point, snow: [] }],
      [old],
      start + 3 * hour,
    );
    assert.equal(snow(result.snow, start, start + 3 * hour), null);
  }
});
const data = {
  timestamp: stamp(0),
  temperature: { unitCode: "wmoUnit:degC", value: 0 },
  windSpeed: { unitCode: "wmoUnit:km_h-1", value: 16.09344 },
  visibility: { unitCode: "wmoUnit:m", value: 1609.344 },
};
test("station units, missing humidity and late reports", () => {
  const o = reading("KSUS", data, start);
  assert.equal(o.temperatureF, 32);
  assert.equal(o.windMph, 10);
  assert.equal(o.visibilityMi, 1);
  assert.equal(o.wetBulbF, null);
  assert.throws(() => reading("KSUS", data, start + 2 * hour));
  assert.throws(() =>
    reading(
      "KSUS",
      { ...data, temperature: { unitCode: "wmoUnit:degC", value: null } },
      start,
    ),
  );
});
test("nearby stations fall back and deduplicate in one cycle", async () => {
  const reads = [];
  const result = await observePoints(
    [{ name: "Defiance" }, { name: "New Melle" }],
    async (url) => {
      reads.push(url);
      if (url.includes("KFYG")) return { ok: false, status: 503 };
      return {
        ok: true,
        json: async () => ({
          properties: { ...data, timestamp: new Date().toISOString() },
        }),
      };
    },
  );
  assert.equal(reads.length, 2);
  assert.ok(result.every((p) => p.observation.station === "KSUS"));
});
test("temperature trend retains distinct readings but expires prior-station evidence", () => {
  const sample = (index, temperatureF, station = "KSUS") => ({
    ...point,
    observation: { observedAt: stamp(index), temperatureF, station },
  });
  const first = enrichPoints([sample(0, 36)], [], start);
  const second = enrichPoints([sample(1, 31)], first, start + hour);
  assert.equal(second[0].continuity.temperatureChangeF, -5);
  assert.equal(second[0].continuity.freezeTransition, true);
  const same = enrichPoints([sample(1, 31)], second, start + hour);
  assert.equal(same[0].continuity.temperatureHistory.length, 2);
  const changed = enrichPoints([sample(2, 30, "KFYG")], same, start + 2 * hour);
  assert.equal(changed[0].continuity.temperatureChangeF, null);
  assert.equal(changed[0].continuity.freezeTransition, false);
});

test("late reissue cannot erase a forecast just before an elapsed hour rolls off", () => {
  const revised = { ...point, gridAt: stamp(3), snow: [entry(0, 9, 0)] };
  const [a] = enrichPoints([revised], [point], start + 3 * hour);
  assert.equal(a.snow[0].issuedAt, stamp(-1));
  assert.equal(a.snow[0].retained, true);
  assert.equal(a.snow[3].value, 0);
  const next = { ...revised, gridAt: stamp(4), snow: [entry(1, 8, 0)] };
  const [b] = enrichPoints([next], [a], start + 4 * hour);
  assert.equal(b.snow[0].value, point.snow[0].value / 6);
  const broken = { ...revised, snow: [entry(0, 9, 0), entry(0, 1, 4)] };
  const [c] = enrichPoints([broken], [a], start + 4 * hour);
  assert.equal(snow(c.snow, start, start + hour), null);
});
