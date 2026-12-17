import { test } from "node:test";
import assert from "node:assert/strict";
import { district } from "../districts.mjs";
import {
  openArchive,
  local,
  ingest,
  replayRows,
  schoolYear,
} from "./archive.mjs";
import { replay } from "./replay.mjs";
import { evaluate } from "./benchmark.mjs";
import { buildFeatureRecord } from "./features.mjs";

const iso = (v) => new Date(v).toISOString();
const day = "2025-01-06",
  mid = local(day),
  hour = 3600000;
const calendar = { day, kind: "calendar", scheduled: true, source: "test" };
const outcome = {
  day,
  kind: "outcome",
  status: "AMI",
  source: "test",
  reviewer: "fixture",
  weather: true,
  confirmedAt: iso(mid + 4 * hour),
  announcedAt: iso(mid + hour),
  announcementTimeVerified: true,
  announcementChannels: ["email", "website"],
};
function fixture() {
  const rows = [];
  for (const field of ["temp", "snow", "iceaccum"]) {
    for (let n = 0; n < 9; n += field === "temp" ? 1 : 6) {
      rows.push({
        kind: "forecast",
        field,
        unit: { snow: "m", iceaccum: "kg/m2", temp: "K" }[field],
        values: Array(4).fill(field === "temp" ? 271 : 0),
        source: "test",
        issued: iso(mid - 4 * hour),
        availableAt: iso(mid - 3 * hour),
        start: iso(mid + n * hour),
        end: iso(mid + (n + (field === "temp" ? 0 : 6)) * hour),
        locations: district.locations.map((l) => l[0]),
      });
    }
  }
  return rows;
}
test("Calendar, winter evening and DST", () => {
  assert.equal(schoolYear().filter((d) => d.scheduled).length, 169);
  assert.equal(iso(local(day, -3)), "2025-01-06T03:00:00.000Z");
  assert.equal(iso(local("2025-03-10", -3)), "2025-03-10T02:00:00.000Z");
});
test("No future grid, observed totals, expired roads, late decisions or reissued labels leak", (t) => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  const forecast = fixture();
  const rows = [
    calendar,
    outcome,
    ...forecast,
    {
      ...forecast[0],
      values: Array(4).fill(300),
      availableAt: iso(mid - 2 * hour),
    },
    { kind: "observation", at: iso(mid + 2 * hour), source: "test", c: 35 },
    {
      kind: "road",
      day,
      source: "test",
      at: iso(mid - 5 * hour),
      availableAt: iso(mid - 4 * hour),
      expires: iso(mid - 3 * hour),
      value: 1,
    },
  ];
  assert.equal(ingest(db, rows, "fixture").accepted, rows.length);
  assert.equal(ingest(db, rows, "fixture").duplicates, rows.length);
  assert.equal(
    ingest(db, [{ ...forecast[0], unit: "C" }], "fixture").rejected,
    1,
  );
  const counts = replay(db);
  assert.equal(counts.eligible, 2);
  assert.equal(counts["missing forecast"], 3);
  assert.equal(counts["already announced"], 2);
  const row = replayRows(db).find((r) => r.horizon === "21:00");
  assert.equal(row.low, 28);
  assert.equal(row.road, null);
  assert.equal(row.v2, 0.02);
  assert.ok(!row.inputs.includes(3 + forecast.length));
  ingest(db, [{ ...outcome, announcedAt: iso(mid + 8 * hour) }], "revision");
  assert.equal(replay(db)["already announced"], 2);
  ingest(db, [{ ...outcome, announcedAt: null }], "unknown");
  assert.equal(replay(db).eligible, 2);
  assert.equal(
    replayRows(db).find((r) => r.horizon === "21:00").announcementTimeVerified,
    true,
  );
});
test("Batch failure rolls back an earlier record", (t) => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  function* bad() {
    yield calendar;
    throw Error("incomplete import");
  }
  assert.throws(() => ingest(db, bad(), "test"), /incomplete import/);
  assert.equal(db.prepare("SELECT count(*) n FROM evidence").get().n, 0);
});
test("Offline comparison separates winters, blocks missing labels and never promotes", () => {
  const sample = [2023, 2024, 2025].flatMap((year) =>
    Array.from({ length: 24 }, (_, i) => ({
      id: year * 100 + i,
      day: year + "-12-" + String(i + 1).padStart(2, "0"),
      mode: "ndfd-proxy",
      horizon: "21:00",
      snow: i % 2,
      ice: 0,
      ruralSnow: i % 2,
      low: 24,
      y: i % 2,
      v2: 0.5,
      announcementTimeVerified: true,
      earliest: iso(mid),
      cutoff: iso(mid - hour),
    })),
  );
  const base = evaluate(sample);
  assert.equal(base.folds.length, 2);
  assert.ok(base.folds[1].scores.candidate.brier < 0.25);
  assert.ok(base.folds[1].scores.persistence);
  assert.ok(base.folds[1].scores.twoInchesOrIce);
  assert.ok(["base", "persistence", "twoInchesOrIce", "v2"].includes(base.folds[1].baseline));
  assert.equal(base.ready, true);
  assert.equal(base.promotionGate.automaticPromotion, false);
  assert.equal(base.folds[1].predictions[0].leadHours, 1);
  const altered = sample.map((r) =>
    r.day.startsWith("2025") ? { ...r, y: 1 - r.y } : r,
  );
  assert.equal(evaluate(altered).folds[1].modelHash, base.folds[1].modelHash);
  assert.equal(
    evaluate(sample.map((r) => ({ ...r, reason: "unknown decision time" })))
      .eligible,
    0,
  );
});

