import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { district } from "../districts.mjs";
import { review } from "../review.mjs";
import { predict } from "../model.mjs";
import { impact } from "./index.mjs";
import { sensitivity } from "./simulation.mjs";
import { trends } from "./trends.mjs";

const day = "2026-12-14",
  midnight = Date.parse(day + "T06:00:00Z"),
  hour = 3600000;
const iso = (h) => new Date(midnight + h * hour).toISOString();
const now = midnight + hour;
const points = (when) =>
  district.locations.map(([name, lat, lon, rural]) => ({
    name,
    lat,
    lon,
    rural,
    issuedAt: iso(when),
    gridAt: iso(when),
    retrievedAt: iso(when),
    source: "test://hourly",
    grid: "test://grid",
    alerts: [],
    snow: [{ validTime: iso(-8) + "/P1D", value: 60.96 }],
    hours: Array.from({ length: 24 }, (_, i) => ({
      startTime: iso(i - 8),
      temperature: i < 11 ? 36 : 31,
      temperatureUnit: "F",
      shortForecast: i < 11 ? "Rain" : "Light Snow",
    })),
  }));
function fixture() {
  const current = points(1);
  const forecast = { ...review(predict(current, now, day)), status: "Live" };
  const guidance = {
    day,
    checked: iso(1),
    rows: [0.4, 3].map((n, i) => ({
      name: "Member " + i,
      mean: n,
      sites: district.locations.map(([place]) => ({
        place,
        snow: n,
        low: i ? 29 : 34,
      })),
    })),
  };
  return {
    forecast,
    points: current,
    guidance,
    checkedAt: iso(1),
    roads: {
      segments: [
        {
          route: "D",
          name: "Route D",
          condition: "covered",
          observedAt: iso(-2),
          expiresAt: iso(0),
        },
        {
          route: "94",
          name: "MO 94",
          condition: "clear",
          observedAt: iso(0),
          expiresAt: iso(2),
        },
      ],
    },
  };
}
function db(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE weather_snapshots(id INTEGER PRIMARY KEY,district,time,points);CREATE TABLE numerical_guidance(id INTEGER PRIMARY KEY,district,day,checked,payload);CREATE TABLE history(id INTEGER PRIMARY KEY,district,day,kind,time,payload);",
  );
  return db;
}
test("elapsed checkpoints require as-of forecasts and never use the future", (t) => {
  const archive = db(t);
  const insert = archive.prepare(
    "INSERT INTO weather_snapshots(district,time,points) VALUES(?,?,?)",
  );
  insert.run(district.name, iso(-4.1), JSON.stringify(points(-4.1)));
  insert.run(district.name, iso(0.1), JSON.stringify(points(0.1)));
  const result = impact(archive, fixture(), now);
  assert.equal(result.checkpoints.length, 9);
  const [evening, midnightPoint, three] = result.checkpoints;
  assert.equal(evening.time, "20:00");
  assert.equal(evening.at, iso(-4));
  assert.equal(evening.archived, true);
  assert.equal(evening.snow, 0.4);
  assert.equal(midnightPoint.risk, "Unknown");
  assert.equal(three.archived, false);
  assert.equal(three.refreeze, true);
  assert.equal(three.snow, 0.3);
  assert.equal(result.checkpoints.at(-1).time, "15:00");
});
test("road age, elevation and possible refreeze are contextual only", () => {
  const state = fixture();
  const before = structuredClone(state);
  const { zones } = impact(null, state, now);
  const rural = zones.find((z) => z.name === "New Melle");
  assert.equal(rural.elevationFt, 767);
  assert.match(rural.road, /unknown/);
  assert.match(rural.pavement, /Possible refreeze/);
  assert.match(rural.treatment, /No verified/);
  assert.match(zones.find((z) => z.name === "Defiance").road, /clear/);
  assert.deepEqual(state, before);
});
test("sensitivity reproducible, complete, bounded and blocked by missing evidence", () => {
  const state = fixture();
  const s = sensitivity(state, now);
  assert.equal(s.runs, 10000);
  assert.ok(s.p10 < s.p90 && s.p10 <= s.p50 && s.p50 <= s.p90);
  assert.equal(
    Object.values(s.bands).reduce((a, b) => a + b),
    s.runs,
  );
  assert.deepEqual(s, sensitivity(state, now));
  assert.equal(
    sensitivity({ ...state, outcome: { outcome: "AMI" } }, now).runs,
    0,
  );
  assert.equal(sensitivity({ ...state, checkedAt: iso(-2) }, now).runs, 0);
  state.guidance.rows[1].sites.pop();
  assert.equal(sensitivity(state, now).runs, 0);
});
test("model means compare like target dates at 6/12/24 hours, excluding future rows", (t) => {
  const archive = db(t);
  const insert = archive.prepare(
    "INSERT INTO numerical_guidance(district,day,checked,payload) VALUES(?,?,?,?)",
  );
  for (const [h, amount] of [
    [-23, 0.4],
    [-11, 0.7],
    [-5.2, 0.9],
    [1, 1.4],
    [2, 9],
  ]) {
    insert.run(
      district.name,
      day,
      iso(h),
      JSON.stringify({
        day,
        checked: iso(h),
        rows: [{ name: "sample", mean: amount }],
      }),
    );
  }
  const [m] = trends(archive, day, now).models;
  assert.deepEqual(
    [m.snow, m.delta6h, m.delta12h, m.delta24h],
    [1.4, 0.5, 0.7, 1],
  );
  assert.equal(trends(archive, day, now - 6 * hour).models[0].delta24h, null);
});
test("post-announcement values and version changes cannot inflate forecast deltas", (t) => {
  const archive = db(t);
  const insert = archive.prepare(
    "INSERT INTO history(district,day,kind,time,payload) VALUES(?,?,?,?,?)",
  );
  for (const [h, version, probability] of [
    [-4, "1", 10],
    [-2, "2", 30],
    [-1, "2", 46],
    [0, "2", 99],
  ]) {
    insert.run(
      district.name,
      day,
      "prediction",
      iso(h),
      JSON.stringify({ targetDate: day, probability, version }),
    );
  }
  const t1 = trends(archive, day, now, { announcedAt: iso(0) });
  assert.equal(t1.revisions.length, 3);
  assert.equal(t1.revisions[1].delta, null);
  assert.equal(t1.delta, 16);
  assert.equal(trends(archive, day, now, {}).revisions.length, 0);
});
