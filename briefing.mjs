import { announcementTiming } from "./historical/targets.mjs";
// Deterministic, plain-text summaries. Render as text, never as HTML.
const percent = (p) => Number.isFinite(p) && p >= 0 && p <= 100;
const labels = ["Open", "Delayed", "Early release", "AMI", "Closed"];
const conditions = [
  "clear",
  "mostly clear",
  "partly covered",
  "covered",
  "closed",
];

function roadLine(roads, now) {
  const usable = (roads?.segments || []).filter(
    (r) =>
      !r.stale &&
      conditions.includes(r.condition) &&
      Date.parse(r.observedAt) <= now &&
      Date.parse(r.expiresAt) > now,
  );
  const worst = usable.sort(
    (a, b) => conditions.indexOf(b.condition) - conditions.indexOf(a.condition),
  )[0];
  return !roads?.error && worst
    ? `${worst.name} reported ${worst.condition}.`
    : "No fresh road reports.";
}

function weatherLine(areas) {
  const candidates = (areas || []).filter(
    (a) =>
      Number.isFinite(a.risk) &&
      Number.isFinite(a.low) &&
      Number.isFinite(a.amounts?.[2]),
  );
  const peak = candidates.sort((a, b) => b.risk - a.risk)[0];
  if (!peak) return "";
  return `${peak.name} forecast: ${peak.amounts[2]}″ by 9 AM, low ${peak.low}°F${peak.ice ? ", ice possible" : ""}.`;
}

function challengeLine(f) {
  if (!percent(f.probability)) return "";
  const trials = Object.entries(
    f.review?.trials || { "Weaker storm": f.challenge },
  )
    .filter(([, p]) => percent(p))
    .sort(
      ([, a], [, b]) =>
        Math.abs(b - f.probability) - Math.abs(a - f.probability),
    );
  const trial = trials[0];
  if (!trial) return "";
  return trial[1] === f.probability
    ? "Stress tests unchanged."
    : `Stress test • ${trial[0].toLowerCase()} gives ${trial[1]}%.`;
}

export function briefing(state, now = Date.now()) {
  const f = state.forecast || {};
  const outcome = state.outcome?.outcome;
  if (labels.includes(outcome)) {
    return `Recorded decision • ${outcome}. Forecast frozen. Verify official district instructions.`;
  }
  const road = roadLine(state.roads, now);
  if (f.status === "Stale")
    return `Last estimate only. Awaiting fresh evidence. ${road}`;
  if (f.status === "Waiting" || !percent(f.probability))
    return `Awaiting a reviewed forecast. ${road}`;
  return [
    f.status === "Partial" ? "Partial data." : "",
    weatherLine(f.areas),
    road,
    challengeLine(f),
  ]
    .filter(Boolean)
    .join(" ");
}

export function postEvent(historyRows) {
  const grouped = new Map();
  for (const r of historyRows) {
    const day = r.day || r.targetDate;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(day) ||
      (r.targetDate && r.targetDate !== day) ||
      !["prediction", "outcome"].includes(r.kind)
    )
      continue;
    if (!grouped.has(day)) grouped.set(day, []);
    grouped.get(day).push(r);
  }
  const reports = [];
  for (const [day, rows] of grouped) {
    const decisions = rows
      .filter((r) => r.kind === "outcome")
      .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    const final = decisions[0];
    if (!final || !labels.includes(final.outcome)) continue;
    const cutoff = Math.min(
      ...decisions.map((d) =>
        Math.min(Date.parse(d.announcedAt), Date.parse(d.time)),
      ),
    );
    const run = rows
      .filter(
        (r) =>
          r.kind === "prediction" &&
          percent(r.probability) &&
          Date.parse(r.time || r.runAt) < cutoff,
      )
      .sort(
        (a, b) => Date.parse(b.time || b.runAt) - Date.parse(a.time || a.runAt),
      )[0];
    const parts = [`Recorded • ${final.outcome}.`];
    if (!Number.isFinite(cutoff) || !final.verified ||
        !announcementTiming(final,null,new Date(cutoff).toISOString()).verified ||
        decisions.some(d=>Date.parse(d.announcedAt)>Date.parse(d.time)))
      parts.push("Decision timing incomplete. Unscored.");
    else if (!run) parts.push("No earlier prediction in this history.");
    else {
      parts.push(`Last pre-announcement estimate ${run.probability}%.`);
      const lost = ["Closed", "AMI"].includes(final.outcome);
      if (lost && final.weather !== true)
        parts.push("Weather cause unverified. Unscored.");
      else
        parts.push(
          `Brier loss ${((run.probability / 100 - Number(lost)) ** 2).toFixed(3)}.`,
        );
      parts.push(weatherLine(run.areas), challengeLine(run));
    }
    reports.push({ day, summary: parts.filter(Boolean).join(" ") });
  }
  return reports.sort((a, b) => b.day.localeCompare(a.day));
}
