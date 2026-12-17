import { district } from "../districts.mjs";
import { announcementTiming, classifyOutcome, predictionTarget } from "./targets.mjs";

const hour = 3600000;
const average = (values) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const iso = (time) => new Date(time).toISOString();

function latest(db, kind, day, cutoff, freshnessHours = 12) {
  return db
    .prepare(
      "SELECT id,available,payload FROM evidence WHERE district=? AND kind=? AND day=? AND available<=? AND available>=? ORDER BY available DESC,id DESC",
    )
    .all(
      district.name,
      kind,
      day,
      iso(cutoff),
      iso(cutoff - freshnessHours * hour),
    )
    .map((row) => ({ ...JSON.parse(row.payload), id: row.id, availableAt: row.available }));
}

function guidanceFeature(db, day, cutoff) {
  const row = latest(db, "guidance", day, cutoff, 1)[0];
  if (!row) return { values: null, ids: [] };
  const models = row.rows.map((model) => ({
    name: model.name,
    snow: average(model.sites.map((site) => site.snow)),
    low: average(model.sites.map((site) => site.low)),
  }));
  const snow = models.map((model) => model.snow);
  const lows = models.map((model) => model.low);
  return {
    values: {
      modelSnow: median(snow),
      modelSnowSpread: snow.length >= 2 ? Math.max(...snow) - Math.min(...snow) : null,
      modelLow: median(lows),
      modelLowSpread: lows.length >= 2 ? Math.max(...lows) - Math.min(...lows) : null,
      modelCount: models.length,
      modelCheckedAt: row.availableAt,
      models,
    },
    ids: [row.id],
  };
}

function observationFeature(db, cutoff) {
  const rows = db
    .prepare(
      "SELECT id,available,stamp,payload FROM evidence WHERE district=? AND kind='observation' AND available<=? AND available>=? AND stamp<=? ORDER BY available DESC,id DESC",
    )
    .all(
      district.name,
      iso(cutoff),
      iso(cutoff - 1.5 * hour),
      iso(cutoff),
    )
    .map((row) => ({ ...JSON.parse(row.payload), id: row.id, availableAt: row.available }));
  const newest = new Map();
  for (const row of rows) {
    if (
      !row.station ||
      !row.place ||
      !Number.isFinite(row.temperatureF) ||
      !Number.isFinite(Date.parse(row.at)) ||
      Date.parse(row.at) > Math.min(cutoff, Date.parse(row.availableAt)) ||
      cutoff - Date.parse(row.at) > 1.5 * hour
    )
      continue;
    if (!newest.has(row.place) || Date.parse(row.at) > Date.parse(newest.get(row.place).at))
      newest.set(row.place, row);
  }
  // Two rural proxy points can use the same fallback station.
  const unique = new Map();
  for (const row of newest.values())
    if (!unique.has(row.station) || Date.parse(row.at) > Date.parse(unique.get(row.station).at))
      unique.set(row.station, row);
  const readings = [...unique.values()];
  return {
    values: readings.length
      ? {
          observedLow: Math.min(...readings.map((row) => row.temperatureF)),
          observationCount: readings.length,
          observationAgeMinutes: Math.round(
            Math.max(...readings.map((row) => (cutoff - Date.parse(row.at)) / 60000)),
          ),
          readings: readings.map(({ id, place, station, at, availableAt, temperatureF, quality }) => ({
            id,
            place,
            station,
            observedAt: at,
            availableAt,
            temperatureF,
            quality,
          })),
        }
      : null,
    ids: readings.map((row) => row.id),
  };
}

