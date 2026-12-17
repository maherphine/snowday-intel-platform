import { leadership } from "../leadership.mjs";
import { eligibleForecast } from "./targets.mjs";
import { calibration } from "./calibration.mjs";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mkdirSync, existsSync } from "node:fs";
import { district } from "../districts.mjs";
import { schoolDay, schoolTarget } from "../calendar.mjs";
const data = fileURLToPath(new URL("../data/", import.meta.url));
const path = data + "replay.sqlite";
const id = district.name;
export const hash = (obj) =>
  createHash("sha256").update(JSON.stringify(obj)).digest("hex");
const iso = (t) => new Date(t).toISOString();
export function dayCheck(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || iso(day).slice(0, 10) !== day)
    throw Error("Invalid target date");
  return day;
}
export function local(day, hour = 0, minute = 0) {
  const base =
    Date.parse(dayCheck(day) + "T00:00Z") + (hour * 60 + minute) * 60000;
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: district.zone,
    dateStyle: "short",
    timeStyle: "medium",
  });
  let guess = base;
  for (let i = 0; i < 3; i++)
    guess += base - Date.parse(fmt.format(guess).replace(" ", "T") + "Z");
  if (Date.parse(fmt.format(guess).replace(" ", "T") + "Z") !== base)
    throw Error("Invalid local cutoff");
  return guess;
}
export const horizons = {
  "12:00": -12,
  "15:00": -9,
  "18:00": -6,
  "21:00": -3,
  "00:00": 0,
  "03:30": 3.5,
  "04:30": 4.5,
};
export function openArchive(file = path) {
  if (file === path) mkdirSync(data, { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS evidence(id INTEGER PRIMARY KEY,district TEXT NOT NULL,kind TEXT NOT NULL,day TEXT,available TEXT,stamp TEXT,checksum TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(district,kind,checksum));" +
      "CREATE INDEX IF NOT EXISTS evidence_lookup ON evidence(district,kind,day,available);" +
      "CREATE INDEX IF NOT EXISTS evidence_stamp ON evidence(district,kind,stamp);" +
      "CREATE TABLE IF NOT EXISTS imports(id INTEGER PRIMARY KEY,district TEXT,source TEXT,time TEXT,accepted INTEGER,duplicates INTEGER,rejected INTEGER,uncertain INTEGER,checksum TEXT,errors TEXT);" +
      "CREATE TABLE IF NOT EXISTS replays(id INTEGER PRIMARY KEY,district TEXT,day TEXT,horizon TEXT,cutoff TEXT,checksum TEXT,reason TEXT,result TEXT,UNIQUE(district,day,horizon,checksum));" +
      "CREATE INDEX IF NOT EXISTS replay_date ON replays(district,day,horizon,id);" +
      "CREATE TABLE IF NOT EXISTS evaluations(id INTEGER PRIMARY KEY,district TEXT,time TEXT,checksum TEXT,report TEXT,UNIQUE(district,checksum));",
  );
  return db;
}
function validate(r) {
  if (
    !r.source?.trim() ||
    ![
      "calendar",
      "outcome",
      "forecast",
      "observation",
      "live",
      "road",
      "neighbor",
      "guidance",
      "notice",
      "regional",
    ].includes(r.kind)
  )
    throw Error("Source and supported kind required");
  if (!["forecast", "observation", "live"].includes(r.kind)) dayCheck(r.day);
  for (const key of [
    "at",
    "announcedAt",
    "publishedAt",
    "firstSeen",
    "availableAt",
    "issued",
    "checked",
    "start",
    "end",
    "expires",
    "expiresAt",
    "confirmedAt",
  ]) {
    if (
      r[key] != null &&
      (!/(Z|[+-]\d\d:\d\d)$/.test(r[key]) ||
        !Number.isFinite(Date.parse(r[key])))
    )
      throw Error("Invalid or ambiguous " + key);
  }
  if (r.kind === "calendar" && typeof r.scheduled !== "boolean")
    throw Error("Missing schedule");
  if (
    r.kind === "outcome" &&
    (![
      "Open",
      "Delayed",
      "Early release",
      "AMI",
      "Closed",
      "Unknown",
      "Non-weather",
    ].includes(r.status) ||
      !r.reviewer ||
      !r.confirmedAt)
  )
    throw Error("Reviewer, confirmation and outcome required");
  if (
    r.kind === "outcome" &&
    r.announcementTimeVerified === true &&
    (!r.announcedAt ||
      !Array.isArray(r.announcementChannels) ||
      !r.announcementChannels.length)
  )
    throw Error("Cross-channel verification requires a time and checked channels");
  if (
    r.kind === "outcome" &&
    r.announcementChannels !== undefined &&
    (!Array.isArray(r.announcementChannels) ||
      r.announcementChannels.some(
        (x) =>
          !["email", "text", "phone", "website", "facebook", "x", "other"].includes(x),
      ))
  )
    throw Error("Invalid announcement channel");
  if (r.kind === "observation" && !r.at)
    throw Error("Observation time required");
  if (
    ["road", "neighbor"].includes(r.kind) &&
    (!r.at ||
      !r.availableAt ||
      (r.kind === "road" && !r.expires) ||
      !Number.isFinite(r.value) ||
      r.value < 0 ||
      r.value > 1)
  )
    throw Error("Missing date, availability, expiry or normalized value");
  if (
    r.kind === "neighbor" &&
    (r.authority !== "official" ||
      r.verified !== true ||
      !r.sourceDistrict ||
      !["Open", "Delayed", "Early release", "AMI", "Closed"].includes(
        r.status,
      ))
  )
    throw Error("Neighbor features require a reviewed official district decision");
  if (
    r.kind === "neighbor" &&
    r.value !== Number(["AMI", "Closed"].includes(r.status))
  )
    throw Error("Neighbor indicator must match the reviewed school status");
  if (r.kind === "live" && (!r.availableAt || !Array.isArray(r.points)))
    throw Error("Invalid live snapshot");
  if (
    r.kind === "guidance" &&
    (!r.availableAt ||
      !Array.isArray(r.rows) ||
      r.rows.length < 1 ||
      r.rows.some(
        (model) =>
          !model.name ||
          !Array.isArray(model.sites) ||
          model.sites.length !== district.locations.length ||
          model.sites.some(
            (site, i) =>
              site.place !== district.locations[i][0] ||
              !Number.isFinite(site.snow) ||
              site.snow < 0 ||
              !Number.isFinite(site.low),
          ),
      ))
  )
    throw Error("Incomplete or invalid numerical model guidance");
  if (
    r.kind === "notice" &&
    (!r.availableAt ||
      !r.firstSeen ||
      !r.provider ||
      !r.externalId ||
      !["Open", "Delayed", "Early release", "AMI", "Closed", "Review"].includes(
        r.status,
      ) ||
      typeof r.correction !== "boolean")
  )
    throw Error("Invalid announcement timeline evidence");
  if (r.kind === "regional" && (!r.availableAt || !Array.isArray(r.districts)))
    throw Error("Invalid regional source snapshot");
  if (r.kind === "forecast") {
    if (
      !r.issued ||
      !r.start ||
      !r.end ||
      !r.availableAt ||
      Date.parse(r.issued) > Date.parse(r.availableAt) ||
      Date.parse(r.start) > Date.parse(r.end)
    )
      throw Error("Invalid grid timing");
    if (
      !["temp", "iceaccum", "snow"].includes(r.field) ||
      r.unit !== { temp: "K", snow: "m", iceaccum: "kg/m2" }[r.field] ||
      !Array.isArray(r.values) ||
      r.values.length !== district.locations.length ||
      !r.values.every(
        (v) =>
          Number.isFinite(v) &&
          (r.field === "temp"
            ? v > 170 && v < 340
            : v >= 0 && v < (r.field === "snow" ? 3 : 300)),
      ) ||
      JSON.stringify(r.locations) !==
        JSON.stringify(district.locations.map((l) => l[0]))
    )
      throw Error("Invalid grid coverage, unit or value");
  }
}
export function ingest(db, rows, source) {
  const stmt = db.prepare(
    "INSERT INTO evidence(district,kind,day,available,stamp,checksum,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
  );
  const counts = {
    accepted: 0,
    duplicates: 0,
    rejected: 0,
    uncertain: 0,
    errors: [],
  };
  const hashes = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const r of rows) {
      try {
        validate(r);
      } catch (e) {
        counts.rejected++;
        if (counts.errors.length < 5) counts.errors.push(e.message);
        continue;
      }
      const { retrievedAt, ...stable } = r;
      const checksum = hash(stable);
      hashes.push(checksum);
      const when = r.at || r.publishedAt || r.end || r.firstSeen || r.availableAt;
      const added = stmt.run(
        id,
        r.kind,
        r.day ?? null,
        r.availableAt ? iso(r.availableAt) : null,
        when ? iso(when) : null,
        checksum,
        JSON.stringify(r),
      ).changes;
      if (added) counts.accepted++;
      else counts.duplicates++;
      if (r.kind === "outcome" && (!r.announcedAt || r.status === "Unknown"))
        counts.uncertain++;
    }
    db.prepare(
      "INSERT INTO imports(district,source,time,accepted,duplicates,rejected,uncertain,checksum,errors) VALUES(?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      source,
      iso(Date.now()),
      counts.accepted,
      counts.duplicates,
      counts.rejected,
      counts.uncertain,
      hash(hashes),
      JSON.stringify(counts.errors),
    );
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return counts;
}
export function schoolYear() {
  if (id !== "Francis Howell") throw Error("FHSD only");
  const source =
    "https://resources.finalsite.net/images/v1779989738/fhsdschoolsorg/fhsdschoolsorg/jrpa2mu8bh1sprzm552n/2025-26-Academic-Calendar-Updated-11-4-25.pdf";
  const off = [
    "09-01",
    "09-19",
    "11-04",
    "01-05",
    "01-19",
    "02-13",
    "02-16",
    "04-03",
    "04-07",
  ];
  const ranges = [
    ["2025-10-20", "2025-10-24"],
    ["2025-11-26", "2025-11-28"],
    ["2025-12-23", "2026-01-02"],
    ["2026-03-23", "2026-03-27"],
  ];
  const rows = [];
  for (
    let t = Date.parse("2025-08-18");
    t <= Date.parse("2026-05-22");
    t += 86400000
  ) {
    const day = iso(t).slice(0, 10);
    const scheduled =
      ![0, 6].includes(new Date(t).getUTCDay()) &&
      !off.includes(day.slice(5)) &&
      !ranges.some(([a, b]) => day >= a && day <= b);
    rows.push({
      kind: "calendar",
      source,
      day,
      scheduled,
      version: "2025-11-04",
      policy: "2025-26",
      partial: [
        "2025-12-22",
        "2026-01-16",
        "2026-03-20",
        "2026-05-22",
      ].includes(day),
    });
  }
  return rows;
}
export function syncLive(db, file = data + "history.sqlite") {
  const live = new DatabaseSync(file, { readOnly: true, timeout: 10000 });
  live.exec("PRAGMA query_only=ON; BEGIN");
  try {
    function* facts() {
      const dates = new Set();
      const table = (name) =>
        live
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
          .get(name);
      const sinceFor = (kind) => {
        const last = db
          .prepare(
            "SELECT max(available) AS t FROM evidence WHERE district=? AND kind=?",
          )
          .get(id, kind).t;
        return last ? iso(Date.parse(last) - 7 * 86400000) : "";
      };
      if (table("school_days")) {
        const today = new Intl.DateTimeFormat("en-CA",{timeZone:district.zone}).format(Date.now());
        for (const r of live.prepare("SELECT day FROM school_days WHERE district=? AND day<=?").iterate(id,today))
          dates.add(r.day);
      }
      const liveSince = sinceFor("live");
      for (const r of live
        .prepare(
          "SELECT time,points FROM weather_snapshots WHERE district=? AND time>=? ORDER BY id",
        )
        .iterate(id, liveSince)) {
        const points = JSON.parse(r.points);
        dates.add(schoolTarget(Date.parse(r.time)));
        yield {
          kind: "live",
          availableAt: r.time,
          source: "weather_snapshots",
          points,
        };
        for (const p of points) {
          const o = p.observation;
          if (
            !o?.station ||
            !Number.isFinite(o.temperatureF) ||
            !o.observedAt ||
            Date.parse(o.observedAt) > Date.parse(r.time)
          )
            continue;
          yield {
            kind: "observation",
            at: o.observedAt,
            availableAt: r.time,
            source: o.source || "NWS station observation via live snapshot",
            station: o.station,
            place: p.name,
            temperatureF: o.temperatureF,
            quality: o.quality || null,
          };
        }
      }
      if (table("road_snapshots")) {
        const roadSince = sinceFor("road");
        for (const r of live
          .prepare(
            "SELECT id,time,payload FROM road_snapshots WHERE district=? AND time>=? ORDER BY id",
          )
          .iterate(id, roadSince)) {
          const feed = JSON.parse(r.payload);
          const levels = [
            "clear",
            "mostly clear",
            "partly covered",
            "covered",
            "closed",
          ];
          const valid = (feed?.segments || []).filter(
            (a) =>
              levels.includes(a.condition) && !a.stale &&
              Date.parse(r.time) - Date.parse(a.observedAt) < 2 * 3600000 &&
              Date.parse(a.observedAt) <= Date.parse(r.time) &&
              Date.parse(a.expiresAt) > Date.parse(r.time),
          );
          if (!valid.length) continue;
          const worst = valid.sort(
            (a, b) => levels.indexOf(b.condition) - levels.indexOf(a.condition),
          )[0];
          yield {
            kind: "road",
            day: feed.targetDate || schoolTarget(Date.parse(r.time)),
            at: worst.observedAt,
            expires: worst.expiresAt,
            availableAt: r.time,
            source: feed.source || "road_snapshots",
            origin: r.id,
            coverage: valid.length,
            value: levels.indexOf(worst.condition) / 4,
            segments: valid.map((segment) => ({
              corridorId: segment.corridorId || null,
              corridorCategory: segment.corridorCategory || "unclassified",
              name: segment.name || null,
              condition: segment.condition,
              observedAt: segment.observedAt,
              expiresAt: segment.expiresAt,
              location: segment.location || null,
              value: levels.indexOf(segment.condition) / 4,
            })),
            mappedContext: feed.arcgis
              ? {
                  checked: feed.arcgis.checkedAt || feed.checked || r.time,
                  winterRoads: {
                    stale: feed.arcgis.winter?.stale !== false,
                    areas: (feed.arcgis.winter?.areas || []).length,
                    nearest: feed.arcgis.winter?.nearest?.name || null,
                    conditions: feed.arcgis.winter?.conditions || null,
                  },
                  workZones: {
                    stale: feed.arcgis.workZones?.stale !== false,
                    events: (feed.arcgis.workZones?.events || []).length,
                    targetDate: feed.arcgis.workZones?.targetDate || null,
                  },
                }
              : null,
          };
        }
      }
      if (table("numerical_guidance")) {
        const guidanceSince = sinceFor("guidance");
        for (const r of live
          .prepare(
            "SELECT day,checked,payload FROM numerical_guidance WHERE district=? AND checked>=? ORDER BY id",
          )
          .iterate(id, guidanceSince)) {
          const guidance = JSON.parse(r.payload);
          const rows = (guidance.rows || []).filter(
            (model) => Array.isArray(model.sites) && model.sites.length === district.locations.length,
          );
          if (!rows.length) continue;
          yield {
            kind: "guidance",
            day: r.day,
            checked: r.checked,
            availableAt: r.checked,
            source: "Open-Meteo numerical guidance",
            rows,
          };
        }
      }
      if (table("regional_checks")) {
        const regionalSince = sinceFor("regional");
        for (const r of live
          .prepare(
            "SELECT checked,payload FROM regional_checks WHERE district=? AND checked>=? ORDER BY id",
          )
          .iterate(id, regionalSince)) {
          const context = JSON.parse(r.payload);
          yield {
            kind: "regional",
            day: schoolTarget(Date.parse(r.checked)),
            availableAt: r.checked,
            source: context.url || "Regional closure watch",
            districts: (context.districts || []).map((item) => ({
              name: item.name,
              status: item.status,
              verified: false,
            })),
          };
        }
      }
      if (table("social_events")) {
        const noticeSince = sinceFor("notice");
        for (const r of live
          .prepare(
            "SELECT provider,external_id,revision,affected_day,status,published_at,first_seen,url,correction,supersedes FROM social_events WHERE district=? AND affected_day IS NOT NULL AND first_seen>=? ORDER BY first_seen,rowid",
          )
          .iterate(id, noticeSince)) {
          const notice = {
            kind: "notice",
            day: r.affected_day,
            provider: r.provider,
            externalId: r.external_id,
            revision: r.revision,
            status: r.status,
            publishedAt: r.published_at || null,
            firstSeen: r.first_seen,
            availableAt: r.first_seen,
            source: r.url || "District announcement monitor",
            authority: ["district", "facebook", "x", "fhvideo"].includes(
              r.provider,
            )
              ? "official"
              : "secondary",
            correction: Boolean(r.correction),
            supersedes: r.supersedes || null,
          };
          yield notice;
        }
      }
      for (const r of live
        .prepare(
          "SELECT day,time,payload FROM history WHERE district=? AND kind='outcome' ORDER BY id",
        )
        .iterate(id)) {
        const v = JSON.parse(r.payload);
        if (v.verified !== true && !(v.attendanceConfirmed === true && v.outcome==="Open")) continue;
        dates.add(r.day);
        yield {
          kind: "outcome",
          day: r.day,
          confirmedAt: r.time,
          source: v.source,
          status: v.outcome,
          weather: v.weather,
          announcedAt: v.announcedAt || null,
          announcementTimeVerified: v.verified===true && v.announcementTimeVerified === true,
          announcementChannels: v.announcementChannels || [],
          verified: true,
          reviewer: "local analyst",
        };
      }
      for (const day of dates) {
        const schedule = schoolDay(day);
        if (schedule.verified && schedule.source)
          yield {
            kind: "calendar",
            day,
            source: schedule.source,
            scheduled: schedule.scheduled,
            version: schedule.revision,
          };
      }
    }
    return ingest(db, facts(), "live history");
  } finally {
    live.close();
  }
}
export function latest(db, kind) {
  return db
    .prepare(
      "SELECT id,payload FROM evidence WHERE id IN (SELECT max(id) FROM evidence WHERE district=? AND kind=? GROUP BY day) ORDER BY day",
    )
    .all(id, kind)
    .map((r) => ({ ...JSON.parse(r.payload), id: r.id }));
}
export function replayRows(db) {
  const active = new Set(
    latest(db, "calendar")
      .filter((r) => r.scheduled)
      .map((r) => r.id),
  );
  return db
    .prepare(
      "SELECT id,day,horizon,cutoff,reason,result FROM replays WHERE id IN (SELECT max(id) FROM replays WHERE district=? GROUP BY day,horizon) ORDER BY day",
    )
    .all(id)
    .map((r) => ({
      ...JSON.parse(r.result),
      id: r.id,
      day: r.day,
      cutoff: r.cutoff,
      horizon: r.horizon,
      reason: r.reason,
    }))
    .filter((r) => active.has(r.calendar));
}
export function usableGrid(row) {
  return !row.digest || row.decoder === "ndfd-coordinate-v2";
}

