export const predictionTarget = Object.freeze({
  id: "weather-no-in-person-instruction-v1",
  name: "Weather-related no-in-person instruction",
  positive: "Confirmed weather-related AMI or full closure",
  negative: "Confirmed open, delayed start, or early release",
  excluded:
    "Unknown, non-weather closure, unresolved cause, or unverified earliest decision time",
});

const observedStatuses = new Set([
  "Open",
  "Delayed",
  "Early release",
  "AMI",
  "Closed",
]);

export function classifyOutcome({ status, weather }) {
  const outcomeClass = observedStatuses.has(status)
    ? status.toLowerCase().replaceAll(" ", "-")
    : "unresolved";
  if ((status === "AMI" || status === "Closed") && weather === true)
    return { target: predictionTarget.id, value: 1, outcomeClass };
  if (["Open", "Delayed", "Early release"].includes(status))
    return { target: predictionTarget.id, value: 0, outcomeClass };
  return {
    target: predictionTarget.id,
    value: null,
    outcomeClass,
    reason:
      status === "AMI" || status === "Closed"
        ? "weather cause is not verified"
        : "outcome is unresolved or outside the target definition",
  };
}

export function announcementTiming(
  outcome,
  earlierPublicNotice = null,
  earliestRecordedAnnouncement = null,
) {
  const entered = Date.parse(outcome?.announcedAt || "");
  const recorded = Date.parse(earliestRecordedAnnouncement || "");
  const notice = Date.parse(earlierPublicNotice || "");
  const earliest = [entered, recorded, notice]
    .filter(Number.isFinite)
    .sort((a, b) => a - b)[0];
  const hasTime = Number.isFinite(earliest);
  const verified =
    outcome?.announcementTimeVerified === true &&
    Array.isArray(outcome.announcementChannels) &&
    outcome.announcementChannels.length > 0 &&
    Number.isFinite(entered) &&
    hasTime &&
    (!Number.isFinite(recorded) || entered === recorded) &&
    (!Number.isFinite(notice) || notice >= entered);
  return {
    earliestAt: hasTime ? new Date(earliest).toISOString() : null,
    verified,
    channels: Array.isArray(outcome?.announcementChannels)
      ? [...new Set(outcome.announcementChannels)]
      : [],
    state: !hasTime
      ? "time-unknown"
      : verified
        ? "cross-channel-verified"
        : Number.isFinite(recorded) && recorded < entered
          ? "earlier-recorded-time-found"
        : Number.isFinite(notice) && notice < entered
          ? "earlier-public-notice-found"
          : "earliest-channel-unverified",
  };
}

export function eligibleForecast(row) {
  return !row.reason && row.announcementTimeVerified === true &&
    Date.parse(row.earliest) > Date.parse(row.cutoff) &&
    [0, 1].includes(row.y) && Number.isFinite(row.v2) && row.v2 >= 0 && row.v2 <= 1;
}
