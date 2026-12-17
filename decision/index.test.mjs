import test from "node:test";
import assert from "node:assert/strict";
import { decision } from "./index.mjs";
import { pool } from "./pooling.mjs";
import { local } from "../historical/archive.mjs";

const district = "Francis Howell";
const today = "2026-12-14";
const iso = (t) => new Date(t).toISOString();
const state = {
  forecast: {
    probability: 45,
    status: "Live",
    version: "2.0",
    targetDate: today,
  },
};
const run = (rows, s = state, now = local(today, -6)) => decision(rows, s, now);

function fixture(year, index, positive, extra = {}) {
  const day = iso(
    Date.parse(year + "-12-01T12:00Z") + index * 86400000 * 3,
  ).slice(0, 10);
  const at = positive ? [-4, -2, 4, 6][index % 4] : 10;
  return {
    district,
    day,
    mode: "ndfd-proxy",
    horizon: "18:00",
    cutoff: iso(local(day, -6)),
    announcedAt: iso(local(day, at)),
    earliest: iso(local(day, at)),
    reason: null,
    status: positive ? "AMI" : "Open",
    y: Number(positive),
    weather: positive,
    v2: 0.45,
    ...extra,
  };
}
const year = (n, positives) =>
  Array.from({ length: 24 }, (_, i) => fixture(n, i, i < positives));
const cases = [...year(2023, 6), ...year(2024, 6), ...year(2025, 19)];

test("sparse and unverified outcomes never produce research probabilities", () => {
  const result = run([
    {
      day: "2025-01-07",
      district,
      status: "Closed",
      weather: true,
      verified: true,
      eligible: false,
      announcedAt: null,
    },
    { day: "2025-01-08", district, status: "Unknown", verified: true },
    { ...fixture(2025, 10, false), verified: false },
  ]);
  assert.equal(result.probability, null);
  assert.equal(result.researchOnly, true);
  assert.equal(result.comparisons[0].days, 1);
  assert.equal(result.comparisons[0].events, 1);
  assert.equal(result.timing.events, 0);
  assert.equal(result.timing.windows.length, 4);
  assert.ok(result.timing.windows.every((w) => w.probability === null));
  assert.ok(result.reason);
});

test("one observation per district date, no mixing modes, forecasts after decision or future knowledge", () => {
  const original = run(cases);
  assert.equal(original.days, 72);
  assert.equal(original.mode, "ndfd-proxy");
  assert.equal(original.horizon, "18:00");
  assert.ok(original.eligible);
  const shuffled = run([
    ...cases,
    ...cases,
    fixture(2026, 20, true),
    fixture(2022, 1, true, { availableAt: "2026-01-01T00:00:00Z" }),
    fixture(2022, 2, true, { announcedAt: "2021-01-01T18:00:00Z" }),
    fixture(2022, 3, true, { confirmedAt: "2028-01-01T00:00:00Z" }),
    fixture(2022, 4, true, { mode: "live-v2" }),
    fixture(2022, 5, true, { reason: "missing forecast" }),
    fixture(2022, 6, true, { horizon: "21:00" }),
  ]);
  assert.equal(shuffled.days, original.days);
  assert.equal(shuffled.probability, original.probability);
  assert.ok(shuffled.rejected.future);
});

test("mixed outcomes, reversals and corrections are quarantined by district day", () => {
  const r = run([
    ...cases,
    { ...cases[0], status: "Open", weather: false, y: 0 },
    { ...cases[1], reversal: true },
    { ...cases[2], originalStatus: "Delayed" },
    { ...cases[3], correction: true },
    { ...cases[4], earliest: iso(local(cases[4].day, -5)) },
  ]);
  assert.equal(r.days, 67);
  assert.equal(r.rejected.conflictingOrReversed, 4);
  assert.equal(r.rejected.revisedTime, 1);
});

test("tenure adjustments shrink and reset on a previously unseen term", () => {
  const current = run(cases);
  assert.equal(current.leadership.days, 24);
  assert.ok(current.leadership.effect > 0);
  assert.ok(
    current.interval[0] < current.probability &&
      current.probability < current.interval[1],
  );
  const reset = run(cases.slice(0, 48));
  assert.equal(reset.leadership.days, 0);
  assert.equal(reset.leadership.effect, 0);
  assert.equal(reset.probability, reset.districtOnly);
});

test("regional pooling moves neighboring estimates toward a shared distribution", () => {
  const sample = [
    { district: "A", term: null, base: 0.5, y: 0, day: "2024-03-12" },
  ];
  const pooled = pool([
    ...sample,
    ...year(2023, 24).map((x) => ({ ...x, district: "B", base: 0.5 })),
  ]);
  const own = pool(sample)("A", 0.5).mean;
  const adjusted = pooled("A", 0.5).mean;
  assert.ok(adjusted > own);
  assert.ok(adjusted < pooled("B", 0.5).mean);
  assert.equal(pooled("unseen", 0.5), null);
});

test("competing announcement windows respect risk sets and censoring", () => {
  const { timing } = run(cases);
  assert.equal(timing.reason, null);
  assert.equal(timing.windows[0].atRisk, 72);
  assert.equal(timing.windows[1].atRisk, 72 - timing.windows[0].events);
  assert.ok(
    timing.windows.every(
      (w, i) => !i || w.survival < timing.windows[i - 1].survival,
    ),
  );
  const total = timing.windows.reduce((s, w) => s + w.probability, 0);
  assert.ok(total > 0 && total + timing.windows.at(-1).survival <= 100.2);
  assert.ok(Math.abs(total - timing.probability) < 0.21);
  const later = run(cases, state, local(today, 0));
  assert.ok(
    later.timing.windows
      .slice(0, 2)
      .every((w) => w.expired && w.probability === null),
  );
  assert.ok(later.timing.days < timing.days);
  assert.equal(later.probability, null);
});

test("frozen dates and stale forecasts cannot emit a candidate", () => {
  assert.equal(
    run(cases, { ...state, outcome: { outcome: "AMI" } }).probability,
    null,
  );
  assert.equal(
    run(cases, { forecast: { ...state.forecast, status: "Stale" } })
      .probability,
    null,
  );
  assert.equal(run(cases, state, local(today, 9)).probability, null);
  assert.equal(run(cases, {}, NaN).probability, null);
});

test("missing first disclosure never contributes even with a later announcement", () => {
  const missing = run(cases.map((r) => ({ ...r, earliest: null })));
  assert.equal(missing.days, 0);
  assert.equal(missing.timing.days, 0);
  assert.equal(missing.probability, null);
  assert.equal(
    run(cases, { forecast: { ...state.forecast, version: "2.1" } }).probability,
    run(cases).probability,
  );
});

test("regional evidence without weather contributes to timing only and excludes outer tier", () => {
  const a = {
    verified: true,
    eligible: true,
    district: "Wentzville",
    day: "2024-01-05",
    status: "Closed",
    weather: true,
    announcedAt: "2024-01-05T05:00:00Z",
    tier: "core",
  };
  const result = run([
    ...cases,
    a,
    { ...a, district: "Outer", tier: "regional" },
  ]);
  const match = result.comparisons.find((r) => r.district === "Wentzville");
  assert.equal(match.days, 1);
  assert.equal(match.timedDays, 1);
  assert.equal(match.matchedDays, 0);
  assert.equal(match.probability, null);
  assert.equal(result.comparisons.length, 2);
  assert.equal(result.probability, run(cases).probability);
});
