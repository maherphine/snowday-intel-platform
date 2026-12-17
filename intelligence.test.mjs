import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { models, summarize } from "./guidance.mjs";
import { reviewer } from "./analyst.mjs";
import { calibration } from "./historical/calibration.mjs";
import { district } from "./districts.mjs";
const day = "2026-12-14",
  now = Date.parse(day + "T02:00Z");
function sample() {
  return district.locations.map(([, latitude, longitude]) => {
    const hourly = {
      time: Array.from({ length: 10 }, (_, i) => now / 1000 + (i + 4) * 3600),
    };
    const hourly_units = { time: "unixtime" };
    for (const key of Object.keys(models)) {
      hourly["snowfall_" + key] = [99, ...Array(9).fill(0.1)];
      hourly["temperature_2m_" + key] = [...Array(9).fill(30), 10];
      hourly_units["snowfall_" + key] = "inch";
      hourly_units["temperature_2m_" + key] = "°F";
    }
    return { latitude, longitude, hourly, hourly_units };
  });
}
test("snow uses preceding hours and temperature uses instantaneous local hours", () => {
  const points = sample();
  const g = summarize(points, day, now);
  assert.deepEqual(g.range, [0.9, 0.9]);
  assert.equal(g.rows[0].sites[0].low, 30);
  points[0].hourly.snowfall_gfs_hrrr[5] = null;
  points[2].hourly_units.snowfall_icon_global = "cm";
  assert.equal(
    summarize(points, day, now).rows.filter((r) => r.error).length,
    2,
  );
});
test("calibration excludes uncertain and post-announcement rows, fits only earlier winters", () => {
  const rows = [2023, 2024].flatMap((y) =>
    Array.from({ length: 24 }, (_, i) => ({
      day: y + "-12-" + String(i + 1).padStart(2, "0"),
      cutoff: y + "-12-01T00:00Z",
      announcementTimeVerified: true,
      earliest: y + "-12-02T01:00Z",
      v2: i % 2 ? 0.6 : 0.4,
      y: i % 2,
      horizon: "21:00",
      mode: "live-v2",
    })),
  );
  const report = calibration(rows)[1];
  assert.equal(report.tested, 24);
  assert.ok(report.adjusted < report.baseline);
  rows[0].reason = "uncertain";
  rows[1].earliest = rows[1].cutoff;
  assert.equal(calibration(rows)[1].eligible, 46);
  assert.equal(
    calibration(rows.map((r) => ({ ...r, earliest: null })))[1].tested,
    0,
  );
});
test("AI is opt-in, weather only, deduplicated and budget limited", async () => {
  const db = new DatabaseSync(":memory:");
  const s = {
    checkedAt: new Date(now).toISOString(),
    forecast: { status: "Live", review: {}, targetDate: day, areas: [] },
    guidance: summarize(sample(), day, now),
    monitor: { report: "private" },
  };
  let calls = 0;
  const request = async (url, options) => {
    calls++;
    assert.ok(!options.body.includes("private"));
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: "Snow bands could shift." }] },
        },
      ],
    });
  };
  assert.match(
    (await reviewer(db, { env: {}, request })(s, now)).status,
    /Disabled/,
  );
  const run = reviewer(db, {
    env: { GEMINI_API_KEY: "fixture", SNOW_AI_DAILY: "1" },
    request,
  });
  assert.equal((await run(s, now)).text, "Snow bands could shift.");
  await run(s, now + 100);
  const later = now + 7200000;
  s.guidance.checked = s.checkedAt = new Date(later).toISOString();
  s.guidance.rows[0].mean = 4;
  assert.match((await run(s, later)).status, /limit/);
  s.outcome = { outcome: "Closed" };
  assert.match((await run(s, later)).status, /Waiting/);
  assert.equal(calls, 1);
  db.close();
});

import {localReview} from "./analyst.mjs";
test("local review reports spread and withholds stale evidence without a provider",()=>{
 const s={checkedAt:new Date(now).toISOString(),forecast:{status:"Live",review:{},targetDate:day,areas:[]},guidance:summarize(sample(),day,now)}
 s.guidance.rows[0].mean=2
 assert.match(localReview(s,now).text,/1.10/)
 assert.equal(localReview(s,now+7200000).text,undefined)
})
