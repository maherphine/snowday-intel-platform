import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { local } from "./archive.mjs";
import { analogues, metrics, scorePublished, modelSkill } from "./skills.mjs";
import { climate, parseDaily, saveDaily } from "./climate.mjs";
import { district } from "../districts.mjs";
const day = "2025-02-03",
  t = local(day),
  hour = 3600000,
  iso = (v) => new Date(v).toISOString();
const areas = [
  { name: "New Melle", rural: true, low: 29, ice: false, amounts: [0, 0, 2] },
];
test("GHCN import respects unit scaling, trace, bad quality and calendar boundaries", () => {
  const id = "USC00238805",
    row = (field, cells) =>
      id +
      "202502" +
      field +
      cells.join("") +
      "-9999   ".repeat(31 - cells.length);
  const raw = [
    row("SNOW", ["   25   ", "    0T  ", "  200 X ", "  500   "]),
    row("TMIN", ["  -50   "]),
  ].join("\n");
  const parsed = parseDaily(id, raw, "2025-02-04");
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].SNOW, 0.98);
  assert.equal(parsed[0].TMIN, 23);
  assert.equal(parsed[1].SNOWTrace, true);
  const db = new DatabaseSync(":memory:");
  for (let i = 0; i < 2; i++) saveDaily(db, id, raw, "2025-02-04");
  assert.equal(climate(db).days, 2);
  const review = climate(db).reviewDays;
  assert.equal(review.length, 1);
  assert.equal(review[0].snow, 0.98);
  assert.equal(review[0].depth, null);
  db.close();
});
test("nearest forecasts use only earlier dates, one nearby storm and no outcome labels in ranks", () => {
  const row = (day, snow, status) => ({
    day,
    cutoff: iso(local(day)),
    horizon: "00:00",
    verified: true, weather: true, confirmedAt: iso(local(day,12)),
    earliest: iso(local(day,4)),
    mode: "ndfd-proxy",
    snow,
    low: 29,
    ruralSnow: snow,
    ice: 0,
    status,
  });
  const sample = [
    row("2025-01-01", 4, "Closed"),
    row("2025-01-02", 2, "Open"),
    row("2025-01-09", 3, "AMI"),
    row(day, 2, "Closed"),
    row("2025-02-08", 2, "Closed"),
  ];
  const f = { targetDate: day, areas, status: "Live" };
  const got = analogues(sample, f, t);
  assert.deepEqual(
    got.map((r) => r.day),
    ["2025-01-02", "2025-01-09"],
  );
  assert.deepEqual(
    got.map((r) => r.score),
    analogues(
      sample.map((r) => ({ ...r, status: "Closed" })),
      f,
      t,
    ).map((r) => r.score),
  );
  assert.equal(analogues(sample, { ...f, status: "Stale" }, t).length, 0);
});
test("scores use latest reaffirmed publication before forecast cutoff, honor earlier disclosure", () => {
  const r = {
    kind: "prediction",
    day,
    targetDate: day,
    time: iso(t - 6 * hour),
    probability: 60,
    areas,
    lastChecked: [t - 5 * hour],
  };
  const d = {
    kind: "outcome",
    day,
    time: iso(t + 12 * hour),
    announcedAt: iso(t + 2 * hour),
    verified: true,
    announcementTimeVerified: true,
    announcementChannels: ["email", "website"],
    outcome: "AMI",
    weather: true,
  };
  const samples = [
    r,
    d,
    { ...r, time: iso(t + hour), probability: 75, lastChecked: [] },
    { ...r, time: iso(t + 4 * hour), probability: 99, lastChecked: [] },
  ];
  const report = scorePublished(samples);
  assert.deepEqual(
    report.checkpoints.map((r) => r.n),
    [0, 1, 1, 0],
  );
  assert.equal(report.checkpoints[1].brier, 0.16);
  assert.equal(report.checkpoints[2].brier, 0.0625);
  assert.equal(
    scorePublished([r, { ...d, announcedAt: null }]).checkpoints[1].n,
    0,
  );
  for (const patch of [{verified: false}, {announcementTimeVerified: false}, {announcementChannels: []}])
    assert.equal(scorePublished([r, {...d, ...patch}]).checkpoints[1].n, 0);
  assert.equal(metrics([]).brier, null);
  assert.equal(
    metrics([
      { p: 0.8, y: 0 },
      { p: 0.2, y: 1 },
    ]).missed,
    1,
  );
});
test("temperature skill compares identical windows only with complete observed hours", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE numerical_guidance(district,day,checked,payload);CREATE TABLE weather_snapshots(district,time,points)",
  );
  db.prepare("INSERT INTO numerical_guidance VALUES(?,?,?,?)").run(
    district.name,
    day,
    iso(t - 3 * hour),
    JSON.stringify({
      rows: [{ name: "A", sites: [{ place: "New Melle", low: 28 }] }],
    }),
  );
  for (let i = 0; i <= 8; i++) {
    const at = iso(t + i * hour);
    db.prepare("INSERT INTO weather_snapshots VALUES(?,?,?)").run(
      district.name,
      at,
      JSON.stringify([
        {
          name: "New Melle",
          observation: { temperatureF: 30 + i, station: "A", observedAt: at },
        },
      ]),
    );
    if (i === 7) assert.deepEqual(modelSkill(db, t + 12 * hour), []);
  }
  assert.equal(modelSkill(db, t + 12 * hour)[0].bias, -2);
  db.close();
});
