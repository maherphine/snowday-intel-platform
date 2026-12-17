import reports from "./reports.json" with { type: "json" };
import { core } from "./districts.mjs";
import { seed } from "../historical/seed.mjs";
import notices from "./notices.json" with { type: "json" };

const news =
  "https://www.firstalert4.com/2025/02/19/parkway-parents-give-mixed-reaction-after-district-decides-have-classes-tuesday/";
const reopen =
  "https://spectrumlocalnews.com/mo/st-louis/news/2024/01/16/st--louis-area-school-districts-close-in-extreme-cold";
const held =
  "https://www.firstalert4.com/2025/12/01/snow-disrupts-dismissal-procedures-multiple-schools/";
const rockwood =
  "https://www.firstalert4.com/2025/12/02/schools-dismiss-early-unexpected-snowfall-creates-traffic-chaos/";
const names = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function compile(pages, primary) {
  const records = new Map();
  function add(payload) {
    const { district, day, status, source } = payload;
    const weekday = names[new Date(day).getUTCDay()];
    if (
      !district ||
      !/^https:\/\//.test(source) ||
      !/^\d{4}-\d\d-\d\d$/.test(day) ||
      new Date(day).toISOString().slice(0, 10) !== day ||
      !weekday ||
      ["Saturday", "Sunday"].includes(weekday) ||
      !["Open", "Closed", "Delayed", "Early release", "AMI"].includes(status)
    )
      throw Error("Invalid school-day evidence");
    const key = district + "|" + day;
    const old = records.get(key);
    if (old && old.status !== status)
      throw Error("District outcome conflict " + key);
    const row = {
      ...payload,
      weekday,
      tier: core.includes(district) ? "core" : "regional",
      announcedAt: null,
      eligible: false,
      why: "Earliest district decision time unknown.",
    };
    if (old) row.corroboration = old.source;
    records.set(key, Object.freeze(row));
  }
  for (const page of pages) {
    for (const [day, groups] of Object.entries(page.labels)) {
      for (const [status, districts] of Object.entries(groups)) {
        for (const district of districts) {
          add({
            district,
            day,
            status,
            source: page.source,
            weather: page.weather,
            reportedAt: page.reportedAt,
            evidence: "media-list",
            verified: false,
            observed: false,
          });
        }
      }
    }
  }
  primary.forEach(add);
  const rows = [...records.values()].sort(
    (a, b) =>
      b.day.localeCompare(a.day) || a.district.localeCompare(b.district),
  );
  const count = (field) => rows.filter(field).length;
  const summary = {
    total: rows.length,
    districts: new Set(rows.map((r) => r.district)).size,
    verified: count((r) => r.verified),
    reportedOnly: count((r) => !r.verified),
    observed: count((r) => r.observed),
    eligible: count((r) => r.eligible),
    core: count((r) => r.tier === "core"),
    open: count((r) => r.status === "Open"),
    closed: count((r) => r.status === "Closed"),
    ami: count((r) => r.status === "AMI"),
    delayed: count((r) => r.status === "Delayed"),
    early: count((r) => r.status === "Early release"),
    dates: new Set(rows.map((r) => r.day)).size,
  };
  return Object.freeze({
    summary: Object.freeze(summary),
    rows: Object.freeze(rows),
  });
}
const reviewed = [
  ...seed()
    .filter((r) => r.kind === "outcome")
    .map((r) => ({
      district: "Francis Howell",
      day: r.day,
      status: r.status,
      weather: r.weather ?? null,
      source: r.source,
      reportedAt: r.status === "Open" ? r.confirmedAt : null,
      evidence:
        r.status === "Open" ? "operations-report" : "district-retrospective",
      observed: true,
      verified: true,
    })),
  ...notices,
  ...["Fort Zumwalt", "St. Louis Public Schools", "Rockwood"].map(
    (district) => ({
      district,
      day: "2025-12-01",
      status: "Open",
      weather: null,
      source: district === "Rockwood" ? rockwood : held,
      reportedAt:
        district === "Rockwood"
          ? "2025-12-01T18:45:00-06:00"
          : "2025-12-01T15:07:00-06:00",
      verified: true,
      observed: true,
      evidence: "operations-report",
    }),
  ),
  ...["Rockwood", "Ferguson-Florissant"].map((district) => ({
    district,
    day: "2025-02-18",
    status: "Closed",
    weather: true,
    source: news,
    reportedAt: "2025-02-18T22:20:00-06:00",
    verified: false,
    observed: false,
    evidence: "media-report",
  })),
  {
    district: "Parkway",
    day: "2025-02-18",
    status: "Delayed",
    weather: true,
    source: news,
    reportedAt: "2025-02-18T22:20:00-06:00",
    verified: true,
    observed: true,
    evidence: "operations-report",
  },
  {
    district: "St. Charles",
    day: "2024-01-16",
    status: "Closed",
    weather: true,
    source: reopen,
    reportedAt: "2024-01-16T16:30:00-06:00",
    verified: false,
    observed: false,
    evidence: "media-report",
  },
];
const result = compile(reports, reviewed);
export function regionalHistory() {
  return result;
}
