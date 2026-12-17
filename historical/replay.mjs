import { assess } from "../model.mjs";
import { leadership } from "../leadership.mjs";
import { district } from "../districts.mjs";
import { hash, horizons, latest, local, usableGrid } from "./archive.mjs";
import { buildFeatureRecord } from "./features.mjs";
import { classifyOutcome, predictionTarget } from "./targets.mjs";
const hour = 3600000;
const name = district.name;
const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;

// Frozen implementation of the 2.0 score. GRIB-only replays use positive
// accumulation as weather wording proxies and are identified separately.
export function features(areas) {
  const risks = areas.map(({ ice, snow, low, winter, rural }) =>
    Math.min(
      100,
      Math.round(
        (ice ? 55 : 0) +
          Math.min(75, snow * 24) * (low > 34 ? 0.45 : low > 32 ? 0.8 : 1) +
          (winter ? 10 : 0) +
          (rural && (ice || snow > 0) ? 8 : 0),
      ),
    ),
  );
  const s = (mean(risks) * 0.6 + Math.max(...risks) * 0.4) / 100;
  const high = Math.round(100 * s * s),
    low = Math.round(100 * (1 - s) ** 2);
  const v2 =
    Math.round((low * 2 + (100 - low - high) * 35 + high * 90) / 100) / 100;
  const rural = areas.filter((a) => a.rural);
  const all = (key, rows = areas) => rows.length > 0 && rows.every((a) => Number.isFinite(a[key]));
  const ruralMax = (key) => all(key, rural) ? Math.max(...rural.map((a) => a[key])) : null;
  const average = (key) => all(key) ? mean(areas.map((a) => a[key])) : null;
  return {
    v2,
    snow: average("snow"),
    ruralSnow: ruralMax("snow"),
    low: Math.min(...areas.map((r) => r.low)),
    ice: Number(areas.some((r) => r.ice)),
    schoolDaySnow: average("schoolDaySnow"),
    ruralSchoolDaySnow: ruralMax("schoolDaySnow"),
    eveningSnow: average("eveningSnow"),
    stormSnow: average("stormSnow"),
    ruralStormSnow: ruralMax("stormSnow"),
  };
}
const roundInches = (meters) => Math.round((meters * 10000) / 25.4) / 10;
function fromGrid(rows, midnight) {
  const used = new Set();
  const areas = district.locations.map(([, , , rural], i) => {
    let low = Infinity,
      evening = 0,
      completeEvening = true,
      snow9 = 0,
      snow16 = 0,
      complete16 = true,
      ice = false;
    for (let n = -6; n < 16; n++) {
      const at = midnight + hour * n;
      const snow = rows.find(
        (r) =>
          r.field === "snow" &&
          Date.parse(r.start) <= at &&
          Date.parse(r.end) >= at + hour,
      );
      if (snow) {
        used.add(snow.id);
        const amount =
          (snow.values[i] * hour) / (Date.parse(snow.end) - Date.parse(snow.start));
        if (n < 0) evening += amount;
        else {
          if (n < 9) snow9 += amount;
          snow16 += amount;
        }
      } else if (n < 0) completeEvening = false;
      else if (n < 9) return null;
      else complete16 = false;
      if (n < 0 || n >= 9) continue;
      const temp = rows.find(
        (r) => r.field === "temp" && Date.parse(r.end) === at,
      );
      const iceRow = rows.find(
        (r) =>
          r.field === "iceaccum" &&
          Date.parse(r.start) <= at &&
          Date.parse(r.end) >= at + hour,
      );
      if (!temp || !iceRow) return null;
      used.add(temp.id);
      used.add(iceRow.id);
      low = Math.min(low, Math.round((temp.values[i] - 273.15) * 1.8 + 32));
      ice ||= iceRow.values[i] > 0;
    }
    return {
      low,
      snow: roundInches(snow9),
      eveningSnow: completeEvening ? roundInches(evening) : null,
      stormSnow: completeEvening ? roundInches(evening + snow9) : null,
      schoolDaySnow: complete16 ? roundInches(snow16) : null,
      ice,
      winter: snow9 > 0,
      rural,
    };
  });
  return areas.every(Boolean)
    ? { mode: "ndfd-proxy", inputs: [...used], ...features(areas) }
    : null;
}
function fromLive(r, day, cutoff) {
  const areas = district.locations.map(([name, , , rural]) => {
    const p = r.points.find((a) => a.name === name);
    if (!p || ![p.issuedAt, p.gridAt, p.retrievedAt].every((t) => Date.parse(t) <= cutoff))
      return null;
    try {
      const area = assess({ ...p, rural }, day, cutoff);
      return {
        ...area,
        snow: area.amounts[2],
        schoolDaySnow: area.amounts[3],
        stormSnow: area.stormTotal,
      };
    } catch {
      // As in publication, a missing point or invalid morning blocks the score.
      return null;
    }
  });
  return areas.every(Boolean)
    ? { mode: "live-v2", inputs: [r.id], ...features(areas) }
    : null;
}
export function weather(db, day, cutoff) {
  const iso = (t) => new Date(t).toISOString();
  const midnight = local(day);
  const rows = db
    .prepare(
      "SELECT id,payload FROM evidence WHERE district=? AND kind IN ('live','forecast') AND available BETWEEN ? AND ? AND stamp BETWEEN ? AND ? ORDER BY available DESC,id DESC",
    )
    .all(
      name,
      iso(cutoff - 12 * hour),
      iso(cutoff),
      iso(midnight - 13 * hour),
      iso(midnight + 24 * hour),
    )
    .map((r) => ({ ...JSON.parse(r.payload), id: r.id }));
  const live = rows.find(
    (r) => r.kind === "live" && Date.parse(r.availableAt) >= cutoff - hour / 2,
  );
  const weather =
    (live && fromLive(live, day, cutoff)) ||
    fromGrid(
      rows.filter(
        (r) =>
          r.kind === "forecast" &&
          usableGrid(r) &&
          Date.parse(r.issued) >= cutoff - 12 * hour,
      ),
      midnight,
    );
  if (!weather) return null;
  return weather;
}

