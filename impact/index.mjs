import { district } from "../districts.mjs";
import { exposure, snow } from "../model.mjs";
import { local } from "../historical/archive.mjs";
import { sensitivity } from "./simulation.mjs";
import { trends } from "./trends.mjs";

const hour = 3600000;
const iso = (t) => new Date(t).toISOString();
const levels = ["Low", "Elevated", "High"];
const label = (score) =>
  !Number.isFinite(score)
    ? "Unknown"
    : levels[score < 25 ? 0 : score < 65 ? 1 : 2];
const checkpoints = [-4, 0, 3, 4, 5, 6, 7, 9, 15];
// USGS EPQS measurements at the exact NWS input coordinates on 2026-12-14.
// Static context only. These are not road-surface elevations or lapse rates.
const elevations = new Map([
  ["38.7881,-90.4974", 571],
  ["38.7103,-90.8799", 767],
  ["38.6303,-90.7812", 521],
  ["38.7134,-90.6893", 538],
]);
const corridors = { "New Melle": "D", Defiance: "94", "Weldon Spring": "DD" };
function recent(stamp, now, limit) {
  const age = now - Date.parse(stamp);
  return age >= 0 && age <= limit;
}
function usable(p, now) {
  return (
    p &&
    Array.isArray(p.snow) &&
    Array.isArray(p.hours) &&
    recent(p.retrievedAt, now, 0.5 * hour) &&
    recent(p.gridAt, now, 12 * hour) &&
    recent(p.issuedAt, now, 12 * hour)
  );
}

