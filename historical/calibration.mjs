import { eligibleForecast } from "./targets.mjs";
// Regularized logistic recalibration of the frozen baseline. Prior is identity.
const eventKey = (row) => row.eventId || row.day;
function eventCounts(rows) {
  const events = new Map();
  for (const row of rows) {
    const key = eventKey(row), values = events.get(key) || [];
    values.push(row.y);
    events.set(key, values);
  }
  let positive = 0, negative = 0;
  for (const values of events.values()) {
    if (values.includes(1)) positive++;
    else if (values.every((value) => value === 0)) negative++;
  }
  return { total: events.size, positive, negative };
}
export function fit(train) {
  const classes = eventCounts(train);
  const positives = train.filter((r) => r.y === 1).length;
  if (classes.positive < 10 || classes.negative < 10) return null;
  const counts = new Map();
  for (const row of train)
    counts.set(eventKey(row), (counts.get(eventKey(row)) || 0) + 1);
  const sampleWeights = train.map((row) => 1 / counts.get(eventKey(row)));
  const totalWeight = sampleWeights.reduce((sum, weight) => sum + weight, 0);
  const x = (p) => Math.log(Math.max(0.001, p) / Math.max(0.001, 1 - p));
  let a = 0,
    b = 1;
  const predict = (p) => 1 / (1 + Math.exp(-a - b * x(p)));
  for (let i = 0; i < 50; i++) {
    let da = -4 * a,
      db = -4 * (b - 1),
      aa = 4,
      ab = 0,
      bb = 4;
    for (const [i, { v2, y }] of train.entries()) {
      const z = x(v2),
        p = predict(v2),
        sample = sampleWeights[i] / totalWeight,
        w = p * (1 - p) * sample;
      da += (y - p) * sample;
      db += (y - p) * z * sample;
      aa += w;
      ab += w * z;
      bb += w * z * z;
    }
    const det = aa * bb - ab * ab;
    a += (da * bb - db * ab) / det;
    b = Math.max(0, b + (db * aa - da * ab) / det);
  }
  return { a, b, predict };
}
export function calibration(rows) {
  return ["21:00", "04:30"].flatMap((horizon) =>
    ["ndfd-proxy", "live-v2"].map((mode) => {
      const scope = rows.filter(
        (r) =>
          r.horizon === horizon &&
          r.mode === mode &&
          [0, 1].includes(r.y) &&
          Number.isFinite(r.v2) &&
          r.v2 >= 0 &&
          r.v2 <= 1,
      );
      const eligible = scope.filter(eligibleForecast);
      const winter = (r) =>
        Number(r.day.slice(0, 4)) - Number(+r.day.slice(5, 7) < 7);
      const tested = [],
        folds = [];
      for (const year of new Set(eligible.map(winter))) {
        const test = eligible.filter((r) => winter(r) === year);
        const excluded = new Set(test.map(eventKey));
        const train = eligible.filter((r) => winter(r) < year && !excluded.has(eventKey(r)));
        const model = fit(train);
        if (!model) continue;
        folds.push({
          year,
          train: train.length,
          n: test.length,
          intercept: model.a,
          slope: model.b,
        });
        for (const r of test) tested.push({ ...r, p: model.predict(r.v2) });
      }
      const brier = (k) => {
        if (!tested.length) return null;
        const counts = new Map();
        for (const row of tested)
          counts.set(eventKey(row), (counts.get(eventKey(row)) || 0) + 1);
        const weights = tested.map((row) => 1 / counts.get(eventKey(row)));
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        return tested.reduce(
          (sum, row, i) => sum + weights[i] * (row[k] - row.y) ** 2,
          0,
        ) / total;
      };
      return {
        horizon,
        mode,
        matched: scope.length,
        eligible: eligible.length,
        eligibleEvents: eventCounts(eligible).total,
        positiveEvents: eventCounts(eligible).positive,
        negativeEvents: eventCounts(eligible).negative,
        tested: tested.length,
        positive: eligible.filter((r) => r.y === 1).length,
        folds,
        baseline: brier("v2"),
        adjusted: brier("p"),
        promoted: false,
      };
    }),
  );
}