function eventGroups(decisions) {
  const rows = decisions
    .filter((row) => row.weather === true && classifyOutcome(row).value !== null)
    .sort((a, b) => a.day.localeCompare(b.day));
  const groups = new Map();
  let current = null,
    previous = null;
  for (const row of rows) {
    const gap = previous ? Date.parse(row.day) - Date.parse(previous.day) : Infinity;
    if (row.eventId) {
      current = row.eventId;
    } else if (!current || gap > 3 * 86400000) {
      current = name + "/storm/" + row.day;
    }
    groups.set(row.day, current);
    previous = row;
  }
  return groups;
}
export function replay(db) {
  const calendar = latest(db, "calendar").filter((r) => r.scheduled);
  const decisionRows = latest(db, "outcome");
  const decisions = new Map(decisionRows.map((r) => [r.day, r]));
  const events = eventGroups(decisionRows);
  const announcementHistory = new Map();
  for (const row of db
    .prepare("SELECT day,payload FROM evidence WHERE district=? AND kind='outcome' ORDER BY id")
    .iterate(name)) {
    const items = announcementHistory.get(row.day) || [];
    items.push(JSON.parse(row.payload));
    announcementHistory.set(row.day, items);
  }
  const save = db.prepare(
    "INSERT INTO replays(district,day,horizon,cutoff,checksum,reason,result) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
  );
  const counts = {};
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const date of calendar) {
      const { day } = date;
      const decision = decisions.get(day);
      const revisions = announcementHistory.get(day) || [];
      const timedRevisions = revisions
        .filter((row) => Number.isFinite(Date.parse(row.announcedAt || "")))
        .sort((a, b) => Date.parse(a.announcedAt) - Date.parse(b.announcedAt));
      const earliestRecordedAnnouncement = timedRevisions[0]?.announcedAt || null;
      const verifiedRevision = timedRevisions.find(
        (row) =>
          Date.parse(row.announcedAt) === Date.parse(earliestRecordedAnnouncement || "") &&
          row.announcementTimeVerified === true &&
          Array.isArray(row.announcementChannels) &&
          row.announcementChannels.length,
      );
      const outcome = decision
        ? {
            ...decision,
            announcedAt: earliestRecordedAnnouncement,
            announcementTimeVerified: Boolean(verifiedRevision),
            announcementChannels: verifiedRevision?.announcementChannels || [],
          }
        : { status: "Unknown", weather: null };
      const label = classifyOutcome(outcome);
      const eventId = decision?.eventId || events.get(day) || null;
      for (const [slot, h] of Object.entries(horizons)) {
        const cutoff = local(day, h);
        const source = weather(db, day, cutoff);
        const row = buildFeatureRecord({
          db,
          day,
          cutoff,
          weather: source,
          outcome,
          outcomeId: decision?.id,
          calendarId: date.id,
          eventId,
          earliestRecordedAnnouncement,
        });
        const { timing, earlierPublicNotice } = row;
        const y = label.value;
        const reason =
          y === null
            ? "unverified outcome · " + (label.reason || "target unresolved")
            : !timing.earliestAt
              ? "unknown decision time"
              : !timing.verified
                ? "earliest public notice time unverified"
                : Date.parse(timing.earliestAt) <= cutoff
                ? "already announced"
                : !source
                  ? "missing forecast"
                  : null;
        const result = {
          version: "replay-5",
          target: predictionTarget.id,
          leadership: leadership(day),
          calendar: date.id,
          outcome: decision?.id ?? null,
          eventId,
          y,
          earliest: timing.earliestAt,
          announcementTiming: timing.state,
          announcementTimeVerified: timing.verified,
          earlierPublicNotice,
          ...source,
          ...row.fields,
        };
        counts[reason || "eligible"] = (counts[reason || "eligible"] || 0) + 1;
        save.run(
          name,
          day,
          slot,
          new Date(cutoff).toISOString(),
          hash({ result, reason }),
          reason,
          JSON.stringify(result),
        );
      }
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return counts;
}
