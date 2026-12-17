import { district } from "../districts.mjs";
import { exposure, scenarios } from "../model.mjs";
import { estimate } from "../engine.mjs";

const label =
  "Monte Carlo sensitivity only · scenario scores, not confidence bounds";
const runs = 10000;
let saved;
const valid = (x) =>
  Number.isFinite(x?.snow) &&
  x.snow >= 0 &&
  x.snow <= 100 &&
  Number.isFinite(x.low) &&
  x.low >= -90 &&
  x.low <= 140;
function validate(row, names) {
  if (
    !row ||
    row.error ||
    !Array.isArray(row.sites) ||
    row.sites.length !== names.length
  )
    return;
  const ordered = names.map((name) => row.sites.find((x) => x.place === name));
  if (ordered.every(valid))
    return ordered.map(({ snow, low }) => ({ snow, low }));
}
// All members share one pair and one weight per draw to preserve each
// model's joint temperature, accumulation and spatial relationships.
function draw(members, areas) {
  let seed = 0x20261214;
  const next = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const results = [],
    snow = [],
    counts = [0, 0, 0];
  for (let i = 0; i < runs; i++) {
    const a = Math.floor(next() * members.length);
    const b =
      (a + 1 + Math.floor(next() * (members.length - 1))) % members.length;
    const weight = next();
    let sum = 0,
      peak = 0,
      inchesAcrossSites = 0;
    for (let j = 0; j < areas.length; j++) {
      const left = members[a][j],
        right = members[b][j];
      const low = left.low * weight + right.low * (1 - weight);
      const inches = left.snow * weight + right.snow * (1 - weight);
      const { ice, winter, rural } = areas[j];
      const value = exposure({ low, inches, ice, winter, rural });
      inchesAcrossSites += inches;
      sum += value;
      peak = Math.max(peak, value);
    }
    const risk = (0.6 * sum) / areas.length + 0.4 * peak;
    counts[risk < 25 ? 0 : risk < 65 ? 1 : 2]++;
    results.push(estimate(scenarios(risk)));
    snow.push(inchesAcrossSites / areas.length);
  }
  const quantiles = (values) => {
    values.sort((a, b) => a - b);
    return Object.fromEntries(
      [10, 50, 90].map((p) => [
        "p" + p,
        +values[Math.ceil((p * values.length) / 100) - 1].toFixed(2),
      ]),
    );
  };
  return {
    ...quantiles(results),
    snow: quantiles(snow),
    bands: { low: counts[0], elevated: counts[1], high: counts[2] },
  };
}

export function sensitivity(state, now) {
  const f = state.forecast,
    g = state.guidance;
  const unavailable = (reason) => ({
    runs: 0,
    label,
    models: [],
    p10: null,
    p50: null,
    p90: null,
    reason,
  });
  const fresh = (time, minutes) =>
    now >= Date.parse(time) && now - Date.parse(time) < minutes * 60000;
  if (
    !f?.review ||
    state.outcome ||
    !["Live", "Partial"].includes(f.status) ||
    !fresh(state.checkedAt, 30)
  )
    return unavailable("Waiting for a current, reviewed pre-decision forecast");
  const names = district.locations.map(([name]) => name);
  const areas = names.map((name) => f.areas?.find((a) => a.name === name));
  const primary = areas.map((a) => ({ snow: a?.amounts?.[2], low: a?.low }));
  if (!primary.every(valid)) return unavailable("Incomplete NWS inputs");
  if (
    !g ||
    g.day !== f.targetDate ||
    !fresh(g.checked, 60) ||
    !Array.isArray(g.rows)
  )
    return unavailable("No fresh same-date guidance");
  const models = ["NWS"],
    members = [primary];
  for (const row of g.rows) {
    const values = validate(row, names);
    if (values && row.name && !models.includes(row.name)) {
      models.push(row.name);
      members.push(values);
    }
  }
  if (members.length < 3)
    return unavailable("Two complete numerical forecasts required");
  const flags = areas.map(({ rural, winter, ice }) => ({ rural, winter, ice }));
  const key = JSON.stringify([f.targetDate, flags, models, members]);
  if (saved?.key !== key) saved = { key, result: draw(members, flags) };
  return {
    label,
    runs,
    models,
    checked: g.checked,
    ...structuredClone(saved.result),
  };
}
