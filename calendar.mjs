import { readFileSync } from "node:fs";
import { district } from "./districts.mjs";

const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: district.zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: district.zone,
  hour: "2-digit",
  hourCycle: "h23",
});
const source = "https://www.fhsdschools.org/about/calendar";
const isFHSD = district.name === "Francis Howell";
// District-wide in-person schedule. Weather outcomes never alter the original
// scheduled day. Adjustments for added makeup days require a reviewed record.
const years = [
  {
    source:
      "https://resources.finalsite.net/images/v1781725621/fhsdschoolsorg/fhsdschoolsorg/uhknnaaexwcylqouxplm/2026-27-Academic-Calendar-Updated-4-13-26.pdf",
    revision: "2026-04-13",
    first: "2026-08-24",
    last: "2027-05-28",
    excluded: [
      ["2026-09-07", "Labor Day"],
      ["2026-09-18", "Teacher PD"],
      ["2026-10-19", "Fall break", "2026-10-23"],
      ["2026-11-03", "Election / PD"],
      ["2026-11-25", "Thanksgiving", "2026-11-27"],
      ["2026-12-23", "Winter break", "2027-01-04"],
      ["2027-01-05", "Teacher work day"],
      ["2027-01-18", "MLK Day"],
      ["2027-02-12", "Teacher PD"],
      ["2027-02-15", "Presidents Day"],
      ["2027-03-22", "Spring break", "2027-03-29"],
      ["2027-04-06", "Election / PD"],
    ],
    partial: ["2026-12-22", "2027-01-15", "2027-03-12", "2027-05-28"],
    elementary: ["2026-10-16", "2027-03-19"],
    secondary: ["2026-12-21", "2027-05-27"],
    collaboration:
      "0902 0909 0916 0923 0930 1007 1014 1028 1104 1111 1118 1202 1209 1216 0113 0127 0203 0217 0224 0303 0310 0317 0407 0414 0421 0428 0505 0512",
  },
  {
    source:
      "https://resources.finalsite.net/images/v1793631736/fhsdschoolsorg/ghtpibwrrhqa3qy8zwro/2027-28-Academic-Calendar-updated-11-2-2026.pdf",
    revision: "2026-11-02",
    first: "2027-08-23",
    last: "2028-05-25",
    excluded: [
      ["2027-09-06", "Labor Day"],
      ["2027-09-17", "Teacher PD"],
      ["2027-10-18", "Fall break", "2027-10-22"],
      ["2027-11-02", "Election / PD"],
      ["2027-11-24", "Thanksgiving", "2027-11-26"],
      ["2027-12-22", "Winter break", "2028-01-03"],
      ["2028-01-04", "Teacher work day"],
      ["2028-01-17", "MLK Day"],
      ["2028-02-18", "Teacher PD"],
      ["2028-02-21", "Presidents Day"],
      ["2028-03-20", "Spring break", "2028-03-24"],
      ["2028-04-04", "Election / PD"],
      ["2028-04-14", "Spring holiday"],
    ],
    partial: [
      "2027-10-15",
      "2027-12-20",
      "2027-12-21",
      "2028-03-10",
      "2028-05-24",
      "2028-05-25",
    ],
    elementary: [],
    secondary: [],
    collaboration:
      "0901 0908 0915 0922 0929 1006 1013 1027 1103 1110 1117 1201 1208 1215 0112 0126 0202 0209 0223 0301 0308 0315 0329 0412 0419 0426 0503 0510",
  },
];

export function parseCalendarCSV(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (header !== "date,status,reason,source")
    throw Error("Expected date,status,reason,source");
  const map = new Map();
  for (const row of rows) {
    const [date, status, reason, link, ...extra] = row
      .split(",")
      .map((x) => x.trim());
    if (
      extra.length ||
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      map.has(date) ||
      !["off", "school", "partial", "makeup"].includes(status) ||
      !reason ||
      !/^https:\/\//i.test(link)
    )
      throw Error("Invalid or duplicate calendar exception " + date);
    map.set(date, {
      date,
      scheduled: status !== "off",
      reason,
      status,
      source: link,
      verified: true,
    });
  }
  return map;
}
let overrides = new Map(),
  importError;
if (isFHSD) {
  try {
    overrides = parseCalendarCSV(
      readFileSync(
        new URL("./data/fhsd-calendar.csv", import.meta.url),
        "utf8",
      ),
    );
  } catch (e) {
    if (e.code !== "ENOENT")
      importError =
        "Calendar override rejected. Check CSV format and duplicate dates.";
  }
}

export function schoolDay(date) {
  if (overrides.has(date)) return overrides.get(date);
  const weekend = [0, 6].includes(new Date(date + "T12:00Z").getUTCDay());
  const year = isFHSD && years.find((y) => date >= y.first && date <= y.last);
  if (!year) {
    const summer = isFHSD && date > years[0].last && date < years[1].first;
    return {
      date,
      scheduled: !weekend && !summer,
      verified: summer,
      reason: summer
        ? "Summer break · confirm makeup days"
        : weekend
          ? "Weekend"
          : "Weekday fallback · unverified",
    };
  }
  const excluded = year.excluded.find(
    ([from, , to = from]) => date >= from && date <= to,
  );
  const reason =
    excluded?.[1] ??
    (weekend
      ? "Weekend"
      : year.partial.includes(date)
        ? "Partial day"
        : year.elementary.includes(date)
          ? "Elementary early release"
          : year.secondary.includes(date) ||
              year.collaboration
                .split(" ")
                .includes(date.slice(5).replace("-", ""))
            ? "Secondary early release"
            : "School day");
  return {
    date,
    scheduled: !excluded && !weekend,
    reason,
    verified: true,
    source: year.source,
    revision: year.revision,
  };
}
export function schoolTarget(nowMs = Date.now(), decided = false) {
  const start = Date.parse(day.format(nowMs) + "T12:00Z");
  let skip = decided;
  for (let i = Number(+clock.format(nowMs) >= 9); i < 367; i++) {
    const date = new Date(start + i * 86400000).toISOString().slice(0, 10);
    if (!schoolDay(date).scheduled) continue;
    if (skip) {
      skip = false;
      continue;
    }
    return date;
  }
  throw Error("No instructional date found within a year");
}
export function calendarAt(nowMs = Date.now(), targetDate = schoolTarget(nowMs)) {
  const today = schoolDay(day.format(nowMs));
  const target = schoolDay(targetDate);
  return {
    start: isFHSD ? years[0].first : null,
    end: isFHSD ? years[1].last : null,
    source: isFHSD ? source : district.official,
    updated: isFHSD ? "2026-12-13" : null,
    today,
    target,
    verified: target.verified && !importError,
    warning:
      importError ||
      (!target.verified ? "No verified school calendar for target date" : null),
  };
}
export const calendarStatus = calendarAt();
