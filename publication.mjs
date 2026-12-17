import { liveTrial } from "./provisional.mjs";
import { officialDecision, reportedDecision } from "./handoff.mjs";
import { leadership } from "./leadership.mjs";
import { createHash } from "node:crypto";
import { district } from "./districts.mjs";
import { predict } from "./model.mjs";
import { review, roadScenario } from "./review.mjs";
const hash = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export const iso = (n) => new Date(n).toISOString();
function changes(current, previous) {
  if (!previous) return [];
  const differences = [];
  for (const a of current.areas) {
    const old = previous.areas?.find((x) => x.name === a.name);
    if (!old) continue;
    for (const [label, before, after] of [
      ["snow (in)", old.amounts[2], a.amounts[2]],
      ["low (°F)", old.low, a.low],
      ["ice", old.ice, a.ice],
      ["snow wording", old.winter, a.winter],
    ]) {
      if (before !== undefined && before !== after)
        differences.push({
          impact: Math.abs(a.risk - old.risk),
          text: a.name + " " + label + " " + before + " → " + after,
        });
    }
  }
  return differences
    .sort((x, y) => y.impact - x.impact)
    .slice(0, 2)
    .map((x) => x.text);
}
export function initialize(db) {
  db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY,district TEXT,day TEXT,kind TEXT,time TEXT,payload TEXT);
 CREATE INDEX IF NOT EXISTS runs_day ON history(district,day,kind,id);
 CREATE TABLE IF NOT EXISTS weather_snapshots(id INTEGER PRIMARY KEY,district TEXT,time TEXT,points TEXT);
 CREATE INDEX IF NOT EXISTS wx_district ON weather_snapshots(district,id);
 CREATE TABLE IF NOT EXISTS checks(id INTEGER PRIMARY KEY,district TEXT,day TEXT,time TEXT,reason TEXT,run_id INTEGER,shadow TEXT);
 CREATE TABLE IF NOT EXISTS road_snapshots(id INTEGER PRIMARY KEY,district TEXT,time TEXT,payload TEXT);
 CREATE TABLE IF NOT EXISTS current_run(district TEXT,day TEXT,run_id INTEGER,PRIMARY KEY(district,day));
 INSERT OR IGNORE INTO current_run SELECT district,day,max(id) FROM history WHERE kind='prediction' AND json_valid(payload) AND json_type(payload,'$.probability') IN ('integer','real') AND json_extract(payload,'$.probability') BETWEEN 0 AND 100 GROUP BY district,day;
 PRAGMA user_version=2;
 COMMIT;`);
  const weatherColumns = db.prepare("PRAGMA table_info(weather_snapshots)").all();
  if (!weatherColumns.some((column) => column.name === "digest"))
    db.exec("ALTER TABLE weather_snapshots ADD COLUMN digest TEXT");
  const name = district.name;
  const latest = (kind, day, until = "9999") =>
    db
      .prepare(
        "SELECT id,time,payload FROM history WHERE district=? AND day=? AND kind=? AND time<? ORDER BY id DESC LIMIT 1",
      )
      .get(name, day, kind, until);
  function restore(day) {
    const decisions = db
      .prepare(
        "SELECT id,time,payload FROM history WHERE district=? AND day=? AND kind='outcome' ORDER BY id DESC",
      )
      .all(name, day)
      .map((row) => ({ ...row, value: JSON.parse(row.payload) }));
    const outcome = decisions.find((row) => row.value.verified === true)?.value || null;
    const latestOutcome = decisions[0]?.value || null;
    const verifiedTimes = decisions
      .filter((row) => row.value.verified === true)
      .map((row) => Date.parse(row.value.announcedAt || row.time))
      .filter(Number.isFinite);
    const firstDecision = verifiedTimes.length ? iso(Math.min(...verifiedTimes)) : null;
    const row = firstDecision
      ? latest("prediction", day, firstDecision)
      : db
          .prepare(
            "SELECT h.id,h.time,h.payload FROM current_run c JOIN history h ON h.id=c.run_id WHERE c.district=? AND c.day=?",
          )
          .get(name, day);
    const previous = row && {
      ...JSON.parse(row.payload),
      runAt: row.time,
      id: row.id,
    };
    return { previous, outcome, latestOutcome };
  }
  function recent(day) {
    return db
      .prepare(
        "SELECT time,json_extract(payload,'$.probability') AS probability FROM history WHERE district=? AND day=? AND kind='prediction' ORDER BY id DESC LIMIT 48",
      )
      .all(name, day)
      .reverse();
  }
  function lastPoints() {
    return JSON.parse(
      db
        .prepare(
          "SELECT points FROM weather_snapshots WHERE district=? ORDER BY id DESC LIMIT 1",
        )
        .get(name)?.points || "[]",
    );
  }
  function weatherInputs(points) {
    return points.map((point) => ({
      name: point.name,
      rural: point.rural,
      source: point.source,
      grid: point.grid,
      issuedAt: point.issuedAt,
      gridAt: point.gridAt,
      snow: point.snow,
      hours: point.hours,
      daily: point.daily,
      alerts: point.alerts,
      observation: point.observation,
    }));
  }
  function publish(state, day, now = Date.now(), record = false) {
    const { previous, outcome } = restore(day);
    const failed = state.errors.filter((e) =>
      district.locations.some((l) => l[0] === e.source),
    );
    const candidate = !state.checkedAt
      ? { reason: "Waiting for current NWS data" }
      : review(predict(state.points, now, day));
    const time = iso(now);
    const refreshWarning = failed.length
      ? failed.map((e) => e.source).join(", ") + " refresh failed; last-good NWS data retained"
      : undefined;
    let active = previous;
    let shadow = null;
    const partial = state.points.some((p) => p.alerts === null) || failed.length > 0;
    let provisional = null;
    if (!partial && !candidate.reason && !outcome && !state.storageError &&
        !officialDecision(state.monitor, day, now) && !reportedDecision(state.monitor, day, now)) {
      const priorDay = iso(Date.parse(day) - 86400000).slice(0,10);
      const prior = restore(priorDay).outcome;
      provisional = liveTrial(candidate, state.roads, prior && {
        day: priorDay, status: prior.outcome, weather: prior.weather,
        verified: prior.verified, announcedAt: prior.announcedAt,
      }, now);
    }
    const reason = candidate.reason;
    if (record) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (record === "weather" || record === "observations") {
          const digest = hash(weatherInputs(state.points));
          const latestWeather = db
            .prepare(
              "SELECT digest,points FROM weather_snapshots WHERE district=? ORDER BY id DESC LIMIT 1",
            )
            .get(name);
          const latestDigest = latestWeather?.digest ||
            (latestWeather ? hash(weatherInputs(JSON.parse(latestWeather.points))) : null);
          if (digest !== latestDigest)
            db.prepare(
              "INSERT INTO weather_snapshots(district,time,points,digest) VALUES(?,?,?,?)",
            ).run(name, time, JSON.stringify(state.points), digest);
        }
        if (record === "roads")
          db.prepare(
            "INSERT INTO road_snapshots(district,time,payload) VALUES(?,?,?)",
          ).run(
            name,
            time,
            JSON.stringify({ ...state.roads, targetDate: day }),
          );
        if (!outcome && !reason) {
          const digest = hash([
            day,
            candidate.version,
            leadership(day),
            candidate.areas.map(
              ({ name, low, ice, winter, amounts, risk, early, late, eveningSnow, stormTotal, evening, dismissal }) => [
                name,
                low,
                ice,
                winter,
                amounts,
                risk,
                early,
                late,
                eveningSnow,
                stormTotal,
                evening,
                dismissal,
              ],
            ),
          ]);
          if (previous?.digest !== digest) {
            const delta =
              previous?.version === candidate.version
                ? candidate.probability - previous.probability
                : null;
            active = {
              ...candidate,
              leadership: leadership(day),
              digest,
              runAt: time,
              delta,
              changes: changes(candidate, previous),
            };
            const row = db
              .prepare(
                "INSERT INTO history(district,day,kind,time,payload) VALUES(?,?,'prediction',?,?)",
              )
              .run(name, day, time, JSON.stringify(active));
            active.id = row.lastInsertRowid;
            db.prepare("INSERT OR REPLACE INTO current_run VALUES(?,?,?)").run(
              name,
              day,
              active.id,
            );
          }
          shadow = roadScenario(candidate, state.roads, now);
        }
        db.prepare(
          "INSERT INTO checks(district,day,time,reason,run_id,shadow) VALUES(?,?,?,?,?,?)",
        ).run(
          name,
          day,
          time,
          reason || refreshWarning || null,
          active?.id ?? null,
          JSON.stringify(provisional ? { ...shadow, provisional } : shadow),
        );
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    }
    if (!outcome && !reason && active && candidate.featureAudit)
      active = { ...active, featureAudit: candidate.featureAudit };
    const status = outcome
      ? "Frozen"
      : reason
        ? active
          ? "Stale"
          : "Waiting"
        : !active
          ? "Waiting"
          : partial
            ? "Partial"
            : "Live";
    return {
      outcome,
      forecast: {
        ...active,
        targetDate: day,
        status,
        provisional: status === "Live" && provisional?.base === active.probability ? provisional : null,
        reason: outcome
          ? active
            ? undefined
            : "No pre-decision forecast"
          : reason ||
            (!active
              ? "Pending publication"
              : partial
                ? refreshWarning || "Alert data incomplete"
                : undefined),
        shadow:
          !outcome && !reason
            ? roadScenario(candidate, state.roads, now)
            : null,
        trend: recent(day).filter(
          (v) => !outcome || (active && v.time <= active.runAt),
        ),
      },
    };
  }
  return { publish, lastPoints, restore, recent };
}
