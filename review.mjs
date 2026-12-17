import { exposure, scenarios } from "./model.mjs";
import { estimate } from "./engine.mjs";

function blend(risks) {
  const score =
    (risks.reduce((a, b) => a + b, 0) / risks.length) * 0.6 +
    Math.max(...risks) * 0.4;
  return estimate(scenarios(score));
}
export function roadScenario(f, roads, now) {
  const segments = roads?.segments || [];
  const usable = segments.filter((s) => {
    const t = Date.parse(s.observedAt);
    return (
      now >= t &&
      now - t < 7200000 &&
      !s.stale &&
      (!s.expiresAt || Date.parse(s.expiresAt) > now)
    );
  });
  const effects = usable
    .map(
      (s) =>
        ({
          clear: -6,
          "mostly clear": -2,
          partial: 6,
          "partly covered": 6,
          covered: 12,
          closed: 18,
        })[s.condition] ?? null,
    )
    .filter(Number.isFinite);
  if (!effects.length) return null;
  const effect = Math.max(...effects);
  return {
    probability: blend(
      f.areas.map((a) => Math.max(0, Math.min(100, a.risk + effect))),
    ),
    count: effects.length,
    effect,
  };
}
export function review(f) {
  if (f.reason) return f;
  try {
    const a = f.areas;
    if (
      !a.length ||
      a.some(
        (x) =>
          !x.grid ||
          !x.source ||
          !Number.isFinite(x.low) ||
          x.low < -90 ||
          x.low > 140 ||
          !Number.isFinite(x.risk) ||
          x.risk < 0 ||
          x.risk > 100 ||
          !Number.isFinite(x.amounts[2]) ||
          x.amounts[2] < 0 ||
          x.amounts[2] > 100,
      )
    )
      throw Error("Invalid weather or missing provenance");
    if (
      estimate(f.scenarios) !== f.probability ||
      !Number.isFinite(f.raw) ||
      !Number.isFinite(f.challenge) ||
      (f.schoolDayTrial !== null && f.schoolDayTrial !== undefined &&
        (!Number.isFinite(f.schoolDayTrial) || f.schoolDayTrial < 0 || f.schoolDayTrial > 100)) ||
      (f.stormTotalTrial !== null && f.stormTotalTrial !== undefined &&
        (!Number.isFinite(f.stormTotalTrial) || f.stormTotalTrial < 0 || f.stormTotalTrial > 100))
    )
      throw Error("Inconsistent probability");
    const tweak = (temp = 0, scale = 1) =>
      blend(
        a.map((x) =>
          exposure({ ...x, low: x.low + temp, inches: x.amounts[2] * scale }),
        ),
      );
    const omitted = a.map((_, i) =>
      blend(a.filter((_, k) => k !== i).map((x) => x.risk)),
    );
    const trials = {
      "Weaker storm": f.challenge,
      "Warmer by 2°F": tweak(2),
      "Colder by 2°F": tweak(-2),
      "Half the snow": tweak(0, 0.5),
      "Treated roads": blend(a.map((x) => x.risk * 0.8)),
      "Untreated roads": blend(a.map((x) => Math.min(100, x.risk * 1.15))),
      "Drop one point (low)": Math.min(...omitted),
      "Drop one point (high)": Math.max(...omitted),
    };
    for (const [key, name] of [
      ["early", "Two hours earlier"],
      ["late", "Two hours later"],
    ]) {
      if (a.every((x) => Number.isFinite(x[key])))
        trials[name] = blend(a.map((x) => exposure({ ...x, inches: x[key] })));
    }
    if (Number.isFinite(f.stormTotalTrial))
      trials["Prior evening + overnight storm total"] = f.stormTotalTrial;
    if (Number.isFinite(f.schoolDayTrial))
      trials["Through dismissal"] = f.schoolDayTrial;
    const wider = [
      ["Evening + morning", f.stormTotalTrial],
      ["Through 4 PM", f.schoolDayTrial],
    ].filter(([, v]) => Number.isFinite(v) && v >= f.probability + 15)
      .sort((a, b) => b[1] - a[1])[0];
    const values = [...Object.values(trials), f.probability];
    if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 100))
      throw Error("Invalid stress test");
    return {
      ...f,
      version: "2.1",
      review: {
        trials,
        windowWarning: wider ? wider[0] + " trial " + wider[1] + "%" : null,
        min: Math.min(...values),
        max: Math.max(...values),
        sensitive: values.some((v) => Math.abs(v - f.probability) >= 15),
      },
    };
  } catch (e) {
    return { targetDate: f.targetDate, reason: "Review failed • " + e.message };
  }
}
