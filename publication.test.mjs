import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initialize, iso } from "./publication.mjs";
import { district } from "./districts.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { schoolTarget } from "./calendar.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const now = Date.parse("2026-12-14T01:00Z"),
  day = "2026-12-14";
function evidence(amount = 50) {
  return {
    errors: [],
    checkedAt: iso(now),
    points: district.locations.map(([name, , , rural]) => ({
      name,
      rural,
      source: "https://api.weather.gov/forecast",
      grid: "https://api.weather.gov/grid",
      issuedAt: iso(now),
      gridAt: iso(now),
      retrievedAt: iso(now),
      alerts: [],
      hours: Array.from({ length: 9 }, (_, i) => ({
        temperature: 31,
        temperatureUnit: "F",
        shortForecast: "Snow",
        startTime: iso(now + (i + 5) * 3600000),
      })),
      snow: [{ validTime: iso(now + 5 * 3600000) + "/PT12H", value: amount }],
    })),
  };
}
test("same target survives a failed point refresh and restart, then changes once", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "snowday-test-"));
  const file = join(dir, "ledger.sqlite");
  let db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const store = initialize(db);
  const init = store.publish(evidence(), day, now, "weather").forecast;
  assert.ok(init.review.trials["Two hours earlier"]);
  const fail = { ...evidence(), errors: [{ source: "New Melle" }] };
  const stale = store.publish(fail, day, now + 1000, "weather").forecast;
  assert.equal(stale.status, "Partial");
  assert.match(stale.reason, /last-good NWS data retained/);
  assert.equal(stale.probability, init.probability);
  assert.equal(stale.runAt, init.runAt);
  db.close();
  db = new DatabaseSync(file);
  const reboot = initialize(db);
  const offline = reboot.publish(
    { points: [], errors: [] },
    day,
    now + 5000,
  ).forecast;
  assert.equal(offline.probability, init.probability);
  assert.equal(offline.status, "Stale");
  const recovered = reboot.publish(
    evidence(95),
    day,
    now + 10000,
    "weather",
  ).forecast;
  assert.ok(recovered.delta > 0);
  assert.equal(recovered.delta, recovered.probability - init.probability);
  assert.ok(recovered.changes.length);
  assert.equal(
    reboot.publish(evidence(95), day, now + 11000, "weather").forecast.trend
      .length,
    2,
  );
  assert.equal(
    reboot.publish(fail, "2026-12-15", now + 86400000).forecast.probability,
    undefined,
  );
  assert.equal(
    reboot.publish(evidence(), day, now + 2000000).forecast.status,
    "Stale",
  );
});
test("a legacy unchanged prediction gets the current input audit without a new prediction", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const store = initialize(db);
  const first = store.publish(evidence(), day, now, "weather").forecast;
  const row = db
    .prepare("SELECT id,payload FROM history WHERE district=? AND day=? AND kind='prediction'")
    .get(district.name, day);
  const legacy = JSON.parse(row.payload);
  delete legacy.featureAudit;
  db.prepare("UPDATE history SET payload=? WHERE id=?").run(
    JSON.stringify(legacy),
    row.id,
  );
  const refreshed = evidence();
  for (const point of refreshed.points) {
    point.issuedAt = iso(now + 60000);
    point.gridAt = iso(now + 60000);
    point.retrievedAt = iso(now + 60000);
  }
  const current = store.publish(refreshed, day, now + 60000, "weather").forecast;
  assert.equal(current.id, first.id);
  assert.equal(current.runAt, first.runAt);
  assert.equal(current.probability, first.probability);
  assert.equal(current.featureAudit.checkedAt, iso(now + 60000));
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM history WHERE district=? AND day=? AND kind='prediction'").get(district.name, day).n,
    1,
  );
});
test("unchanged NWS issue data is stored once while a new station observation is retained", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const store = initialize(db);
  const first = evidence();
  store.publish(first, day, now, "weather");
  const nextPoll = structuredClone(first);
  for (const point of nextPoll.points) point.retrievedAt = iso(now + 300000);
  store.publish(nextPoll, day, now + 300000, "weather");
  assert.equal(db.prepare("SELECT count(*) n FROM weather_snapshots").get().n, 1);
  const observation = structuredClone(nextPoll);
  for (const point of observation.points)
    point.observation = {
      station: "KSTL",
      observedAt: iso(now + 300000),
      temperatureF: 29,
    };
  store.publish(observation, day, now + 300000, "observations");
  assert.equal(db.prepare("SELECT count(*) n FROM weather_snapshots").get().n, 2);
});
test("freeze at original announcement, not data entry time", () => {
  const db = new DatabaseSync(":memory:"),
    store = initialize(db);
  const before = store.publish(evidence(), day, now, "weather").forecast;
  store.publish(evidence(80), day, now + 2000, "weather");
  db.prepare(
    "INSERT INTO history(district,day,kind,time,payload) VALUES(?,?,'outcome',?,?)",
  ).run(
    district.name,
    day,
    iso(now + 5000),
    JSON.stringify({ outcome: "Closed", announcedAt: iso(now + 1000), verified: true }),
  );
  const f = store.publish(evidence(0), day, now + 6000, "weather").forecast;
  assert.equal(f.status, "Frozen");
  assert.equal(f.id, before.id);
  assert.equal(f.trend.length, 1);
  db.close();
});
test("invalid provenance blocks changes, expired roads cannot change scenario", () => {
  const db = new DatabaseSync(":memory:"),
    store = initialize(db);
  const s = evidence();
  const run = (condition, age = 50) =>
    store.publish(
      {
        ...s,
        roads: { segments: [{ condition, observedAt: iso(now - age) }] },
      },
      day,
      now,
      "roads",
    ).forecast;
  const clear = run("clear"),
    hazard = run("covered");
  assert.ok(hazard.shadow.probability > clear.shadow.probability);
  assert.equal(clear.probability, hazard.probability);
  assert.equal(run("covered", 7200001).shadow, null);
  delete s.points[0].grid;
  assert.match(run("covered").reason, /provenance/);
  db.close();
});
test(
  "two clients receive the same push after decision entry",
  { timeout: 8000 },
  async (t) => {
    const proc = spawn(process.execPath, ["server.mjs"], {
      env: { ...process.env, PORT: "0", NO_FETCH: "1", SNOW_TEST: "1" },
    });
    t.after(() => proc.kill());
    const url = String((await once(proc.stdout, "data"))[0])
      .trim()
      .split(" ")
      .at(-1);
    const streams = await Promise.all(
      [1, 2].map(async () => {
        const stream = (await fetch(url + "/api/events")).body.getReader();
        await stream.read();
        return stream;
      }),
    );
    const result = await fetch(url + "/api/outcome", {
      method: "POST",
      body: JSON.stringify({
        targetDate: schoolTarget(),
        outcome: "Delayed",
        source: "https://www.fhsdschools.org/",
        announcedAt: new Date(Date.now() - 1000).toISOString(),
        announcementTimeVerified: true,
        announcementChannels: ["website"],
      }),
    });
    assert.ok(result.ok);
    assert.equal((await result.json()).verified, true);
    const revisions = await Promise.all(
      streams.map(async (r) => {
        const event = await r.read();
        await r.cancel();
        return new TextDecoder().decode(event.value);
      }),
    );
    assert.match(revisions[0], /data: 2/);
    assert.equal(revisions[0], revisions[1]);
    const dashboard = await (await fetch(url + "/api/dashboard")).json();
    assert.equal(dashboard.todayDecision.outcome, "Delayed");
    assert.equal(dashboard.todayDecision.verified, true);
    assert.equal(dashboard.forecast.targetDate, schoolTarget(Date.now(), true));
  },
);
test("unverified operator outcomes remain labelled and cannot hand off the prediction", { timeout: 8000 }, async (t) => {
  const proc = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: "0", NO_FETCH: "1", SNOW_TEST: "1" },
  });
  t.after(() => proc.kill());
  const url = String((await once(proc.stdout, "data"))[0])
    .trim()
    .split(" ")
    .at(-1);
  const targetDate = schoolTarget();
  const entry = {
    targetDate,
    outcome: "Closed",
    source: "Local news report",
  };
  const first = await fetch(url + "/api/outcome", {
    method: "POST",
    body: JSON.stringify(entry),
  });
  assert.equal((await first.json()).verified, false);
  const duplicate = await fetch(url + "/api/outcome", {
    method: "POST",
    body: JSON.stringify(entry),
  });
  assert.equal((await duplicate.json()).duplicate, true);
  const dashboard = await (await fetch(url + "/api/dashboard")).json();
  assert.equal(dashboard.forecast.targetDate, targetDate);
  assert.equal(dashboard.todayDecision.verified, false);
  assert.equal(dashboard.todayDecision.source, "Recorded by operator");
  const outcomes = (await (await fetch(url + "/api/history")).json()).filter(
    (row) => row.kind === "outcome",
  );
  assert.equal(outcomes.length, 1);
});
test("12 simulated hours with five-minute snapshots and a 30-minute disconnection", () => {
  const db = new DatabaseSync(":memory:");
  const store = initialize(db);
  const start = now - 3600000;
  for (let minute = 0; minute <= 720; minute += 5) {
    const t = start + minute * 60000;
    const data = evidence(minute < 300 ? 50 : 72);
    for (const p of data.points) {
      p.issuedAt = p.gridAt = p.retrievedAt = iso(t);
      p.hours = p.hours.filter((h) => Date.parse(h.startTime) + 3600000 > t);
    }
    if (minute >= 300 && minute < 330)
      data.errors = [{ source: "Defiance", error: "simulated outage" }];
    const f = store.publish(data, day, t, "weather").forecast;
    assert.equal(f.status, minute >= 300 && minute < 330 ? "Partial" : "Live");
    assert.ok(Number.isFinite(f.probability));
  }
  assert.equal(store.recent(day).length, 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM checks").get().n, 145);
  db.close();
});

test("a dismissal-only ice warning reaches the display even with unchanged morning snow", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const store = initialize(db);
  const inputs = evidence(0);
  for (const p of inputs.points) {
    p.snow[0].validTime = iso(now + 5 * 3600000) + "/PT16H";
    p.hours = Array.from({ length:16 }, (_, i) => ({
      ...p.hours[0], startTime:iso(now + (5+i)*3600000), shortForecast:"Clear",
    }));
  }
  const first = store.publish(inputs,day,now,"weather").forecast;
  for (const p of inputs.points) p.hours[14].shortForecast = "Freezing Rain";
  const next = store.publish(inputs,day,now+1000,"weather").forecast;
  assert.notEqual(first.id, next.id);
  assert.equal(next.probability, first.probability);
  assert.ok(next.schoolDayTrial > first.schoolDayTrial);
  assert.match(next.review.windowWarning, /4 PM/);
});