// Cache only immutable elapsed checkpoint summaries. Current weather snapshots
// change frequently and are deliberately recomputed for future checkpoints.
const archives = new WeakMap();
function past(db, time, offset) {
  if (!db) return [];
  const has = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='weather_snapshots'",
    )
    .get();
  if (!has) return [];
  const row = db
    .prepare(
      "SELECT id,time FROM weather_snapshots WHERE district=? AND time<=? AND time>=? ORDER BY id DESC LIMIT 1",
    )
    .get(district.name, iso(time), iso(time - hour / 2));
  if (!row) return [];
  const key = dayKey(time) + "/" + row.id;
  if (!archives.has(db)) archives.set(db, new Map());
  const cache = archives.get(db);
  if (!cache.has(key)) {
    let points = [];
    try {
      const snapshot = JSON.parse(
        db
          .prepare("SELECT points FROM weather_snapshots WHERE id=?")
          .get(row.id).points,
      );
      if (Array.isArray(snapshot)) points = snapshot;
    } catch {
      /* Corrupt snapshots cannot substitute for contemporaneous evidence. */
    }
    if (cache.size >= checkpoints.length) cache.clear();
    cache.set(key, details(points, time, offset, time));
  }
  return cache.get(key);
}
const dayKey = (t) => iso(t).slice(0, 13);
const wet = /rain|drizzle|sleet|snow|ice pellets|showers/i;
const ice = /freezing (rain|drizzle)|sleet|ice pellets/i;
function details(points, time, offset, asOf) {
  const sites = [];
  for (const [name, , , rural] of district.locations) {
    const p = points.find((x) => x.name === name);
    if (!usable(p, asOf)) continue;
    const hours = p.hours.filter(
      (h) => h.temperatureUnit === "F" && Number.isFinite(h.temperature),
    );
    const slot = hours.find((h) => Date.parse(h.startTime) === time);
    if (!slot?.shortForecast) continue;
    const recentHours = hours.filter(
      (h) =>
        Date.parse(h.startTime) >= time - 4 * hour &&
        Date.parse(h.startTime) < time,
    );
    const refreeze =
      slot.temperature <= 32 &&
      recentHours.some((h) => h.temperature > 32 && wet.test(h.shortForecast));
    // Evening and midnight show the preceding 4h. Subsequent amounts start at midnight.
    const inches = snow(p.snow, time - (offset > 0 ? offset : 4) * hour, time);
    if (inches === null) continue;
    const phase = ice.test(slot.shortForecast);
    const score = exposure({
      ice: phase,
      low: slot.temperature,
      inches,
      winter: /snow|flurr/i.test(slot.shortForecast),
      rural,
    });
    sites.push({
      name,
      low: slot.temperature,
      snow: inches,
      ice: phase,
      refreeze,
      score,
    });
  }
  return sites;
}
function checkpoint(db, points, start, offset, now) {
  const at = start + offset * hour;
  const clock = (offset + 24) % 24;
  const archived = at < now;
  const sites = archived
    ? past(db, at, offset)
    : details(points, at, offset, now);
  const peak = sites.slice().sort((x, y) => y.score - x.score)[0];
  const complete = sites.length === district.locations.length;
  return {
    time: String(clock).padStart(2, "0") + ":00",
    label: (clock % 12 || 12) + (clock < 12 ? " AM" : " PM"),
    at: iso(at),
    archived,
    coverage: sites.length,
    risk: complete ? label(peak.score) : "Unknown",
    peak: peak?.name ?? null,
    snow: sites.length ? Math.max(...sites.map((x) => x.snow)) : null,
    low: sites.length ? Math.min(...sites.map((x) => x.low)) : null,
    ice: sites.some((x) => x.ice) || (!complete ? null : false),
    refreeze: sites.some((x) => x.refreeze) || (!complete ? null : false),
    snowWindow: offset > 0 ? "Since midnight" : "Prior four hours",
    sites,
  };
}
function zones(state, start, now) {
  return district.locations.map(([name, lat, lon, rural]) => {
    const a = state.forecast?.areas?.find((x) => x.name === name);
    const p = state.points?.find((x) => x.name === name);
    const road = state.roads?.segments?.find(
      (x) => x.route === corridors[name],
    );
    const current =
      road &&
      !state.roads.error &&
      !road.stale &&
      recent(road.observedAt, now, 2 * hour) &&
      Date.parse(road.expiresAt) > now;
    const hours = usable(p, now)
      ? p.hours.filter((h) => {
          const t = Date.parse(h.startTime);
          return (
            t >= start - 4 * hour &&
            t < start + 9 * hour &&
            h.temperatureUnit === "F" &&
            Number.isFinite(h.temperature)
          );
        })
      : [];
    const refreeze = hours.length
      ? hours.some(
          (h) =>
            h.temperature <= 32 &&
            hours.some((b) => {
              const gap = Date.parse(h.startTime) - Date.parse(b.startTime);
              return (
                gap > 0 &&
                gap <= 4 * hour &&
                b.temperature > 32 &&
                wet.test(b.shortForecast)
              );
            }),
        )
      : null;
    return {
      name,
      rural,
      elevationFt: elevations.get(lat + "," + lon) ?? null,
      risk: label(a?.risk),
      snow: a?.amounts?.[2] ?? null,
      low: a?.low ?? null,
      refreeze,
      pavement: refreeze
        ? "Possible refreeze · air and precipitation proxy"
        : "No pavement measurement",
      treatment: "No verified treatment record",
      road: road
        ? road.name + " · " + (current ? road.condition : "unknown")
        : "No corresponding segment",
      observedAt: current ? road.observedAt : null,
    };
  });
}

export function impact(db, state, nowMs = Date.now()) {
  const day = state.forecast?.targetDate;
  const now = +nowMs;
  const caveat =
    "Experimental transport exposure. No live pavement or treatment measurements for these routes. Earlier checkpoints use archived forecasts.";
  const simulation = sensitivity(state, now);
  const history = trends(db, day, now, state.outcome);
  if (!day || !Number.isFinite(Date.parse(day)))
    return {
      day: null,
      checkpoints: [],
      zones: [],
      simulation,
      trends: history,
      caveat,
    };
  const start = local(day);
  const points = state.points || [];
  return {
    day,
    checkpoints: checkpoints.map((offset) =>
      checkpoint(db, points, start, offset, now),
    ),
    zones: zones(state, start, now),
    simulation,
    trends: history,
    caveat,
  };
}
