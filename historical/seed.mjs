import { schoolYear } from "./archive.mjs";

// Retrospective evidence only. Never used as a predictor or an announcement timestamp.
export function seed() {
  const newer = schoolYear();
  const source =
    "https://resources.finalsite.net/images/v1714658067/fhsdschoolsorg/bz40fwa5sc7tjsu3bjfz/2024-25-Academic-Calendar.pdf";
  const off = [
    "09-02",
    "09-20",
    "10-28",
    "11-05",
    "01-13",
    "01-20",
    "02-14",
    "02-17",
    "04-08",
    "04-18",
    "05-26",
  ];
  const ranges = [
    ["2024-10-21", "2024-10-25"],
    ["2024-11-27", "2024-11-29"],
    ["2024-12-23", "2025-01-03"],
    ["2025-03-24", "2025-03-28"],
  ];
  const earlier = [];
  for (
    let t = Date.parse("2024-08-20");
    t <= Date.parse("2025-06-03");
    t += 86400000
  ) {
    const day = new Date(t).toISOString().slice(0, 10);
    const scheduled =
      ![0, 6].includes(new Date(t).getUTCDay()) &&
      !off.includes(day.slice(5)) &&
      !ranges.some(([a, b]) => day >= a && day <= b);
    earlier.push({
      kind: "calendar",
      source,
      day,
      scheduled,
      version: "2025-02-19-revised",
      policy: "2024-25",
      partial: [
        "2025-01-10",
        "2025-01-17",
        "2025-03-21",
        "2025-06-02",
        "2025-06-03",
      ].includes(day),
    });
  }
  const decisions = [
    "01-06",
    "01-07",
    "01-08",
    "01-09",
    "01-10",
    "02-12",
    "02-18",
    "02-19",
  ].map((d) => ({
    kind: "outcome",
    source,
    day: "2025-" + d,
    status: ["01-10", "02-18", "02-19"].includes(d) ? "Closed" : "AMI",
    confirmedAt: "2026-12-14T01:35:17.4491930Z",
    calendarRevision: "2025-02-19",
    announcedAt: null,
    weather: true,
    reviewer: "FHSD calendar review, page 2",
  }));
  const held = {
    kind: "outcome",
    day: "2025-12-01",
    status: "Open",
    scope:
      "In-person instruction occurred. Dismissal was disrupted. Full-day attendance unknown.",
    source:
      "https://www.firstalert4.com/2025/12/02/schools-dismiss-early-unexpected-snowfall-creates-traffic-chaos/",
    confirmedAt: "2025-12-01T18:45:00-06:00",
    announcedAt: null,
    reviewer: "First Alert 4 reporting of district email",
  };
  return [...earlier, ...newer, ...decisions, held];
}
