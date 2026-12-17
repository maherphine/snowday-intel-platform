// Hypotheses from local cases, not fitted frequencies. Same inputs for replay and live.
import { exposure, scenarios } from "./model.mjs";
import { estimate } from "./engine.mjs";
export const trialVersion = "recovery-1";
const finite = Number.isFinite;
const dayMs = 86400000;
const levels = ["clear", "mostly clear", "partly covered", "covered", "closed"];

function roadImpact(segments, now) {
  let worst = 0, count = 0, driver = null;
  for (const s of Array.isArray(segments) ? segments : []) {
    if (!s) continue;
    const age = now - Date.parse(s.observedAt);
    const rank = levels.indexOf(s.condition);
    if (s.stale || rank < 0 || !(age >= 0 && age < 7200000 && Date.parse(s.expiresAt) > now)) continue;
    count++;
    const rural = s.corridorCategory === "rural connector";
    const effect = (rural ? [0,0,8,16,20] : [0,0,3,6,9])[rank];
    if (effect > worst) {
      worst = effect;
      driver = { name: s.name, condition: s.condition, observedAt: s.observedAt, expiresAt: s.expiresAt };
    }
  }
  return { points: worst, count, driver };
}

export function trial(x, segments, prior, now) {
  if (![x.base,x.low,x.snow,x.ruralSnow,now].every(finite) ||
      x.base < 0 || x.base > 100 || Math.min(x.snow,x.ruralSnow) < 0) return null;
  const road = roadImpact(segments, now);
  const carry = prior?.weather === true && prior.verified === true &&
    ["Closed","AMI","Early release"].includes(prior.status) &&
    Date.parse(x.day) - Date.parse(prior.day) === dayMs &&
    Date.parse(prior.announcedAt) <= now;
  function calculate(low, includeRoads, includeCarry) {
    // Only incremental exposure above the corresponding morning proxy counts.
    const proxy = (mean, rural) => {
      const risk = (inches, rural) => exposure({ inches, low, rural, ice: x.ice, winter: inches > 0 });
      return estimate(scenarios(0.6 * risk(mean,false) + 0.4 * risk(rural,true)));
    };
    const morning = proxy(x.snow, x.ruralSnow);
    const extra = (mean,rural,weight) => [mean,rural].every(finite)
      ? Math.round(weight * Math.max(0, proxy(mean,rural) - morning)) : null;
    const evening = extra(x.stormSnow,x.ruralStormSnow,low <= 32 ? 0.8 : 0.3);
    const dismissal = extra(x.schoolDaySnow,x.ruralSchoolDaySnow,0.55);
    const cold = low <= 0 ? Math.min(20, 8 + Math.floor(-low / 2)) : 0;
    const recovery = includeCarry && carry && low <= 32 ? (low <= 20 ? 14 : 7) : 0;
    const roads = includeRoads ? road.points : 0;
    // Correlated windows and recovery evidence must not stack.
    const points = Math.max(evening || 0, dismissal || 0) + Math.max(cold,recovery,roads);
    return { probability: Math.min(100, x.base + Math.round(points * (1 - x.base/100))),
      effects: { evening, dismissal, cold, recovery, roads } };
  }
  const result = calculate(x.low,true,true);
  const challenge = calculate(x.low + 4,false,false).probability;
  if (![result.probability,challenge].every(p => finite(p) && p >= x.base && p <= 100)) return null;
  return { version: trialVersion, ...result, challenge, base: x.base, road,
    priorDay: carry ? prior.day : null, checkedAt: new Date(now).toISOString(), inputs: x };
}

export function liveTrial(f, roads, prior, now) {
  const all = f.areas, rural = all.filter(a => a.rural);
  const mean = fn => all.every(a => finite(fn(a))) ? all.reduce((s,a)=>s+fn(a),0)/all.length : null;
  const max = fn => rural.length && rural.every(a => finite(fn(a))) ? Math.max(...rural.map(fn)) : null;
  return trial({
    day:f.targetDate, base:f.probability, low:Math.min(...all.map(a=>a.low)), ice:all.some(a=>a.ice),
    snow:mean(a=>a.amounts[2]), ruralSnow:max(a=>a.amounts[2]),
    stormSnow:mean(a=>a.stormTotal), ruralStormSnow:max(a=>a.stormTotal),
    schoolDaySnow:mean(a=>a.amounts[3]), ruralSchoolDaySnow:max(a=>a.amounts[3]),
  }, roads?.error ? [] : roads?.segments, prior, now);
}

export function replayTrial(r, rows) {
  const cutoff = Date.parse(r.cutoff);
  if (!r.verified || !r.mode || !finite(r.v2) || !(cutoff < Date.parse(r.earliest)) ||
      (r.reason && r.reason !== "earliest public notice time unverified")) return null;
  const prior = rows.find(p => p.verified && Date.parse(r.day)-Date.parse(p.day) === dayMs &&
    Date.parse(p.announcedAt) <= cutoff);
  return trial({ ...r.featureRecord?.features, day:r.day, base:Math.round(100*r.v2) },
    r.featureRecord?.context?.roads?.segments, prior, cutoff);
}
