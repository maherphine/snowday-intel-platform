// Read-only forecast diagnostics. Numbers here never feed back into live publication.
import { trialVersion } from "../provisional.mjs";
import { district } from "../districts.mjs";
import { leadership } from "../leadership.mjs";
import { local } from "./archive.mjs";
import { announcementTiming, classifyOutcome } from "./targets.mjs";
const hour = 3600000;
const round = (x, n = 2) => Number(x.toFixed(n));
const avg = (rows, fn = (x) => x) =>
  rows.length ? rows.reduce((s, r) => s + fn(r), 0) / rows.length : null;
const fraction = (n, d) => (d ? round(n / d, 4) : null);
const group = (list, fn) =>
  Object.entries(Object.groupBy(list, fn)).map(([label, items]) => ({
    label,
    ...metrics(items),
  }));
export function metrics(rows) {
  const predicted = rows.filter((r) => r.p >= 0.5);
  const positives = rows.filter((r) => r.y === 1);
  const missed = positives.filter((r) => r.p < 0.5).length;
  const falseAlarms = predicted.filter((r) => !r.y).length;
  const loss = avg(rows, (r) => (r.p - r.y) ** 2);
  const logLoss = avg(
    rows,
    (r) => -Math.log(Math.max(1e-10, r.y ? r.p : 1 - r.p)),
  );
  const useful = avg(
    predicted.filter((r) => r.y),
    (r) => r.lead,
  );
  return {
    n: rows.length,
    positives: positives.length,
    brier: loss === null ? null : round(loss, 4),
    logLoss: logLoss === null ? null : round(logLoss, 4),
    missed,
    falseAlarms,
    missRate: fraction(missed, positives.length),
    falsePositiveRate: fraction(falseAlarms, rows.length - positives.length),
    lead: useful === null ? null : round(useful, 1),
    forecast: avg(rows, (r) => r.p),
    actual: avg(rows, (r) => r.y),
  };
}
function classify(areas) {
  if (areas.some((a) => a.ice)) return "Ice or mixed";
  if (areas.some((a) => a.amounts[2] >= 2)) return "2″ or more";
  if (areas.some((a) => a.amounts[2] > 0)) return "Light snow";
  return areas.some((a) => a.low <= 0) ? "Severe cold" : "Other";
}
export function scorePublished(history, now = Date.now()) {
  const checkpoints = [24, 12, 6, 3].map((h) => ({ hours: h, rows: [] }));
  const exclusions = {};
  const skip = (key) => (exclusions[key] = (exclusions[key] || 0) + 1);
  for (const [day, events] of Object.entries(
    Object.groupBy(
      history.filter(
        (r) =>
          r.day &&
          ["prediction", "outcome"].includes(r.kind) &&
          Date.parse(r.time) <= now,
      ),
      (r) => r.day,
    ),
  )) {
    const decisions = events
      .filter((r) => r.kind === "outcome")
      .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    const d = decisions[0]?.verified === true ? decisions[0] : null;
    if (!d) {
      skip("No verified outcome");
      continue;
    }
    const announced = Math.min(
      ...decisions.map((x) => Date.parse(x.announcedAt)).filter(Number.isFinite),
    );
    if (
      !Number.isFinite(announced) ||
      !announcementTiming(d,null,new Date(announced).toISOString()).verified ||
      decisions.some(r=>!Number.isFinite(Date.parse(r.announcedAt))) ||
      decisions.some((r) => Date.parse(r.announcedAt) > Date.parse(r.time))
    ) {
      skip("Decision time missing or invalid");
      continue;
    }
    const y = classifyOutcome({ status: d.outcome, weather: d.weather }).value;
    if (y === null) {
      skip("Cause or status unknown");
      continue;
    }
    const runs = events
      .filter(
        (r) =>
          r.kind === "prediction" &&
          r.targetDate === day &&
          r.areas?.length &&
          r.areas.every((a) => Number.isFinite(a.amounts?.[2])) &&
          Number.isFinite(r.probability) &&
          r.probability >= 0 &&
          r.probability <= 100,
      )
      .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    for (const slot of checkpoints) {
      const cutoff = local(day, 7) - slot.hours * hour;
      if (cutoff >= announced || cutoff > now) continue;
      const run = runs.find((r) => Date.parse(r.time) <= cutoff);
      if (!run) continue;
      // A repeated check may reaffirm the same published number, provided the check passed.
      const check =
        run.lastChecked?.filter?.((t) => t <= cutoff).at(-1) ??
        Date.parse(run.time);
      if (cutoff - check > hour / 2) continue;
      const snow = Math.max(...run.areas.map((a) => a.amounts[2]));
      const trial = run.trials?.get(check);
      const paired = trial?.version === trialVersion && trial.base === run.probability &&
        trial.inputs?.day === day && Date.parse(trial.checkedAt) === check &&
        Number.isFinite(trial.probability) && trial.probability >= 0 && trial.probability <= 100 &&
        (!trial.road?.driver || Date.parse(trial.road.driver.expiresAt) > cutoff);
      slot.rows.push({
        trial: paired ? trial.probability / 100 : null,
        day,
        p: run.probability / 100,
        y,
        lead: (announced - cutoff) / hour,
        term: leadership(day)?.superintendent || "Unknown",
        storm: classify(run.areas),
        simple: Number(snow >= 2 || run.areas.some((a) => a.ice)),
        version: run.version,
      });
    }
  }
  return {
    exclusions,
    checkpoints: checkpoints.map(({ hours, rows }) => ({
      hours,
      ...metrics(rows),
      paired: {
        version: trialVersion,
        baseline: metrics(rows.filter(r => r.trial !== null)),
        provisional: metrics(rows.filter(r => r.trial !== null).map(r => ({ ...r, p: r.trial }))),
      },
      rule: metrics(rows.map((r) => ({ ...r, p: r.simple }))).brier,
      byStorm: group(rows, (r) => r.storm),
      byLeader: group(rows, (r) => r.term),
      byVersion: group(rows, (r) => r.version),
      bins: Array.from({ length: 5 }, (_, i) => ({
        band: 20 * i + "–" + (20 * i + 20) + "%",
        ...metrics(rows.filter((r) => Math.min(4, Math.floor(5 * r.p)) === i)),
      })),
    })),
  };
}
export function readPublished(db) {
  const rows = db
    .prepare(
      "SELECT id,day,kind,time,payload FROM history WHERE district=? AND kind IN ('prediction','outcome') ORDER BY id",
    )
    .all(district.name)
    .map((r) => ({
      ...JSON.parse(r.payload),
      id: r.id,
      day: r.day,
      kind: r.kind,
      time: r.time,
      lastChecked: [], trials: new Map(),
    }));
  // A dated public report can invalidate a later claimed first announcement.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='social_events'").get()) {
    const notices = db.prepare("SELECT published_at,first_seen FROM social_events WHERE district=? AND affected_day=? AND status!='Review'");
    for(const r of rows.filter(x=>x.kind==="outcome" && x.verified)){
      if(notices.all(district.name,r.day).some(e=>[e.published_at,e.first_seen].some(t=>Date.parse(t)<Date.parse(r.announcedAt))))
        r.announcementTimeVerified=false;
    }
  }
  const runs = new Map(rows.map((r) => [r.id, r]));
  for (const r of db
    .prepare(
      "SELECT time,run_id,shadow FROM checks WHERE district=? AND reason IS NULL ORDER BY time,id",
    )
    .iterate(district.name)) {
    const run = runs.get(r.run_id);
    if (!run) continue;
    const t = Date.parse(r.time);
    run.lastChecked.push(t);
    if (r.shadow) {
      try { run.trials.set(t, JSON.parse(r.shadow)?.provisional); }
      catch { run.trials.delete(t); }
    }
  }
  return rows;
}
export function analogues(rows, f, now = Date.now()) {
  if (!["Live", "Partial"].includes(f?.status) || !f.areas?.length) return [];
  const live = {
    evening: f.areas.every(a => Number.isFinite(a.eveningSnow)) ? avg(f.areas, a => a.eveningSnow) : null,
    dismissal: f.areas.every(a => Number.isFinite(a.amounts[3])) ? avg(f.areas, a => a.amounts[3]) : null,
    snow: avg(f.areas, (a) => a.amounts[2]),
    ruralSnow: Math.max(
      0,
      ...f.areas.filter((a) => a.rural).map((a) => a.amounts[2]),
    ),
    ice: Number(f.areas.some((a) => a.ice)),
    low: Math.min(...f.areas.map((a) => a.low)),
  };
  const currentLead = (local(f.targetDate, 7) - now) / hour;
  const best = new Map();
  for (const r of rows) {
    if (
      !r.day ||
      Date.parse(f.targetDate) - Date.parse(r.day) <= 72 * hour ||
      r.verified !== true ||
      (
        classifyOutcome(r).value === null || !(Date.parse(r.confirmedAt) <= now) ||
        !(Date.parse(r.earliest) <= now && Date.parse(r.cutoff) < Date.parse(r.earliest)) ||
        (r.reason && r.reason !== "earliest public notice time unverified")
      ) ||
      Date.parse(r.cutoff) >= now ||
      !r.mode ||
      !["snow", "ruralSnow", "ice", "low"].every((k) => Number.isFinite(r[k]))
    )
      continue;
    const lead = (local(r.day, 7) - Date.parse(r.cutoff)) / hour;
    const gap = lead - currentLead;
    if (!Number.isFinite(gap) || gap < 0 || gap > 6) continue;
    const prior = best.get(r.day);
    if (prior && prior.gap <= gap) continue;
    // Select closest forecasting hour per day without looking at its outcome.
    const distance = Math.hypot(
      (r.snow - live.snow) / 2,
      (r.ruralSnow - live.ruralSnow) / 2,
      (r.low - live.low) / 8,
      1.5 * (r.ice - live.ice),
      Number.isFinite(live.evening) && Number.isFinite(r.eveningSnow)
        ? (r.eveningSnow - live.evening) / 2 : 0.5,
      Number.isFinite(live.dismissal) && Number.isFinite(r.schoolDaySnow)
        ? ((r.schoolDaySnow - r.snow) - (live.dismissal - live.snow)) / 2 : 0.5,
      gap / 6,
    );
    best.set(r.day, {
      day: r.day,
      horizon: r.horizon,
      mode: r.mode,
      score: Math.round(100 * Math.exp(-distance / 2)),
      eventId: r.eventId,
      eveningSnow: r.eveningSnow,
      schoolDaySnow: r.schoolDaySnow,
      gap,
      snow: round(r.snow),
      low: r.low,
      ice: Boolean(r.ice),
      status: r.status || "Unknown",
      eligible: !r.reason && r.announcementTimeVerified === true,
      reason: r.reason,
      source: r.source,
    });
  }
  const ranked = [...best.values()].sort(
    (a, b) => b.score - a.score || a.gap - b.gap || b.day.localeCompare(a.day),
  );
  const chosen = [];
  for (const item of ranked) {
    if (
      chosen.every(
        (old) =>
          (!item.eventId || old.eventId !== item.eventId) &&
          Math.abs(Date.parse(old.day) - Date.parse(item.day)) > 72 * hour,
      )
    )
      chosen.push(item);
    if (chosen.length === 5) break;
  }
  return chosen;
}
export function modelSkill(db, now = Date.now()) {
  // Compare only 9 PM runs with complete nearby-station hourly low verification.
  const results = [];
  const forecasts = db
    .prepare(
      "SELECT day,checked,payload FROM numerical_guidance WHERE district=? AND day<? ORDER BY checked DESC",
    )
    .all(district.name, new Date(now + 86400000).toISOString().slice(0, 10));
  const observations = db.prepare(
    "SELECT points FROM weather_snapshots WHERE district=? AND time BETWEEN ? AND ?",
  );
  for (const [day, sets] of Object.entries(
    Object.groupBy(forecasts, (r) => r.day),
  )) {
    const start = local(day),
      end = start + 9 * hour;
    if (now < end + hour) continue;
    const run = sets.find(
      (r) =>
        Date.parse(r.checked) <= start - 3 * hour &&
        Date.parse(r.checked) >= start - 3.5 * hour,
    );
    if (!run) continue;
    const rows = JSON.parse(run.payload).rows;
    if (!rows?.length || rows.some((r) => !r.sites)) continue;
    const readings = new Map();
    for (const snap of observations.iterate(
      district.name,
      new Date(start).toISOString(),
      new Date(end + hour).toISOString(),
    )) {
      for (const p of JSON.parse(snap.points)) {
        const o = p.observation,
          t = Date.parse(o?.observedAt);
        if (
          !o?.station ||
          !Number.isFinite(o.temperatureF) ||
          !(t >= start && t < end)
        )
          continue;
        const key = p.name + "|" + o.station;
        if (!readings.has(key)) readings.set(key, new Map());
        const map = readings.get(key),
          h = Math.floor((t - start) / hour);
        map.set(h, Math.min(map.get(h) ?? Infinity, o.temperatureF));
      }
    }
    for (const [key, temps] of readings) {
      if (temps.size !== 9) continue;
      const [place, station] = key.split("|"),
        actual = Math.min(...temps.values());
      if (
        !rows.every((r) =>
          Number.isFinite(r.sites.find((s) => s.place === place)?.low),
        )
      )
        continue;
      for (const model of rows)
        results.push({
          day,
          station,
          place,
          model: model.name,
          error: model.sites.find((s) => s.place === place).low - actual,
        });
    }
  }
  return Object.entries(Object.groupBy(results, (r) => r.model))
    .map(([name, items]) => ({
      name,
      n: items.length,
      days: new Set(items.map((x) => x.day)).size,
      mae: round(avg(items, (r) => Math.abs(r.error))),
      bias: round(avg(items, (r) => r.error)),
    }))
    .sort((a, b) => a.mae - b.mae);
}