test("Feature joins honor system availability, freshness and source provenance", (t) => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  const cutoff = local(day, -3);
  const sites = district.locations.map(([place]) => ({
    place,
    snow: 2,
    low: 24,
  }));
  const rows = [
    {
      kind: "guidance",
      day,
      source: "forecast comparison",
      availableAt: iso(cutoff - 10 * 60000),
      rows: [
        { name: "GFS", sites },
        { name: "ECMWF", sites: sites.map((site) => ({ ...site, snow: 4 })) },
      ],
    },
    {
      kind: "guidance",
      day,
      source: "future comparison",
      availableAt: iso(cutoff + 60000),
      rows: [{ name: "Future", sites }],
    },
    {
      kind: "observation",
      day,
      source: "NWS station",
      place: "St. Charles",
      station: "KSTL",
      at: iso(cutoff - 20 * 60000),
      availableAt: iso(cutoff - 10 * 60000),
      temperatureF: 23,
      quality: "good",
    },
    {
      kind: "observation",
      day,
      source: "late station",
      place: "St. Charles",
      station: "KSTL",
      at: iso(cutoff - 5 * 60000),
      availableAt: iso(cutoff + 60000),
      temperatureF: -10,
      quality: "good",
    },
    {
      kind: "road",
      day,
      source: "MoDOT named corridor",
      at: iso(cutoff - 5 * 60000),
      availableAt: iso(cutoff - 2 * 60000),
      expires: iso(cutoff + hour),
      value: 0.75,
      segments: [
        {
          name: "Highway 94",
          condition: "covered",
          observedAt: iso(cutoff - 5 * 60000),
          expiresAt: iso(cutoff + hour),
          value: 0.75,
        },
      ],
    },
    ...["Neighbor A", "Neighbor B", "Neighbor C"].map((sourceDistrict, i) => ({
      kind: "neighbor",
      day,
      source: "reviewed district post",
      sourceDistrict,
      authority: "official",
      verified: true,
      status: i === 1 ? "Open" : "AMI",
      value: i === 1 ? 0 : 1,
      at: iso(cutoff - 15 * 60000),
      availableAt: iso(cutoff - 5 * 60000),
      expires: iso(cutoff + 2 * hour),
    })),
    {
      kind: "notice",
      day,
      provider: "district",
      externalId: "post-1",
      source: "District website",
      status: "AMI",
      correction: false,
      publishedAt: iso(cutoff - 30000),
      firstSeen: iso(cutoff + 60000),
      availableAt: iso(cutoff + 60000),
    },
  ];
  assert.equal(ingest(db, rows, "as-of fixture").rejected, 0);
  const record = buildFeatureRecord({
    db,
    day,
    cutoff,
    weather: { mode: "ndfd-proxy", snow: 1, ruralSnow: 2, inputs: [999] },
    outcome,
    outcomeId: 100,
    calendarId: 101,
    earliestRecordedAnnouncement: iso(cutoff + 2 * hour),
  });
  assert.equal(record.fields.modelSnow, 3);
  assert.equal(record.fields.modelSnowSpread, 2);
  assert.equal(record.fields.observedLow, 23);
  assert.equal(record.fields.observationCount, 1);
  assert.equal(record.fields.road, 0.75);
  assert.equal(record.fields.neighbor, 2 / 3);
  assert.equal(record.featureRecord.context.guidance.modelCount, 2);
  assert.equal(record.featureRecord.context.notices.length, 0);
  assert.equal(record.featureRecord.label.announcement.earlierPublicNotice, iso(cutoff - 30000));
  assert.equal(record.featureRecord.label.announcement.verified, false);
  assert.ok(!record.featureRecord.provenance.observations.includes(5));
});

test("A later calendar override removes an obsolete replay", (t) => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  ingest(db, [calendar, outcome, ...fixture()], "fixture");
  replay(db);
  assert.equal(replayRows(db).length, 7);
  ingest(db, [{ ...calendar, scheduled: false }], "corrected");
  assert.equal(replayRows(db).length, 0);
});

