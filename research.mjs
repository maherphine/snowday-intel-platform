import { buildWatch,readDepth } from "./storm-watch.mjs";
import { summarizeSurface } from "./surface.mjs";
import { archive as pavementArchive } from "./historical/pavement.mjs";
import { roadRecovery } from "./road-recovery.mjs";
import { shadow } from "./winter-shadow.mjs";
import { sourceHistory } from "./district-mail.mjs";
import { planning,winters } from "./winter.mjs";
import { competition, evaluateModels } from "./competition.mjs";
import { replayTrial } from "./provisional.mjs";
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { district } from "./districts.mjs";
import { latest, replayRows } from "./historical/archive.mjs";
import { climate } from "./historical/climate.mjs";
import {
  analogues,
  scorePublished,
  readPublished,
  modelSkill,
} from "./historical/skills.mjs";
import { impact } from "./impact/index.mjs";
import { decision } from "./decision/index.mjs";
import { mergedReviews } from "./evidence.mjs";
import { postEvent } from "./briefing.mjs";
const file = new URL("./data/replay.sqlite", import.meta.url);
export function readArchive() {
  if (!existsSync(file)) return { rows: [], outcomes: [], calendar: [] };
  const db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
  try {
    const outcomes = latest(db, "outcome"),
      calendar = latest(db, "calendar");
    const byDay = new Map(outcomes.map((r) => [r.day, r]));
    const rows = replayRows(db).map((r) => {
      const outcome = byDay.get(r.day);
      const verified = Boolean(
        outcome && outcome.id === r.outcome && outcome.status !== "Unknown",
      );
      return {
        ...r,
        district: district.name,
        verified,
        weather: outcome?.weather,
        status: verified ? outcome.status : "Unknown",
        announcedAt: outcome?.announcedAt,
        confirmedAt: outcome?.confirmedAt,
        source: outcome?.source,
        reason: verified ? r.reason : "unverified outcome",
      };
    });
    return { rows, outcomes, calendar };
  } finally {
    db.close();
  }
}
export function regionalCounts(rows) {
  const facts = new Map();
  for (const r of rows) {
    if (
      !r.verified ||
      !r.district ||
      !r.day ||
      r.retracted ||
      r.superseded ||
      r.correction ||
      !["Open", "AMI", "Closed", "Delayed", "Early release"].includes(r.status)
    )
      continue;
    const key = r.district + "|" + r.day;
    if (facts.has(key) && facts.get(key)?.status !== r.status)
      facts.set(key, null);
    else facts.set(key, r);
  }
  const unique = [...facts.values()].filter(Boolean);
  return {
    verified: unique.length,
    open: unique.filter((r) => r.status === "Open").length,
    districts: new Set(unique.map((r) => r.district)).size,
    days: new Set(unique.map((r) => r.day)).size,
    timed: unique.filter((r) => Number.isFinite(Date.parse(r.announcedAt)))
      .length,
  };
}
// Retrospective observations belong only in this case table, never in similarity or prediction.
export function priorSeason(rows, reviews, candidates, target, now) {
  const year = Number(target.slice(0,4)) - (target.slice(5,7) < "07" ? 2 : 1);
  const inYear = r => r.day >= year + "-07-01" && r.day < (year + 1) + "-07-01";
  const cases = rows.filter(r => inYear(r) && r.horizon === "12:00" && r.verified &&
    Date.parse(r.confirmedAt) <= now && [0,1].includes(r.y));
  return {
    label: year + "–" + String(year + 1).slice(-2),
    events: new Set(cases.map(r => r.eventId || r.day)).size,
    unresolved: candidates.filter(inYear).map(r => r.day).sort(),
    days: cases.map(r => {
      const usable = r.mode && Date.parse(r.cutoff) < Date.parse(r.earliest) &&
        Date.parse(r.earliest) <= now && (!r.reason || r.reason === "earliest public notice time unverified");
      return {
        day: r.day, status: r.status, depth: reviews.find(x => x.day === r.day)?.depth ?? null,
        mode: usable ? r.mode : null, low: usable ? r.low : null,
        evening: usable ? r.eveningSnow : null, morning: usable ? r.snow : null,
        provisional: usable ? replayTrial(r, rows)?.probability ?? null : null,
        replay: usable && Number.isFinite(r.v2) ? Math.round(100 * r.v2) : null,
      };
    }),
  };
}
export function research(db, state, now = Date.now()) {
  const errors = [];
  function safe(name, fn, fallback) {
    try {
      return fn();
    } catch (e) {
      errors.push(name);
      console.error("Research unavailable", name, e.message);
      return fallback;
    }
  }
  const { rows, outcomes, calendar } = safe("Archive", readArchive, {
    rows: [],
    outcomes: [],
    calendar: [],
  });
  const regional = safe("Regional history", () => mergedReviews(db), {
    rows: [],
    summary: {},
  });
  const uniqueFHSD = outcomes.map((r) => ({
    ...r,
    district: district.name,
    verified: r.status !== "Unknown",
  }));
  const keys = new Set(uniqueFHSD.map((r) => r.district + "|" + r.day));
  const history = [
    ...uniqueFHSD,
    ...regional.rows.filter((r) => !keys.has(r.district + "|" + r.day)),
  ];
  const geography = safe("Station history", () => climate(), {
    events: [],
    stations: [],
    days: 0,
  });
  const roster = new Set(calendar.filter((c) => c.scheduled).map((c) => c.day));
  const known = new Set(uniqueFHSD.filter((r) => r.verified).map((r) => r.day));
  const evening = new Map(rows.filter((r) => r.horizon === "21:00").map((r) => [r.day, r]));
  const candidates = (geography.reviewDays || [])
    .filter((r) => roster.has(r.day) && !known.has(r.day))
    .map((r) => ({ ...r, forecastSnow: evening.get(r.day)?.snow ?? null }));
  const published = safe("Publication ledger", () => readPublished(db), []);
  const past = rows.filter((r) => r.day < state.forecast.targetDate);
  const matches = safe(
    "Storm similarity",
    () => analogues(past, state.forecast, now),
    [],
  );
  const leadership = safe(
    "District model",
    () => decision([...past, ...regional.rows], state, now),
    null,
  );
  const plan = safe("Travel scenarios",()=>planning(state,now,db),null);
  const impacts = safe("Transport", () => impact(db, state, now), null);
  const scores = safe("Scorecard", () => scorePublished(published, now), null);
  const models = safe("Model verification", () => modelSkill(db, now), []);
  const counts = regionalCounts(history);
  const reports = postEvent(published);
  const recovery=safe("Road recovery",()=>roadRecovery(db,state,now),null);
  const surface=safe("Surface model",()=>summarizeSurface(state.surface,now,recovery?.end),null);
  const pavement=safe("Pavement history",()=>pavementArchive(now),[]);
  const trial=safe("Winter trial",()=>shadow(state,outcomes,now),null);
  const memory=safe("Persistent depth",()=>readDepth(db,now),null);
  const comparison=safe("Comparison models",()=>competition(state,{matches,leadership,impacts,plan,trial,recovery,surface,memory},now),null);
  const watch=safe("Storm watch",()=>buildWatch(db,state,now,{outcomes,past,regional:regional.rows,scores,recovery,surface,memory,competition:comparison}),null);
  return {
    watch,plan,trial,recovery,surface,pavement,
    notices:safe("Source timing",()=>sourceHistory(db),[]),
    seasons:safe("Winter coverage",()=>winters(geography.reviewDays||[],calendar,outcomes,now),[]),
    competition:comparison,
    evaluation: safe("Comparison scores",()=>evaluateModels(db,published,now),null),
    checked: new Date(now).toISOString(),
    target: state.forecast.targetDate,
    revision: state.revision,
    errors,
    impacts,
    matches,
    lastSeason: safe("Last school year", () =>
      priorSeason(rows, geography.reviewDays || [], candidates, state.forecast.targetDate, now), null),
    leadership,
    scores,
    models,
    counts,
    reports: reports.slice(0, 10),
    archive: {
      summary: regional.summary,
      candidates,
      stations: geography.stations,
      days: geography.days,
      events: geography.events.length,
      sample: history
        .filter((r) => r.verified)
        .sort((a, b) => b.day.localeCompare(a.day))
        .slice(0, 50)
        .map(({ district, day, status, source, announcedAt }) => ({
          district,
          day,
          status,
          source,
          announcedAt,
        })),
    },
  };
}