export function archiveStats(file = path) {
  const empty = {
    schoolDays: 0,
    verified: 0,
    forecasts: 0,
    observations: 0,
    eligible: 0,
    ready: false,
    reason: "Awaiting backfill",
  };
  if (!existsSync(file)) return empty;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const count = (kind) =>
      db
        .prepare(
          "SELECT count(*) AS n FROM evidence WHERE district=? AND kind=?",
        )
        .get(id, kind).n;
    const forecasts = db.prepare(
      "SELECT payload FROM evidence WHERE district=? AND kind='forecast'",
    ).all(id).filter((r) => usableGrid(JSON.parse(r.payload))).length;
    const rows = replayRows(db);
    const primaryHorizons = ["15:00", "21:00", "04:30"];
    const primaryRows = rows.filter((r) => primaryHorizons.includes(r.horizon));
    const eligibleRows = primaryRows.filter(eligibleForecast);
    const eligible = eligibleRows.length;
    const eventCount = (items) =>
      new Set(items.map((r) => r.eventId || r.day)).size;
    const eventClassCounts = (items) => {
      const classes = new Map();
      for (const item of items) {
        const key = item.eventId || item.day;
        const values = classes.get(key) || [];
        values.push(item.y);
        classes.set(key, values);
      }
      return {
        positives: [...classes.values()].filter((values) => values.includes(1)).length,
        negatives: [...classes.values()].filter((values) => values.every((value) => value === 0)).length,
      };
    };
    const coverage = (predicate) => {
      const matched = primaryRows.filter((r) =>
        predicate(r.featureRecord?.features || {}, r),
      );
      return {
        cutoffRows: matched.length,
        targetDates: new Set(matched.map((r) => r.day)).size,
        independentEvents: eventCount(matched),
      };
    };
    const horizonEligibility = Object.fromEntries(
      primaryHorizons.map((horizon) => {
        const scheduledRows = primaryRows.filter((row) => row.horizon === horizon);
        const validRows = scheduledRows.filter(eligibleForecast);
        const classCounts = eventClassCounts(validRows);
        return [horizon, {
          eligibleCutoffs: validRows.length,
          scheduledCutoffs: scheduledRows.length,
          targetDates: new Set(validRows.map((row) => row.day)).size,
          independentEvents: eventCount(validRows),
          positives: classCounts.positives,
          negatives: classCounts.negatives,
        }];
      }),
    );
    const featureCoverage = {
      weather: coverage((f) => Number.isFinite(f.snow)),
      stormWindow: coverage(
        (f) => Number.isFinite(f.stormSnow) && Number.isFinite(f.ruralStormSnow),
      ),
      throughDismissal: coverage(
        (f) => Number.isFinite(f.schoolDaySnow) && Number.isFinite(f.ruralSchoolDaySnow),
      ),
      multipleModels: coverage(
        (f) =>
          Number.isFinite(f.modelSnow) &&
          Number.isFinite(f.modelSnowSpread) &&
          Number.isFinite(f.modelLowSpread),
      ),
      stationObservations: coverage((f) => Number.isFinite(f.observedLow)),
      roads: coverage((f) => Number.isFinite(f.road)),
      officialNeighbors: coverage((f) => Number.isFinite(f.neighbor)),
      crossChannelTimes: coverage(
        (_, row) => row.featureRecord?.label?.announcement?.verified === true,
      ),
      strictEligible: {
        cutoffRows: eligibleRows.length,
        targetDates: new Set(eligibleRows.map((r) => r.day)).size,
        independentEvents: eventCount(eligibleRows),
      },
    };
    const outcomes = latest(db, "outcome")
      .filter((r) => r.status !== "Unknown")
      .reverse()
      .map(({ day, status, source, announcedAt, scope }) => ({
        day,
        leadership: leadership(day),
        status,
        source,
        announcedAt,
        scope,
      }));
    return {
      ...empty,
      schoolDays: latest(db, "calendar").filter((r) => r.scheduled).length,
      verified: outcomes.length,
      openDays: outcomes.filter((r) => r.status === "Open").length,
      outcomes,
      calibration: calibration(rows),
      audit: rows
        .filter((r) => r.horizon === "21:00" && r.outcome)
        .map(({ day, mode, v2, reason }) => ({ day, mode, v2, reason })),
      forecasts,
      supersededForecasts: count("forecast") - forecasts,
      observations: count("observation"),
      featureCoverage,
      horizonEligibility,
      promotionGate: {
        status: "shadow only",
        minimumIndependentEvents: 30,
        minimumEventsPerClass: 10,
        minimumImprovingHeldoutWinters: 2,
        automaticPromotion: false,
      },
      eligible,
      reason: eligible
        ? "Shadow evaluation only · human review gate not met"
        : "No replay cutoffs met verified timing, future-notice and forecast coverage requirements",
    };
  } catch {
    return { ...empty, reason: "Offline archive unavailable" };
  } finally {
    db?.close();
  }
}
