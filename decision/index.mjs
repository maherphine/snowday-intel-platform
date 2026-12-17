import { district } from "../districts.mjs";
import { leadership as tenure } from "../leadership.mjs";
import { horizons, local } from "../historical/archive.mjs";
import { pool } from "./pooling.mjs";

const HOUR = 3600000;
const pct = (p) => (Number.isFinite(p) ? Math.round(p * 1000) / 10 : null);
const validDay = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s);
const stamp = (t) =>
  typeof t === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(t) ? Date.parse(t) : NaN;
const count = (rows) => rows.reduce((n, r) => n + r.y, 0);
const winter = (day) =>
  Number(day.slice(0, 4)) - Number(Number(day.slice(5, 7)) < 7);
const known = (r) =>
  r.status === "AMI" || r.status === "Closed"
    ? r.weather === true
      ? 1
      : null
    : ["Open", "Delayed", "Early release"].includes(r.status)
      ? 0
      : null;
const windows = [
  ["3–9 PM prior day", -9, -3],
  ["9 PM–midnight", -3, 0],
  ["Midnight–5 AM", 0, 5],
  ["5–9 AM", 5, 9],
];
const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: district.zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
function relativeHours(t, day) {
  const f = Object.fromEntries(
    fmt.formatToParts(t).map((x) => [x.type, x.value]),
  );
  return (
    (Date.parse(
      f.year +
        "-" +
        f.month +
        "-" +
        f.day +
        "T" +
        f.hour +
        ":" +
        f.minute +
        ":" +
        f.second +
        "Z",
    ) -
      Date.parse(day)) /
    HOUR
  );
}