test("Read-only live importer accepts actual snapshot shape and deduplicates rows", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { syncLive } = await import("./archive.mjs");
  const folder = mkdtempSync(join(tmpdir(), "snow-replay-"));
  const file = join(folder, "test.sqlite");
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const live = new DatabaseSync(file);
  live.exec(
    "CREATE TABLE weather_snapshots(id INTEGER PRIMARY KEY,district,time,points); CREATE TABLE history(id INTEGER PRIMARY KEY,district,day,time,kind,payload); CREATE TABLE road_snapshots(id INTEGER PRIMARY KEY,district,time,payload);",
  );
  const checked = local("2026-12-14", -3);
  live
    .prepare("INSERT INTO weather_snapshots VALUES (1,?,?,?)")
    .run(district.name, iso(checked), "[]");
  live
    .prepare("INSERT INTO road_snapshots VALUES (1,?,?,?)")
    .run(
      district.name,
      iso(checked),
      JSON.stringify({
        segments: [
          {
            condition: "covered",
            observedAt: iso(checked - hour),
            expiresAt: iso(checked + hour),
          },
        ],
      }),
    );
  live.close();
  const db = openArchive(":memory:");
  t.after(() => db.close());
  assert.equal(syncLive(db, file).accepted, 3);
  assert.equal(syncLive(db, file).duplicates, 3);
});

test("the storm window uses earlier snow once and requires complete coverage", t => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  const base = fixture();
  ingest(db, [calendar, outcome, ...base], "baseline");
  const atNine = () => {
    replay(db);
    return replayRows(db).find(r => r.horizon === "21:00");
  };
  const initial = atNine();
  assert.equal(initial.stormSnow, null);
  assert.equal(initial.ruralSchoolDaySnow, null);
  const evening = {...base.find(r => r.field === "snow"),
    start: iso(mid - 6*hour), end: iso(mid), values: Array(4).fill(0.0508)};
  ingest(db, [evening], "storm");
  const full = atNine();
  assert.equal(full.snow, 0);
  assert.equal(full.stormSnow, 2);
  assert.equal(full.ruralStormSnow, 2);
  assert.equal(full.v2, initial.v2);
  assert.equal(evaluate([full],"21:00","ndfd-proxy","storm-window").eligible, 1);
});

test("benchmark holds out whole storms and refuses unaudited timestamps", () => {
  const rows = [2023,2024].flatMap(year => Array.from({length:24},(_,i)=>({
    id: year*100+i, day: year+"-12-"+String(i+1).padStart(2,"0"),
    eventId: i === 0 ? "shared" : year === 2024 && i < 4 ? "multi" : null,
    mode:"ndfd-proxy",horizon:"21:00",snow:1,ruralSnow:1,low:30,ice:0,
    y: i%2, v2:0.4, announcementTimeVerified:true,
    earliest:iso(mid),cutoff:iso(mid-hour),
  })));
  const fold = evaluate(rows).folds[0];
  assert.equal(fold.train, 23);
  assert.equal(fold.scores.candidate.events, 22);
  assert.equal(fold.delta95.blocks, 22);
  for (const patch of [{announcementTimeVerified:false},{earliest:iso(mid-hour)},{earliest:null},{v2:1.3}])
    assert.equal(evaluate(rows.map(r=>({...r,...patch}))).eligible, 0);
});

test("road risk expires by observed time and co-located stations count once", t => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  const cutoff = local(day, -3);
  const older = iso(cutoff - 3*hour), recent = iso(cutoff - hour/2);
  const road = {day,kind:"road",source:"test",value:1,at:recent,availableAt:recent,
    expires:iso(cutoff+hour),segments:[{value:1,observedAt:older,expiresAt:iso(cutoff+hour)}]};
  const reading = {day,kind:"observation",source:"test",at:recent,availableAt:recent,
    station:"KSUS",temperatureF:26,place:"Defiance"};
  const checks = [road,reading,{...reading,place:"New Melle"},
    {...reading,availableAt:iso(cutoff-1000),at:iso(cutoff-hour),temperatureF:16}];
  assert.equal(ingest(db,checks,"fixture").rejected,0);
  const {fields}=buildFeatureRecord({db,day,cutoff,weather:null});
  assert.equal(fields.road,null);
  assert.equal(fields.observationCount,1);
  assert.equal(fields.observedLow,26);
});

test("legacy GRIB records are quarantined and corrected grid revisions supply the replay", t => {
  const db = openArchive(":memory:");
  t.after(() => db.close());
  const old = fixture().map(r => ({ ...r, digest:"legacy-bundle" }));
  ingest(db, [calendar, outcome, ...old], "legacy");
  const result = () => {
    replay(db);
    return replayRows(db).find(r => r.horizon === "21:00");
  };
  assert.equal(result().reason,"missing forecast");
  const corrected = old.map(r => ({ ...r, decoder:"ndfd-coordinate-v2" }));
  ingest(db, corrected, "validated");
  const replayed = result();
  assert.equal(replayed.reason,null);
  assert.ok(replayed.inputs.every(id => id > old.length + 2));
  assert.equal(ingest(db, corrected, "repeat").accepted,0);
});
