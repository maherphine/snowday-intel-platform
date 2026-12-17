import { district } from "../districts.mjs";
import { eligibleForecast } from "./targets.mjs";
import { calibration } from "./calibration.mjs";
import { hash, replayRows } from "./archive.mjs";
const season = (day) => +day.slice(0, 4) - Number(+day.slice(5, 7) < 7);
const mean = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
const logit = (z) => 1 / (1 + Math.exp(-Math.max(-25, Math.min(z, 25))));
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const eventKey = (row) => row.eventId || row.day;
function eventWeights(rows) {
  const counts = new Map();
  for (const row of rows) counts.set(eventKey(row), (counts.get(eventKey(row)) || 0) + 1);
  return rows.map((row) => 1 / counts.get(eventKey(row)));
}
function eventClassCounts(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = eventKey(row), values = groups.get(key) || [];
    values.push(row.y);
    groups.set(key, values);
  }
  let positives = 0, negatives = 0;
  for (const values of groups.values()) {
    if (values.includes(1)) positives++;
    else if (values.every((value) => value === 0)) negatives++;
  }
  return { total: groups.size, positives, negatives };
}
const weightedMean = (values, weights) =>
  values.reduce((sum, value, i) => sum + value * weights[i], 0) /
  weights.reduce((sum, weight) => sum + weight, 0);