// Reject ambiguous final labels and unknown decision clocks. A retrospective
// correction never makes the superseded first announcement a valid predictor.
function select(rows, day, now, relative, scope) {
  const rejected = {};
  const today = Number.isFinite(now) ? fmt.format(now).slice(0, 10) : "";
  const omit = (k) => (rejected[k] = (rejected[k] || 0) + 1);
  const groups = new Map();
  for (const r of rows) {
    if (
      !r ||
      !validDay(r.day) ||
      typeof r.district !== "string" ||
      !r.district.trim()
    ) {
      omit("invalid");
      continue;
    }
    if (r.day >= day || r.day >= today) {
      omit("future");
      continue;
    }
    if (
      r.verified === false ||
      r.scheduled === false ||
      r.retracted ||
      (r.confirmedAt != null && !(stamp(r.confirmedAt) <= now))
    ) {
      omit("unverified");
      continue;
    }
    if (r.eligible === false && r.verified !== true) {
      omit("ineligible");
      continue;
    }
    const key = r.district + "\0" + r.day;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const observed = [],
    timed = [],
    weather = [];
  for (const records of groups.values()) {
    const { district: name, day: d } = records[0];
    const coherent = records.filter(
      (r) =>
        known(r) !== null &&
        (r.y == null || r.y === known(r)) &&
        (!r.reason || r.verified === true) &&
        (r.verified === true || (r.horizon && r.y != null)),
    );
    if (!coherent.length) {
      omit("unknown");
      continue;
    }
    const codes = new Set(coherent.map((r) => r.status));
    if (
      codes.size !== 1 ||
      records.some(
        (r) =>
          r.correction ||
          r.reversal ||
          r.superseded ||
          r.reversed ||
          (r.originalStatus && r.originalStatus !== r.status),
      )
    ) {
      omit("conflictingOrReversed");
      continue;
    }
    const term = tenure(d, name)?.termId ?? null;
    const event = { district: name, day: d, y: known(coherent[0]), term };
    observed.push(event);
    const eligible = coherent.filter(
      (r) =>
        !r.reason &&
        r.eligible !== false &&
        (r.verified === true || r.horizon) &&
        stamp(
          r.horizon || Object.hasOwn(r, "earliest")
            ? r.earliest
            : r.announcedAt,
        ) <= now,
    );
    if (!eligible.length) {
      omit("missingVerifiedTime");
      continue;
    }
    const announcements = records
      .flatMap((r) => [stamp(r.earliest), stamp(r.announcedAt)])
      .filter(Number.isFinite);
    const first = Math.min(...announcements);
    if (announcements.some((t) => t !== first)) {
      omit("revisedTime");
      continue;
    }
    const at = relativeHours(first, d);
    if (at <= Math.max(relative, -9) || at > 24) {
      omit("outsideRiskSet");
      continue;
    }
    timed.push({ ...event, at });
    const choices = eligible.filter(
      (r) =>
        r.horizon === scope &&
        ["ndfd-proxy", "live-v2"].includes(r.mode) &&
        Number.isFinite(r.v2) &&
        r.v2 > 0 &&
        r.v2 < 1 &&
        stamp(r.cutoff) < first &&
        stamp(r.cutoff) === local(d, horizons[scope]) &&
        (r.availableAt == null || stamp(r.availableAt) <= stamp(r.cutoff)) &&
        (r.issuedAt == null || stamp(r.issuedAt) <= stamp(r.cutoff)),
    );
    for (const mode of ["live-v2", "ndfd-proxy"]) {
      const selected = choices.filter((r) => r.mode === mode);
      if (!selected.length) continue;
      if (new Set(selected.map((r) => r.v2)).size > 1) {
        omit("conflictingForecast");
        continue;
      }
      weather.push({ ...event, mode, base: selected[0].v2 });
    }
  }
  return { weather, timed, observed, rejected };
}

function gate(rows) {
  if (rows.length < 20 || count(rows) < 5 || rows.length - count(rows) < 5)
    return "Need 20 days including at least five verified outcomes per class";
  const seasons = new Set(rows.map((r) => winter(r.day)));
  if (seasons.size < 2) return "Need two winters";
  const blocks = new Set(
    rows
      .filter((r) => r.y)
      .map((r) => Math.floor((Date.parse(r.day) - 4 * 86400000) / 604800000)),
  );
  if (blocks.size < 4) return "Need disruptions across four distinct weeks";
  return null;
}
function termGate(rows, term) {
  const group = term ? rows.filter((r) => r.term === term) : [];
  const reason = !term
    ? "No verified term"
    : group.length < 12 || count(group) < 3 || group.length - count(group) < 3
      ? "Need 12 days and three examples per class within this tenure"
      : null;
  return { reason, days: group.length, events: count(group) };
}

// Discrete competing risks. Open/delayed/early-release announcements consume
// risk mass too. A first announcement after 9 AM is right censored at 9.
function timing(rows, name, relative, blocked) {
  const self = rows.filter((r) => r.district === name);
  const reason = blocked || gate(self);
  let survival = 1,
    remaining = 0;
  const result = windows.map(([label, a, b]) => {
    const from = Math.max(a, relative);
    const expired = from >= b;
    const risk = rows.filter((r) => r.at >= from);
    const n = risk.filter((r) => r.district === name).length;
    const events = risk.filter((r) => r.at < b);
    const closures = events.filter((r) => r.district === name && r.y).length;
    const data = {
      label,
      expired,
      atRisk: expired ? 0 : n,
      events: expired ? 0 : closures,
      probability: null,
      survival: null,
      hazard: null,
    };
    if (expired || reason) return data;
    if (n < 5 || survival === null) {
      survival = null;
      return { ...data, reason: "Insufficient remaining district cases" };
    }
    // Continuation-ratio model. The first branch is a closure, the second
    // branch a competing announcement conditional on no closure in this bin.
    const closureHazard = pool(
      risk.map((r) => ({
        ...r,
        term: null,
        base: 0.125,
        y: Number(r.at < b && r.y),
      })),
    )(name, 0.125).mean;
    const others = risk.filter((r) => !(r.at < b && r.y));
    const alternate = pool(
      others.map((r) => ({ ...r, term: null, base: 0.2, y: Number(r.at < b) })),
    )(name, 0.2)?.mean;
    if (alternate === undefined) {
      survival = null;
      return { ...data, reason: "No local competing risk sample" };
    }
    const hazard = closureHazard + (1 - closureHazard) * alternate;
    const probability = survival * closureHazard;
    remaining += probability;
    survival *= 1 - hazard;
    return {
      ...data,
      probability: pct(probability),
      survival: pct(survival),
      hazard: pct(hazard),
      closureHazard: pct(closureHazard),
    };
  });
  return {
    windows: result,
    events: count(self),
    days: self.length,
    reason: reason || (survival === null ? "Sparse later windows" : null),
    probability: reason || survival === null ? null : pct(remaining),
  };
}

export function decision(rows = [], state = {}, nowMs = Date.now()) {
  const f = state.forecast ?? {};
  const name = state.district?.name ?? district.name;
  const target = f.targetDate;
  const valid = validDay(target) && Number.isFinite(nowMs);
  const relative = valid ? relativeHours(nowMs, target) : Infinity;
  const scope = Object.keys(horizons)
    .filter((k) => horizons[k] <= relative)
    .at(-1);
  const blocked = !valid
    ? "Invalid school date or clock"
    : state.outcome || f.status === "Frozen"
      ? "Decision already recorded"
      : relative < -9 || relative >= 9
        ? "Outside prior 3 PM through 9 AM Central"
        : null;
  const roster =
    valid && Array.isArray(rows)
      ? rows.filter((r) => r?.tier !== "regional" || r.district === name)
      : [];
  const { weather, timed, observed, rejected } = select(
    roster,
    target,
    nowMs,
    relative,
    scope,
  );
  const options = ["live-v2", "ndfd-proxy"].map((mode) => {
    const data = weather.filter((r) => r.mode === mode);
    const local = data.filter((r) => r.district === name);
    return { mode, data, local, reason: gate(local) };
  });
  const chosen =
    options.find((o) => !o.reason) ||
    options.sort((a, b) => b.local.length - a.local.length)[0];
  const { data, local: training, mode } = chosen;
  const current = valid ? tenure(target, name) : null;
  const term = current?.termId ?? null;
  const termInfo = termGate(training, term);
  const baseline =
    Number.isFinite(f.probability) && f.probability > 0 && f.probability < 100
      ? f.probability / 100
      : null;
  const reason =
    blocked ||
    (!baseline ||
    f.status !== "Live" ||
    !["2.0", "2.1"].includes(f.version) ||
    (f.runAt && !(stamp(f.runAt) <= nowMs))
      ? "No fresh comparable v2 forecast"
      : null) ||
    chosen.reason;
  const score = data.length && baseline && !blocked ? pool(data) : null;
  const fit = reason
    ? null
    : score(name, baseline, termInfo.reason ? null : term);
  const comparisons = [
    ...new Set([name, ...observed.map((r) => r.district)]),
  ].map((d) => {
    const all = observed.filter((r) => r.district === d);
    const train = data.filter((r) => r.district === d);
    const qualified = !reason && !gate(train);
    return {
      district: d,
      days: all.length,
      events: count(all),
      timedDays: timed.filter((r) => r.district === d).length,
      matchedDays: train.length,
      probability: qualified ? pct(score(d, baseline).mean) : null,
    };
  });
  return {
    researchOnly: true,
    warning:
      "Public notices can oversample disruptions. A leadership association does not establish who made a decision.",
    version: "decision-1",
    eligible: !!fit,
    reason,
    mode,
    horizon: scope ?? null,
    targetDate: target ?? null,
    days: training.length,
    events: count(training),
    probability: pct(fit?.mean),
    interval: fit ? [pct(fit.lower), pct(fit.upper)] : null,
    baseline: pct(baseline),
    districtOnly: pct(fit?.districtOnly),
    leadership: {
      ...current,
      ...termInfo,
      reason: reason || termInfo.reason,
      effect: fit ? pct(fit.mean - fit.districtOnly) : null,
    },
    timing: timing(timed, name, relative, blocked),
    comparisons,
    rejected,
  };
}
