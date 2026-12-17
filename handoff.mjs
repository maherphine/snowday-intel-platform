import { schoolTarget } from "./calendar.mjs";
const statuses = new Set(["AMI", "Closed", "Delayed", "Early release"]);
export function reportedDecision(monitor, day, now = Date.now()) {
  const source = monitor?.sources?.find((item) => item.key === "firstalert");
  const checked = Date.parse(source?.checked);
  const succeeded = Date.parse(source?.lastSuccess);
  if (
    !source ||
    !["review", "no match"].includes(source.state) ||
    !Number.isFinite(checked) ||
    !Number.isFinite(succeeded) ||
    now < checked ||
    now - checked > 10 * 60_000 ||
    now - succeeded > 10 * 60_000
  )
    return null;
  const report = source?.reports?.find(
    (item) => item.date === day && statuses.has(item.status) && !item.correction,
  );
  if (!report) return null;
  return {
    targetDate: day,
    outcome: report.status,
    source: report.url || source.url,
    provider: source.name,
    verified: false,
  };
}
export function officialDecision(monitor, day, now = Date.now()) {
  const sources = monitor?.sources || [];
  for (const source of sources) {
    const checked = Date.parse(source?.checked);
    const succeeded = Date.parse(source?.lastSuccess);
    if (
      !source?.official ||
      !["review", "no match"].includes(source.state) ||
      !Number.isFinite(checked) ||
      !Number.isFinite(succeeded) ||
      now < checked ||
      now - checked > 10 * 60_000 ||
      now - succeeded > 10 * 60_000
    )
      continue;
    const report = source.reports?.find(
      (item) => item.date === day && statuses.has(item.status) && !item.correction,
    );
    if (!report) continue;
    return {
      targetDate: day,
      outcome: report.status,
      source: report.url || source.url,
      provider: source.name,
      verified: true,
    };
  }
  return null;
}
export function handoffTarget(now, hasDecision) {
  const current = schoolTarget(now);
  return hasDecision ? schoolTarget(now, true) : current;
}