function roadFeature(db, day, cutoff) {
  const rows = latest(db, "road", day, cutoff, 2);
  for (const row of rows) {
    const fresh = (at, expires) => {
      const time = Date.parse(at);
      return time <= Date.parse(row.availableAt) && cutoff - time < 2 * hour &&
        (!expires || Date.parse(expires) > cutoff);
    };
    const segments = (row.segments || []).filter(
      (s) => !s.stale && Number.isFinite(s.value) && s.value >= 0 && s.value <= 1 &&
        fresh(s.observedAt, s.expiresAt),
    );
    // A newer poll cannot restore an expired segment via its aggregate value.
    if (!segments.length && (row.segments?.length || !fresh(row.at, row.expires))) continue;
    const worst = segments.sort((a, b) =>
      b.value - a.value || Date.parse(b.observedAt) - Date.parse(a.observedAt),
    )[0];
    const stamp = worst?.observedAt || row.at;
    return {
      values: {
        road: worst?.value ?? row.value,
        roadCoverage: segments.length || row.coverage || 1,
        roadAgeMinutes: Math.round((cutoff - Date.parse(stamp)) / 60000),
        roadObservedAt: stamp,
        segments,
        mappedContext: row.mappedContext || null,
      },
      ids: [row.id],
    };
  }
  return { values: null, ids: [] };
}

function neighborFeature(db, day, cutoff) {
  const rows = db
    .prepare(
      "SELECT id,available,payload FROM evidence WHERE district=? AND kind='neighbor' AND day=? AND available<=? ORDER BY available DESC,id DESC",
    )
    .all(district.name, day, iso(cutoff))
    .map((row) => ({ ...JSON.parse(row.payload), id: row.id, availableAt: row.available }));
  const byDistrict = new Map();
  for (const row of rows) {
    if (
      row.authority !== "official" ||
      row.verified !== true ||
      Date.parse(row.at) > cutoff
    )
      continue;
    if (!byDistrict.has(row.sourceDistrict)) byDistrict.set(row.sourceDistrict, row);
  }
  const decisions = [...byDistrict.values()];
  const noInPerson = decisions.filter((row) => ["AMI", "Closed"].includes(row.status)).length;
  return {
    values: decisions.length >= 3
      ? {
          neighbor: noInPerson / decisions.length,
          neighborCoverage: decisions.length,
          neighborDistricts: decisions.map((row) => ({
            district: row.sourceDistrict,
            status: row.status,
            availableAt: row.availableAt,
            source: row.source,
          })),
        }
      : {
          neighbor: null,
          neighborCoverage: decisions.length,
          neighborDistricts: decisions.map((row) => ({
            district: row.sourceDistrict,
            status: row.status,
            availableAt: row.availableAt,
            source: row.source,
          })),
        },
    ids: decisions.map((row) => row.id),
  };
}

function regionalContext(db, day, cutoff) {
  const row = latest(db, "regional", day, cutoff)[0];
  if (!row) return null;
  return {
    checkedAt: row.availableAt,
    source: row.source,
    districts: row.districts.map(({ name, status }) => ({ name, status })),
    verifiedFeatureCount: 0,
    note: "Local-news listings are context; only reviewed official decisions qualify as neighbor features.",
  };
}

function noticeTimeline(db, day) {
  return db
    .prepare(
      "SELECT id,available,payload FROM evidence WHERE district=? AND kind='notice' AND day=? ORDER BY available,id",
    )
    .all(district.name, day)
    .map((row) => ({ ...JSON.parse(row.payload), id: row.id, availableAt: row.available }))
    .filter((row) => ["Open", "Delayed", "Early release", "AMI", "Closed"].includes(row.status));
}

