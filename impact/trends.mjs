import { district } from "../districts.mjs";

const iso = (t) => new Date(t).toISOString();
const hour = 3600000;
const round = (n) => +n.toFixed(2);
const mean = (a) => round(a.reduce((s, n) => s + n, 0) / a.length);
const array = (x) => (Array.isArray(x) ? x : []);
function unpack(data) {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}
function modelsAt(rows, day, now) {
  const series = new Map();
  for (const { checked, payload } of rows) {
    const data = unpack(payload);
    const epoch = Date.parse(checked);
    if (
      data?.day !== day ||
      data.error ||
      !Number.isFinite(epoch) ||
      epoch > now ||
      Date.parse(data.checked) > now
    )
      continue;
    for (const row of array(data.rows)) {
      if (!row?.name || row.error || !Number.isFinite(row.mean) || row.mean < 0)
        continue;
      if (!series.has(row.name)) series.set(row.name, []);
      series.get(row.name).push({ snow: row.mean, checked, epoch });
    }
  }
  return [...series].map(([name, entries]) => {
    const [latest, prior] = entries;
    const output = {
      name,
      snow: latest.snow,
      checked: latest.checked,
      stale: now - latest.epoch >= hour,
      delta:
        prior && latest.epoch - prior.epoch <= hour
          ? round(latest.snow - prior.snow)
          : null,
    };
    for (const lag of [6, 12, 24]) {
      const cutoff = latest.epoch - lag * hour;
      const old = entries.find(
        (x) => x.epoch <= cutoff && x.epoch > cutoff - hour,
      );
      output["delta" + lag + "h"] = old ? round(latest.snow - old.snow) : null;
      output["baseline" + lag + "h"] = old?.checked ?? null;
    }
    return output;
  });
}

function revisionsAt(rows, day, now) {
  const result = [];
  for (const row of rows.reverse()) {
    const f = unpack(row.payload);
    if (
      f?.targetDate !== day ||
      !Number.isFinite(f.probability) ||
      !(Date.parse(row.time) <= now)
    )
      continue;
    const areas = array(f.areas);
    const complete =
      areas.length === district.locations.length &&
      areas.every(
        (a) => Number.isFinite(a?.amounts?.[2]) && Number.isFinite(a.low),
      );
    const snow = complete ? mean(areas.map((a) => a.amounts[2])) : null;
    const low = complete ? Math.min(...areas.map((a) => a.low)) : null;
    const previous = result.at(-1);
    if (
      previous &&
      previous.version === f.version &&
      previous.probability === f.probability &&
      previous.snow === snow &&
      previous.low === low
    )
      continue;
    const delta =
      previous && previous.version === f.version
        ? round(f.probability - previous.probability)
        : null;
    result.push({
      time: row.time,
      version: f.version,
      probability: f.probability,
      snow,
      low,
      delta,
    });
  }
  return result;
}
export function trends(db, day, now, outcome) {
  const empty = {
    revisions: [],
    models: [],
    delta: null,
    summary: "Awaiting a comparable forecast revision",
  };
  if (!db || !day) return empty;
  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((x) => x.name),
  );
  // Avoid comparing measurements made after a decision to pre-decision estimates.
  if (outcome && !Number.isFinite(Date.parse(outcome.announcedAt)))
    return { ...empty, summary: "Decision time unknown • revisions withheld" };
  if (outcome) now = Math.min(now, Date.parse(outcome.announcedAt) - 1);
  const args = [district.name, day, iso(now)];
  const records = tables.has("history")
    ? db
        .prepare(
          "SELECT time,payload FROM history WHERE district=? AND day=? AND time<=? AND kind='prediction' ORDER BY time DESC,id DESC LIMIT 100",
        )
        .all(...args)
    : [];
  const guidance = tables.has("numerical_guidance")
    ? db
        .prepare(
          "SELECT checked,payload FROM numerical_guidance WHERE district=? AND day=? AND checked<=? AND checked>=? ORDER BY checked DESC,id DESC LIMIT 360",
        )
        .all(...args, iso(now - 48 * hour))
    : [];
  const revisions = revisionsAt(records, day, now);
  const models = modelsAt(guidance, day, now);
  const delta = revisions.at(-1)?.delta ?? null;
  const summary =
    delta === null
      ? empty.summary
      : delta === 0
        ? "Headline unchanged since previous revision"
        : (delta > 0 ? "Up " : "Down ") +
          Math.abs(delta) +
          " percentage point" +
          (Math.abs(delta) === 1 ? "" : "s") +
          " since previous revision";
  return { revisions, models, delta, summary };
}
