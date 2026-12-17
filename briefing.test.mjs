import { test } from "node:test";
import assert from "node:assert/strict";
import { briefing, postEvent } from "./briefing.mjs";

const day = "2026-12-14";
const forecast = {
  day,
  kind: "prediction",
  time: "2026-12-14T01:00Z",
  status: "Live",
  probability: 60,
  areas: [
    { name: "Defiance", risk: 80, amounts: [0, 1, 2], low: 29, ice: true },
  ],
  review: { trials: { "Weaker storm": 30, "Untreated roads": 75 } },
};
const decision = {
  day,
  kind: "outcome",
  verified:true, announcementTimeVerified:true, announcementChannels:["website"],
  outcome: "AMI",
  weather: true,
  time: "2026-12-14T04:00Z",
  announcedAt: "2026-12-14T02:00Z",
};
const roads = {
  segments: [
    {
      name: "MO 94",
      condition: "partly covered",
      observedAt: "2026-12-14T01:00Z",
      expiresAt: "2026-12-14T03:00Z",
    },
  ],
};
test("TV distinguishes a road observation from a weather stress test", () => {
  const line = briefing({ forecast, roads }, Date.parse(decision.announcedAt));
  assert.match(line, /Defiance.*2″.*29°F.*ice possible/);
  assert.match(line, /MO 94 reported partly covered/);
  assert.match(line, /weaker storm gives 30%/);
  assert.match(
    briefing({ forecast, roads }, Date.parse(decision.time)),
    /No fresh road/,
  );
  assert.doesNotMatch(
    briefing({ forecast: { ...forecast, status: "Stale" } }),
    /Defiance/,
  );
  assert.match(briefing({ forecast, outcome: decision }), /AMI.*frozen/);
});
test("Event summary uses only predictions before first notice and latest outcome", () => {
  const correction = {
    ...decision,
    outcome: "Open",
    time: "2026-12-14T05:00Z",
    announcedAt: decision.time,
  };
  const late = { ...forecast, time: decision.announcedAt, probability: 99 };
  const report = postEvent([late, correction, decision, forecast]);
  assert.equal(report.length, 1);
  assert.match(report[0].summary, /Open.*Unscored/);
  assert.doesNotMatch(report[0].summary, /99%/);
  assert.match(postEvent([decision, forecast])[0].summary, /0\.160/);
});
test("Unknown disclosure times and non-weather closures are unscored", () => {
  for (const row of [
    { ...decision, announcedAt: null },
    { ...decision, verified: false },
    { ...decision, announcementTimeVerified: false },
    { ...decision, weather: false },
  ])
    assert.match(postEvent([forecast, row])[0].summary, /Unscored/);
  assert.deepEqual(postEvent([forecast]), []);
});