export function design(train, fields, sampleWeights = eventWeights(train)) {
  const weightTotal = sampleWeights.reduce((sum, value) => sum + value, 0);
  const center = fields.map((k) =>
    weightedMean(train.map((r) => r[k]), sampleWeights),
  );
  const scale = fields.map(
    (k, i) =>
      Math.sqrt(
        weightedMean(train.map((r) => (r[k] - center[i]) ** 2), sampleWeights),
      ) || 1,
  );
  const transform = (r) => [
    1,
    ...fields.map((k, i) => (r[k] - center[i]) / scale[i]),
  ];
  const x = train.map(transform);
  const weightsY = sampleWeights.map((weight) => weight / weightTotal);
  const weights = Array(fields.length + 1).fill(0);
  for (let iteration = 0; iteration < 600; iteration++) {
    const errors = x.map((row, i) => logit(dot(row, weights)) - train[i].y);
    const grad = weights.map(
      (w, j) =>
        errors.reduce((sum, e, i) => sum + e * x[i][j] * weightsY[i], 0) +
        (j ? 0.08 * w : 0),
    );
    grad.forEach((v, j) => (weights[j] -= 0.15 * v));
  }
  return {
    artifact: { fields, weights, center, scale },
    score: (r) => logit(dot(transform(r), weights)),
  };
}
const loss = (r, k) => (r[k] - r.y) ** 2;
export function metrics(rows, key) {
  const eventRows = new Map();
  for (const row of rows) {
    const group = eventRows.get(eventKey(row)) || [];
    group.push(row);
    eventRows.set(eventKey(row), group);
  }
  const weights = rows.map((row) => 1 / eventRows.get(eventKey(row)).length);
  const weighted = (values) => weightedMean(values, weights);
  const positives = rows.filter((r) => r.y === 1);
  const bins = Array.from({ length: 5 }, (_, i) => {
    const band = rows.filter((r) => Math.min(4, Math.floor(r[key] * 5)) === i);
    const bandWeights = band.map((row) => 1 / eventRows.get(eventKey(row)).length);
    return {
      from: i / 5,
      n: band.length,
      events: new Set(band.map(eventKey)).size,
      forecast: band.length ? weightedMean(band.map((r) => r[key]), bandWeights) : null,
      actual: band.length ? weightedMean(band.map((r) => r.y), bandWeights) : null,
    };
  });
  return {
    n: rows.length,
    events: eventRows.size,
    positives: positives.length,
    brier: rows.length ? weighted(rows.map((r) => loss(r, key))) : null,
    logLoss: rows.length
      ? weighted(rows.map((r) => -Math.log(Math.max(1e-10, r.y ? r[key] : 1 - r[key]))))
      : null,
    misses: positives.filter((r) => r[key] < 0.5).length,
    falseAlarms: rows.filter((r) => !r.y && r[key] >= 0.5).length,
    bins,
  };
}
function interval(rows, baseline) {
  // Paired bootstrap keeps all decisions within a weather episode together.
  const groups = Object.values(Object.groupBy(rows, eventKey)).map((group) =>
    mean(group.map((r) => loss(r, "candidate") - loss(r, baseline))),
  );
  if (groups.length < 2) return null;
  let seed = 4007;
  const pick = () =>
    groups[
      Math.floor(
        ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) *
          groups.length,
      )
    ];
  const values = Array.from({ length: 1000 }, () =>
    Array.from({ length: groups.length }, () => pick()).reduce(
      (sum, value) => sum + value,
      0,
    ) / groups.length,
  ).sort((a, b) => a - b);
  return { blocks: groups.length, lower: values[24], upper: values[974] };
}
function priorDecision(row, history) {
  const cutoff = Date.parse(row.cutoff || row.featureRecord?.cutoffAt);
  if (!Number.isFinite(cutoff)) return null;
  return history
    .filter((candidate) => {
      const earliest = Date.parse(candidate.earliest || candidate.featureRecord?.label?.announcement?.earliestAt);
      return (
        candidate.y !== undefined &&
        [0, 1].includes(candidate.y) &&
        // Event groups use retrospective labels and cannot select predictors.
        candidate.day < row.day &&
        Number.isFinite(earliest) &&
        earliest >= cutoff - 72 * 3600000 && earliest <= cutoff
      );
    })
    .sort((a, b) => b.day.localeCompare(a.day))[0] || null;
}
function baselineRows(rows, history, baseRate) {
  return rows.map((row) => {
    const prior = priorDecision(row, history);
    return {
      ...row,
      base: baseRate,
      persistence: prior ? prior.y : baseRate,
      twoInchesOrIce: row.snow >= 2 || row.ice >= 0.5 ? 1 : 0,
    };
  });
}
// Fit a regularized log-odds offset per tenure on earlier winters only.
// An unseen or unknown tenure inherits the full district model.
function termOffsets(train, score) {
  const weights = eventWeights(train);
  const groups = Object.groupBy(
    train.map((r, i) => ({ ...r, weight: weights[i] })).filter((r) => r.leadership?.termId),
    (r) => r.leadership.termId,
  );
  return Object.fromEntries(
    Object.entries(groups).map(([id, rows]) => {
      let offset = 0;
      for (let step = 0; step < 12; step++) {
        let gradient = -5 * offset,
          curvature = 5;
        for (const r of rows) {
          const p = score(r);
          const adjusted = logit(Math.log(p / (1 - p)) + offset);
          gradient += r.weight * (r.y - adjusted);
          curvature += r.weight * adjusted * (1 - adjusted);
        }
        offset += gradient / curvature;
      }
      return [id, { offset, count: rows.length }];
    }),
  );
}
function runFold(rows, testSeason, fields, complete, leadership) {
  const test = rows.filter((r) => season(r.day) === testSeason);
  const excluded = new Set(test.map(eventKey));
  const train = rows.filter((r) => season(r.day) < testSeason && !excluded.has(eventKey(r)));
  const classes = eventClassCounts(train);
  const n = train.filter((r) => r.y).length;
  if (classes.positives < 10 || classes.negatives < 10 || !test.length)
    return {
      testSeason,
      reason:
        "Need at least 10 independent positive and negative storm/control events in earlier winters and a later test set",
      train: train.length,
      positives: n,
      trainingEvents: classes,
      test: test.length,
      testEvents: eventClassCounts(test),
    };
  const model = design(train, fields);
  const offsets = leadership ? termOffsets(train, model.score) : {};
  if (leadership) model.artifact.terms = offsets;
  function adjusted(r) {
    const p = model.score(r);
    const term = offsets[r.leadership?.termId];
    return term ? logit(Math.log(p / (1 - p)) + term.offset) : p;
  }
  const baseRate = weightedMean(train.map((r) => r.y), eventWeights(train));
  const predictions = baselineRows(test, rows, baseRate).map((r) => ({
    id: r.id,
    eventId: eventKey(r),
    day: r.day,
    y: r.y,
    v2: r.v2,
    base: r.base,
    persistence: r.persistence,
    twoInchesOrIce: r.twoInchesOrIce,
    termId: r.leadership?.termId ?? null,
    districtOnly: model.score(r),
    candidate: adjusted(r),
    storm: r.ice || r.snow > 0,
    leadHours: (Date.parse(r.earliest) - Date.parse(r.cutoff)) / 3600000,
  }));
  const compare = (sample) =>
    Object.fromEntries(
      ["base", "persistence", "twoInchesOrIce", "v2", "districtOnly", "candidate"].map((k) => [
        k,
        metrics(sample, k),
      ]),
    );
  const scores = compare(predictions);
  const trainPredictions = baselineRows(train, train, baseRate);
  const trainScores = Object.fromEntries(
    ["base", "persistence", "twoInchesOrIce", "v2"].map((key) => [
      key,
      metrics(trainPredictions, key),
    ]),
  );
  const baseline = ["base", "persistence", "twoInchesOrIce", "v2"].reduce(
    (best, key) => trainScores[key].brier < trainScores[best].brier ? key : best,
    "base",
  );
  return {
    testSeason,
    train: train.length,
    trainingEvents: classes,
    coverage: test.length / complete,
    trainingManifest: hash(train.map((r) => r.id)),
    artifact: model.artifact,
    modelHash: hash(model.artifact),
    scores,
    storm: compare(predictions.filter((p) => p.storm)),
    baseline,
    delta95: interval(predictions, baseline),
    leadershipDelta95: leadership
      ? interval(predictions, "districtOnly")
      : null,
    predictions,
  };
}
export function evaluate(
  rows,
  horizon = "21:00",
  mode = "ndfd-proxy",
  variant = "weather",
) {
  const fields =
    variant === "dismissal"
      ? ["schoolDaySnow", "ruralSchoolDaySnow", "low", "ice"]
      : variant === "storm-window"
        ? ["stormSnow", "ruralStormSnow", "low", "ice"]
        : ["snow", "ruralSnow", "low", "ice"];
  if (variant === "multi-model")
    fields.push("modelSnow", "modelSnowSpread", "modelLow", "modelLowSpread");
  if (variant === "observations") fields.push("observedLow");
  if (variant === "roads") fields.push("road");
  if (variant === "neighbors") fields.push("neighbor");
  if (
    !["weather", "dismissal", "storm-window", "multi-model", "observations", "roads", "neighbors", "leadership"].includes(variant)
  )
    throw Error("Unknown variant");
  const scope = rows.filter((r) => r.horizon === horizon);
  const good = scope.filter(
    (r) =>
      eligibleForecast(r) &&
      r.mode === mode &&
      fields.every((k) => Number.isFinite(r[k])),
  );
  const winters = [...new Set(good.map((r) => season(r.day)))].sort();
  const overallEvents = eventClassCounts(good);
  const folds = winters
    .slice(1)
    .map((w) =>
      runFold(
        good,
        w,
        fields,
        scope.filter((r) => season(r.day) === w).length,
        variant === "leadership",
      ),
    );
  const scored = folds.filter((fold) => fold.scores);
  const improvedFolds = scored.filter((fold) =>
    fold.scores.candidate.brier < fold.scores[fold.baseline].brier,
  ).length;
  const gate = {
    eligibleEvents: overallEvents.total,
    positiveEvents: overallEvents.positives,
    negativeEvents: overallEvents.negatives,
    scoredHeldoutWinters: scored.length,
    improvedHeldoutWinters: improvedFolds,
    minimumEvents: 30,
    minimumEventsPerClass: 10,
    minimumImprovingHeldoutWinters: 2,
    passed:
      overallEvents.total >= 30 &&
      overallEvents.positives >= 10 &&
      overallEvents.negatives >= 10 &&
      scored.length >= 2 &&
      improvedFolds >= 2,
    automaticPromotion: false,
  };
  return {
    version: "offline-ridge-4",
    threshold: 0.5,
    ready: gate.passed,
    promotionGate: gate,
    reason: gate.passed
      ? "Meets the evidence gate for a human-held promotion review; automatic promotion remains disabled."
      : "Shadow only. Need 30 independent events, 10 events per class and two improving held-out winters.",
    horizon,
    mode,
    variant,
    eligible: good.length,
    scheduled: scope.length,
    byWinter: winters.map((w) => ({
      season: w,
      n: good.filter((r) => season(r.day) === w).length,
    })),
    folds,
  };
}
export function benchmark(db) {
  const rows = replayRows(db);
  const reports = ["15:00", "21:00", "04:30"].flatMap((slot) =>
    ["ndfd-proxy", "live-v2"].flatMap((mode) =>
      [
        "weather",
        "dismissal",
        "storm-window",
        "multi-model",
        "observations",
        "roads",
        "neighbors",
        "leadership",
      ].map((v) =>
        evaluate(rows, slot, mode, v),
      ),
    ),
  );
  const manifest = {
    scope: hash(rows),
    target: rows[0]?.featureRecord?.target || null,
    evaluationUnit: "storm event; repeated school dates are weighted and bootstrapped together",
    reports,
    calibration: calibration(rows),
  };
  db.prepare(
    "INSERT INTO evaluations(district,time,checksum,report) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
  ).run(
    district.name,
    new Date().toISOString(),
    hash(manifest),
    JSON.stringify(manifest),
  );
  return reports;
}
