import { schoolTarget } from "./calendar.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { target, predict, listing, snow } from "./model.mjs";
import { district } from "./districts.mjs";
import { review as redTeam } from "./review.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
const now = Date.parse("2026-12-14T01:00Z");
const midnight = now + 5 * 3600000;
const iso = (n) => new Date(n).toISOString();
const points = district.locations.map(([name, , , rural]) => ({
  name,
  rural,
  issuedAt: iso(now),
  gridAt: iso(now),
  retrievedAt: iso(now),
  alerts: [],
  hours: Array.from({ length: 9 }, (_, i) => ({
    temperature: 31,
    temperatureUnit: "F",
    shortForecast: "Snow",
    startTime: iso(midnight + i * 3600000),
  })),
  snow: [{ validTime: iso(midnight) + "/PT24H", value: 152.4 }],
}));
test("central time and weekend rollover", () => {
  assert.equal(target(now), "2026-12-14");
  assert.equal(target(Date.parse("2026-12-11T16:00Z")), "2026-12-14");
  assert.equal(target(midnight + 4 * 3600000), "2026-12-14");
});
test("grid overlap and missing coverage", () => {
  assert.equal(snow(points[0].snow, midnight, midnight + 4 * 3600000), 1);
  assert.equal(snow([], midnight, midnight + 3600000), null);
});
test("required counterfactual, rural exposure and stale protection", () => {
  const f = predict(points, now);
  assert.ok(Number.isFinite(f.schoolDayTrial));
  assert.ok(f.schoolDayTrial >= 0 && f.schoolDayTrial <= 100);
  assert.equal(
    predict(
      points.map((p) => ({ ...p, alerts: null })),
      now,
    ).probability,
    f.probability,
  );
  assert.ok(f.challenge < f.probability);
  assert.ok(f.areas[1].risk > f.areas[0].risk);
  assert.equal(
    f.scenarios.reduce((v, r) => v + r.weight, 0),
    100,
  );
  for (const change of [
    { hours: [] },
    { snow: [] },
    { gridAt: null },
    { retrievedAt: iso(now - 2000000) },
  ]) {
    assert.ok(
      predict([{ ...points[0], ...change }, ...points.slice(1)], now).reason,
    );
  }
});
test("prior-evening snowfall raises the shadow challenger and red-team sensitivity, not the published score", () => {
  const eveningPoints = points.map((point) => ({
    ...point,
    source: "https://api.weather.gov/grid/forecast",
    grid: "https://api.weather.gov/grid/data",
    snow: [
      { validTime: iso(midnight - 6 * 3600000) + "/PT6H", value: 152.4 },
      { validTime: iso(midnight) + "/PT24H", value: 0 },
    ],
  }));
  const forecast = predict(eveningPoints, now);
  const sameMorningOnly = points.map((point) => ({
    ...point,
    source: "https://api.weather.gov/grid/forecast",
    grid: "https://api.weather.gov/grid/data",
    snow: [{ validTime: iso(midnight) + "/PT24H", value: 0 }],
  }));
  assert.equal(forecast.probability, predict(sameMorningOnly, now).probability);
  assert.equal(forecast.areas[1].eveningSnow, 6);
  assert.equal(forecast.areas[1].stormTotal, 6);
  assert.ok(forecast.stormTotalTrial >= forecast.probability + 15);
  const checked = redTeam(forecast);
  assert.equal(checked.review.sensitive, true);
  assert.ok(checked.review.trials["Prior evening + overnight storm total"] > forecast.probability);
});
test("match district, exclude single schools and block unknown markup", () => {
  const row = (name) =>
    '<li class="closings__item"><span class="closings__title">' +
    name +
    '</span><span class="closings__body">Closed</span></li>';
  assert.equal(listing(row("Francis Howell School District")), "Closed");
  assert.equal(listing(row("Francis Howell Central")), null);
  assert.throws(() => listing("Denied"));
});
test("operator outcome history is unverified and does not hand off the forecast", { timeout: 8000 }, async (t) => {
  const proc = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: "0", NO_FETCH: "1", SNOW_TEST: "1" },
  });
  t.after(() => proc.kill());
  const url = String((await once(proc.stdout, "data"))[0])
    .trim()
    .split(" ")
    .at(-1);
  const post = (source) =>
    fetch(url + "/api/outcome", {
      method: "POST",
      body: JSON.stringify({
        source,
        targetDate: schoolTarget(Date.now()),
        outcome: "AMI",
      }),
    });
  assert.equal((await post("")).status, 400);
  assert.ok((await post("fixture")).ok);
  assert.equal((await (await fetch(url + "/api/history")).json()).length, 1);
  const s = await (await fetch(url + "/api/weather")).json();
  assert.ok(s.forecast.reason);
  assert.equal(s.todayDecision.outcome, "AMI");
  assert.equal(s.todayDecision.verified, false);
  assert.equal(s.todayDecision.source, "Recorded by operator");
  assert.equal(s.forecast.targetDate, schoolTarget(Date.now()));
});

test("ice during dismissal and the prior evening enters the correct trial and triggers a warning", () => {
  const clear = points.map((p) => ({
    ...p, source: "hourly", grid: "grid",
    hours: Array.from({length: 22}, (_, i) => ({
      ...p.hours[0], shortForecast: "Clear", startTime: iso(midnight + (i-6)*3600000),
    })),
    snow: [{validTime: iso(midnight - 6 * 3600000) + "/PT22H", value: 0}],
  }));
  const base = redTeam(predict(clear, now));
  assert.equal(base.probability, 2);
  assert.equal(base.review.windowWarning, null);
  for (const [index, trial, unchanged] of [[0,"stormTotalTrial","schoolDayTrial"],[20,"schoolDayTrial","stormTotalTrial"]]) {
    const input = structuredClone(clear);
    for (const p of input) p.hours[index].shortForecast = "Freezing Drizzle";
    const f = redTeam(predict(input, now));
    assert.equal(f.probability, base.probability);
    assert.equal(f[unchanged], base[unchanged]);
    assert.ok(f[trial] > 30);
    assert.ok(f.review.windowWarning.includes(f[trial] + "%"));
    assert.equal(f.review.sensitive, true);
  }
  const bad = structuredClone(base);
  bad.areas[0].amounts[2] = null;
  assert.match(redTeam(bad).reason, /Invalid weather/);
});

test("duplicate and invalid hourly temperatures fail closed and issue times are sorted", () => {
  const first = points[0];
  for (const extra of [[...first.hours, first.hours[0]], [{...first.hours[0],temperature:null},...first.hours.slice(1)]]) {
    const f = predict([{...first,hours:extra}, ...points.slice(1)], now);
    assert.match(f.reason, /incomplete morning/);
  }
  const earlier = iso(now - 3600000);
  const f = predict(points.map((p,i) => i === 1 ? {...p,issuedAt: earlier} : p), now);
  assert.deepEqual(f.featureAudit.issueTimeRange, [earlier, iso(now)]);
});
