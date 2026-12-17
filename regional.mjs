import { areaListings } from "./public/crawl.mjs";
import { classify } from "./social.mjs";

// FHSD lists these four neighbors at https://www.fhsdschools.org/programsservices/student-services
const url = "https://www.ksdk.com/closings";
export const neighbors = [
  ["Fort Zumwalt", /^(?:fort|ft) zumwalt(?: r ?(?:ii|2))?$/],
  ["Orchard Farm", /^orchard farm(?: r ?(?:v|5))?$/],
  [
    "St. Charles",
    /^(?:city of |school district of (?:the )?city of )?st charles(?: city| r ?(?:vi|6))?$/,
  ],
  ["Wentzville", /^wentzville(?: r ?(?:iv|4))?$/],
  ["Washington", /^(?:school district of )?washington(?: mo)?$/],
  ["Rockwood", /^rockwood(?: r ?(?:vi|6))?$/],
  ["Parkway", /^parkway(?: c ?2)?$/],
  ["Troy", /^(?:troy|lincoln county) r ?(?:iii|3)$/],
  ["Warrenton", /^(?:warrenton|warren county r ?(?:iii|3))$/],
  ["Wright City", /^wright city(?: r ?(?:ii|2))?$/],
];

export function parseRegional(html) {
  const reports = new Map();
  for (const { name, report: text } of areaListings(html)) {
    const title = name
      .toLowerCase()
      .replace(/\./g, "")
      .replace(/-/g, " ")
      .replace(/\bsaint\b/, "st")
      .replace(/\s+/g, " ")
      .trim()
      .replace(
        / (?:schools?|school district|school dist|sch dist|sd|public schools)$/,
        "",
      );
    const neighbor = neighbors.find(([, pattern]) => pattern.test(title));
    if (!neighbor) continue;

    const [label] = classify(text);
    const list = reports.get(neighbor[0]) || new Map();
    list.set(text, label?.status || "Review");
    reports.set(neighbor[0], list);
  }
  return neighbors.map(([name]) => {
    const entries = reports.get(name);
    if (!entries) return { name, status: "No listing", report: null };
    const states = new Set(entries.values());
    return {
      name,
      status: states.size === 1 ? [...states][0] : "Review",
      report: [...entries.keys()].join(" / "),
    };
  });
}

// Regional listings are unconfirmed context. They never determine an FHSD outcome.
export async function regional(fetchFn = fetch) {
  const checked = new Date().toISOString();
  try {
    const response = await fetchFn(url, {
      redirect: "error",
      signal: AbortSignal.timeout(8500),
      headers: {
        "User-Agent": "SnowDayIntel/3.0 (local school closure monitoring)",
      },
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    if (
      Number(response.headers.get("age")) > 600 ||
      Date.now() - Date.parse(response.headers.get("date")) > 600000
    )
      throw Error("Stale KSDK listing");
    const html = await response.text();
    return {
      checked,
      url,
      districts: parseRegional(html),
      listings: areaListings(html),
    };
  } catch (e) {
    return {
      checked,
      url,
      error: e.message,
      districts: neighbors.map(([name]) => ({
        name,
        status: "Unavailable",
        report: null,
      })),
    };
  }
}
