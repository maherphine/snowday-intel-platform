import { test } from "node:test";
import assert from "node:assert/strict";
import {
  announcementTiming,
  classifyOutcome,
  predictionTarget,
} from "./targets.mjs";

test("Prediction target separates no-in-person outcomes from partial-day disruptions", () => {
  assert.equal(predictionTarget.id, "weather-no-in-person-instruction-v1");
  assert.equal(classifyOutcome({ status: "AMI", weather: true }).value, 1);
  assert.equal(classifyOutcome({ status: "Closed", weather: true }).value, 1);
  assert.equal(classifyOutcome({ status: "Open", weather: false }).value, 0);
  assert.equal(classifyOutcome({ status: "Delayed", weather: false }).value, 0);
  assert.equal(classifyOutcome({ status: "Early release", weather: true }).value, 0);
  assert.equal(classifyOutcome({ status: "Closed", weather: null }).value, null);
  assert.equal(classifyOutcome({ status: "Non-weather", weather: false }).value, null);
});

test("Cross-channel timing rejects unverified earliest notices and later timestamps", () => {
  const entered = "2026-12-14T10:52:57Z";
  const verified = {
    announcedAt: entered,
    announcementTimeVerified: true,
    announcementChannels: ["email", "website", "facebook"],
  };
  assert.equal(announcementTiming(verified, null, entered).verified, true);
  const earlier = announcementTiming(
    verified,
    "2026-12-14T10:48:00Z",
    entered,
  );
  assert.equal(earlier.verified, false);
  assert.equal(earlier.earliestAt, "2026-12-14T10:48:00.000Z");
  assert.equal(
    announcementTiming(
      { ...verified, announcementTimeVerified: false },
      null,
      entered,
    ).verified,
    false,
  );
});