export function buildFeatureRecord({
  db,
  day,
  cutoff,
  weather,
  outcome,
  outcomeId,
  calendarId,
  eventId = null,
  earliestRecordedAnnouncement = null,
}) {
  const guidance = guidanceFeature(db, day, cutoff);
  const observations = observationFeature(db, cutoff);
  const roads = roadFeature(db, day, cutoff);
  const neighbors = neighborFeature(db, day, cutoff);
  const regional = regionalContext(db, day, cutoff);
  const notices = noticeTimeline(db, day);
  // A post can invalidate a backtest cutoff based on its actual publication
  // time, but it is not a model input until this collector had recorded it.
  const knownNotices = notices.filter(
    (row) => Date.parse(row.availableAt) <= cutoff,
  );
  const label = outcome
    ? classifyOutcome(outcome)
    : classifyOutcome({ status: "Unknown", weather: null });
  const candidates = notices
    .filter(
      (row) =>
        label.value !== null &&
        classifyOutcome({ status: row.status, weather: true }).value === label.value,
    )
    .map((row) => row.publishedAt)
    .filter((at) => Number.isFinite(Date.parse(at)));
  const earlierPublicNotice = candidates.length
    ? candidates.sort((a, b) => Date.parse(a) - Date.parse(b))[0]
    : null;
  const timing = announcementTiming(
    outcome,
    earlierPublicNotice,
    earliestRecordedAnnouncement,
  );
  const featureValues = {
    snow: weather?.snow ?? null,
    ruralSnow: weather?.ruralSnow ?? null,
    low: weather?.low ?? null,
    ice: weather?.ice ?? null,
    eveningSnow: weather?.eveningSnow ?? null,
    stormSnow: weather?.stormSnow ?? null,
    ruralStormSnow: weather?.ruralStormSnow ?? null,
    schoolDaySnow: weather?.schoolDaySnow ?? null,
    ruralSchoolDaySnow: weather?.ruralSchoolDaySnow ?? null,
    modelSnow: guidance.values?.modelSnow ?? null,
    modelSnowSpread: guidance.values?.modelSnowSpread ?? null,
    modelLow: guidance.values?.modelLow ?? null,
    modelLowSpread: guidance.values?.modelLowSpread ?? null,
    observedLow: observations.values?.observedLow ?? null,
    observationCount: observations.values?.observationCount ?? 0,
    road: roads.values?.road ?? null,
    roadCoverage: roads.values?.roadCoverage ?? 0,
    roadAgeMinutes: roads.values?.roadAgeMinutes ?? null,
    neighbor: neighbors.values?.neighbor ?? null,
    neighborCoverage: neighbors.values?.neighborCoverage ?? 0,
  };
  const weatherIds = weather?.inputs || [];
  const featureRecord = {
    schema: "decision-features-v1",
    district: district.name,
    targetDate: day,
    cutoffAt: iso(cutoff),
    target: predictionTarget,
    eventId,
    label: {
      status: outcome?.status || "Unknown",
      weather: outcome?.weather ?? null,
      value: label.value,
      outcomeClass: label.outcomeClass,
      reason: label.reason || null,
      outcomeEvidenceId: outcomeId ?? null,
      calendarEvidenceId: calendarId ?? null,
      confirmedAt: outcome?.confirmedAt || null,
      announcement: {
        ...timing,
        recordedAt: outcome?.announcedAt || null,
        earlierPublicNotice,
        noticeCount: notices.length,
        noticeEvidenceIds: notices.map((row) => row.id),
      },
    },
    features: featureValues,
    context: {
      weatherMode: weather?.mode || null,
      guidance: guidance.values,
      observations: observations.values,
      roads: roads.values,
      neighbors: neighbors.values,
      regional,
      notices: knownNotices.map(({ id, provider, status, publishedAt, firstSeen, availableAt, authority, source, correction }) => ({
        id,
        provider,
        status,
        publishedAt,
        firstSeen,
        availableAt,
        authority,
        source,
        correction,
      })),
    },
    provenance: {
      weather: weatherIds,
      guidance: guidance.ids,
      observations: observations.ids,
      roads: roads.ids,
      neighbors: neighbors.ids,
      notices: knownNotices.map((row) => row.id),
    },
    availability: {
      weather: weather ? "available by cutoff" : "missing or stale",
      guidance: guidance.values ? "available by cutoff" : "not available by cutoff",
      observations: observations.values ? "recorded by cutoff" : "not recorded by cutoff",
      roads: roads.values ? "fresh named reports" : "no fresh timestamped named reports",
      neighbors:
        neighbors.values?.neighborCoverage >= 3
          ? "three or more reviewed official districts"
          : "fewer than three reviewed official districts",
      regional: regional ? "unverified context only" : "no regional snapshot",
    },
  };
  return {
    featureRecord,
    fields: {
      ...featureValues,
      inputs: [
        ...weatherIds,
        ...guidance.ids,
        ...observations.ids,
        ...roads.ids,
        ...neighbors.ids,
      ],
      featureRecord,
    },
    label,
    timing,
    earlierPublicNotice,
  };
}
