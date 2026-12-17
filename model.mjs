import { district } from "./districts.mjs";
import { estimate } from "./engine.mjs";
import { predictionTarget } from "./historical/targets.mjs";
const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: district.zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: district.zone,
  hour: "2-digit",
  hourCycle: "h23",
});
export function target(now) {
  const d = new Date(day.format(now) + "T12:00Z");
  if (+clock.format(now) >= 9) d.setUTCDate(d.getUTCDate() + 1);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return day.format(d);
}
export function listing(html) {
  const rows = [
    ...html.matchAll(/class="closings__item"[^>]*>([\s\S]*?)<\/li>/g),
  ];
  if (!rows.length && !/no (?:active |current )?closings/i.test(html))
    throw Error("Unrecognized list");
  for (const [, row] of rows) {
    const [name, body] = ["title", "body"].map((k) =>
      row
        .match(new RegExp('class="closings__' + k + '"[^>]*>([^<]+)<'))?.[1]
        .trim(),
    );
    if (!name || !body) throw Error("Incomplete listing");
    if (district.match.test(name)) return body;
  }
  return null;
}
const hour = 3600000;
function fresh(date, now, limit) {
  const age = now - Date.parse(date);
  return age >= -60000 && age <= limit * hour;
}
// Prorate multi-hour NWS intervals only for the displayed planning windows.
export function snow(values, start, end) {
  const spans = [];
  let mm = 0,
    covered = 0;
  for (const { validTime, value } of values) {
    const [iso, duration] = validTime.split("/");
    const [, days, hours] = duration.match(/^P(?:(\d+)D)?(?:T(\d+)H)?$/) || [];
    const len = (Number(days || 0) * 24 + Number(hours || 0)) * hour;
    const t = Date.parse(iso);
    const overlap = Math.min(t + len, end) - Math.max(t, start);
    if (overlap > 0 && Number.isFinite(value) && value >= 0) {
      mm += (value * overlap) / len;
      covered += overlap;
      spans.push([Math.max(t, start), Math.min(t + len, end)]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  if (spans.some(([t], i) => i && t !== spans[i - 1][1])) return null;
  return covered === end - start ? Math.round((mm / 25.4) * 10) / 10 : null;
}
const validHour = (h) =>
  Number.isFinite(h?.temperature) && h.temperatureUnit === "F" &&
  typeof h.shortForecast === "string" && h.shortForecast.trim().length > 0;
function hazards(hours) {
  return {
    low: Math.min(...hours.map((h) => h.temperature)),
    ice: hours.some((h) =>
      /freezing rain|freezing drizzle|sleet|ice pellets/i.test(h.shortForecast)),
    winter: hours.some((h) => /snow|flurr/i.test(h.shortForecast)),
  };
}
// Shared by the live engine and as-of replay. Missing off-hours data is
// unknown, never the equivalent of a clear forecast.
export function assess(p, date, now) {
  if (
    !fresh(p.retrievedAt, now, 0.5) ||
    ![p.issuedAt, p.gridAt].every((t) => fresh(t, now, 12))
  )
    throw Error(p.name + " • missing or stale inputs");
  const byTime = new Map();
  for (const h of p.hours) {
    const t = Date.parse(h.startTime);
    if (Number.isFinite(t)) byTime.set(t, byTime.has(t) ? null : h);
  }
  const anchor = p.hours.find((h) => {
    const t = Date.parse(h.startTime);
    return Number.isFinite(t) && t % hour === 0 &&
      day.format(t) === date && +clock.format(t) === 8;
  });
  if (!anchor) throw Error(p.name + " • incomplete morning");
  const midnight = Date.parse(anchor.startTime) - 8 * hour;
  const window = (from, until) => Array.from(
    { length: until - from }, (_, i) => byTime.get(midnight + (from + i) * hour),
  );
  const morning = window(0, 9);
  if (morning.some((h, i) => (h !== undefined || midnight + (i + 1) * hour > now)
      && !validHour(h)))
    throw Error(p.name + " • incomplete morning");
  const active = morning.filter(Boolean);
  const period = (from, until) => {
    const hours = window(from, until);
    return hours.every(validHour) ? hazards(hours) : null;
  };
  const amounts = [3.5, 5, 9, 16].map((n) =>
    snow(p.snow, midnight, midnight + n * hour),
  );
  // Separate prior-evening exposure from the morning-only published feature.
  // These remain shadow inputs until the historical replay gate is met.
  const eveningSnow = snow(p.snow, midnight - 6 * hour, midnight);
  const stormTotal = snow(p.snow, midnight - 6 * hour, midnight + 9 * hour);
  const inches = amounts[2];
  if (inches === null) throw Error(p.name + " • incomplete snow grid");
  const { low, ice, winter } = hazards(active);
  const evening = period(-6, 0);
  const dismissal = period(9, 16);
  const risk = exposure({ ice, low, inches, winter, rural: p.rural });
  return {
    name: p.name,
    rural: p.rural,
    low,
    ice,
    winter,
    eveningSnow,
    stormTotal,
    evening,
    dismissal,
    early: snow(p.snow, midnight, midnight + 11 * hour),
    late: snow(p.snow, midnight, midnight + 7 * hour),
    amounts,
    risk,
    issuedAt: p.issuedAt,
    gridAt: p.gridAt,
    source: p.source,
    grid: p.grid,
    retrievedAt: p.retrievedAt,
  };
}
export function exposure({ ice, low, inches, winter, rural }) {
  return Math.min(
    100,
    Math.round(
      (ice ? 55 : 0) +
        Math.min(75, inches * 24) * (low > 34 ? 0.45 : low > 32 ? 0.8 : 1) +
        (winter ? 10 : 0) +
        (rural && (ice || inches > 0) ? 8 : 0),
    ),
  );
}
export function scenarios(score) {
  const severe = Math.round(100 * (score / 100) ** 2);
  const limited = Math.round(100 * (1 - score / 100) ** 2);
  return [
    "Limited impact",
    "Localized disruption",
    "Widespread disruption",
  ].map((name, i) => ({
    name,
    weight: [limited, 100 - limited - severe, severe][i],
    closure: [2, 35, 90][i],
  }));
}
export function predict(points, now = Date.now(), targetDate = target(now)) {
  try {
    const areas = district.locations.map(([name]) => {
      const p = points.find((x) => x.name === name);
      if (!p) throw Error("Waiting for " + name);
      return assess(p, targetDate, now);
    });
    const mean = (a) => a.reduce((v, x) => v + x.risk, 0) / a.length;
    const score =
      mean(areas) * 0.6 + Math.max(...areas.map((x) => x.risk)) * 0.4;
    const rows = scenarios(score);
    const probability = estimate(rows);
    const noRural = areas.map((area) =>
      exposure({ ...area, inches: area.amounts[2], rural: false }),
    );
    const noRuralScore =
      noRural.reduce((sum, value) => sum + value, 0) / noRural.length * 0.6 +
      Math.max(...noRural) * 0.4;
    const freshAt = areas
      .map((area) => area.retrievedAt)
      .filter((value) => Number.isFinite(Date.parse(value)))
      .sort((a, b) => Date.parse(a) - Date.parse(b));
    const issued = areas.map((a) => a.issuedAt).sort((a, b) => Date.parse(a) - Date.parse(b));
    const featureAudit = {
      target: predictionTarget.id,
      targetLabel: "No in-person instruction from a weather AMI day or full closure",
      algorithm: "NWS-only v2 rule score · experimental and uncalibrated",
      issueTimeRange: [issued[0], issued.at(-1)],
      checkedAt: freshAt.at(-1) || null,
      snowfallBy9AmMean: +(
        areas.reduce((sum, area) => sum + area.amounts[2], 0) / areas.length
      ).toFixed(1),
      priorEveningSnowMax: areas.every((area) => Number.isFinite(area.eveningSnow))
        ? +Math.max(...areas.map((area) => area.eveningSnow)).toFixed(1)
        : null,
      stormTotalThrough9AmMax: areas.every((area) => Number.isFinite(area.stormTotal))
        ? +Math.max(...areas.map((area) => area.stormTotal)).toFixed(1)
        : null,
      ruralSnowfallBy9AmMax: +Math.max(
        0,
        ...areas.filter((area) => area.rural).map((area) => area.amounts[2]),
      ).toFixed(1),
      lowestForecastTemperatureF: Math.min(...areas.map((area) => area.low)),
      iceSignalPoints: areas.filter((area) => area.ice).map((area) => area.name),
      winterWordingPoints: areas.filter((area) => area.winter).map((area) => area.name),
      ruralRuleEffect: {
        scorePoints: Math.round(score - noRuralScore),
        probabilityWithoutRuralRule: estimate(scenarios(noRuralScore)),
      },
      areaInputs: areas.map((area) => ({
        name: area.name,
        rural: area.rural,
        snowBy9Am: area.amounts[2],
        lowF: area.low,
        ice: area.ice,
        winterWording: area.winter,
        priorEveningSnow: area.eveningSnow,
        stormTotalThrough9Am: area.stormTotal,
        exposureRisk: area.risk,
        issuedAt: area.issuedAt,
        gridAt: area.gridAt,
        retrievedAt: area.retrievedAt,
      })),
      assumptions: {
        areaBlend: "60% mean location risk + 40% highest location risk",
        scenarioClosures: rows.map(({ name, closure, weight }) => ({
          name,
          weight,
          conditionalProbability: closure,
        })),
      },
      contextOnly: [
        "MoDOT named and ArcGIS road reports",
        "Open-Meteo model guidance",
        "Station observations",
        "Neighboring district listings",
        "FHSD social and announcement feeds",
      ],
    };
    // Extend snow exposure without changing the published morning score.
    // Include freezing precipitation and snow wording when all points cover
    // the additional window. Report partial weather coverage explicitly.
    function extended(key, amount) {
      if (!areas.every((a) => Number.isFinite(amount(a)))) return null;
      const complete = areas.every((a) => a[key]);
      const risks = areas.map((a) => exposure({
        ...a,
        inches: amount(a),
        ice: a.ice || (complete && a[key].ice),
        winter: a.winter || (complete && a[key].winter),
      }));
      return estimate(scenarios(
        (risks.reduce((sum, v) => sum + v, 0) / risks.length) * 0.6 +
          Math.max(...risks) * 0.4,
      ));
    }
    const schoolDayTrial = extended("dismissal", (a) => a.amounts[3]);
    const stormTotalTrial = extended("evening", (a) => a.stormTotal);
    featureAudit.extendedWeather = Object.fromEntries(
      ["evening", "dismissal"].map((key) => [key, areas.every((a) => a[key])]),
    );
    const urban = areas.filter((x) => !x.rural);
    const challenge = estimate(
      scenarios(mean(urban.length ? urban : areas) * 0.65),
    );
    const counter = areas.every((x) => x.low > 32)
      ? "Above-freezing air may limit accumulation."
      : "Treatment and a shifted snow band could reduce impacts.";
    if (challenge > probability + 15 || !Number.isFinite(challenge))
      throw Error("Review failed • inconsistent sensitivity");
    return {
      targetDate,
      areas,
      scenarios: rows,
      probability,
      raw: rows.reduce((n, r) => n + (r.weight * r.closure) / 100, 0),
      challenge,
      schoolDayTrial,
      stormTotalTrial,
      featureAudit,
      counter,
      version: "2.0",
      confidence: "Experimental · calibration pending",
    };
  } catch (e) {
    return { targetDate, reason: e.message };
  }
}
