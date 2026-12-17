import { district } from "./districts.mjs";
import { fetchMoDotArcgis, ageMoDotArcgis } from "./modot-arcgis.mjs";

export const roadSource = "https://traveler.modot.org/tisreport";
const hour = 3_600_000;
// Local policy, not a guarantee about MoDOT's reporting interval.
const maxAge = 2 * hour;
const order = ["unknown", "clear", "mostly clear", "partly covered", "covered", "closed"];
// Match the exact MoDOT segment and endpoints. In addition to local rural
// connectors, include the major highways shown within the FHSD area. Nearby
// segments in other counties are deliberately excluded.
const corridors = [
  { id: "i64", route: "64", endpoints: "IS 70 TO ST. LOUIS COUNTY LINE", name: "I-64", category: "major highway" },
  { id: "i70", route: "70", endpoints: "RT W / T TO ST. LOUIS COUNTY LINE", name: "I-70", category: "major highway" },
  { id: "mo364-n-94", route: "364", endpoints: "RT N TO MO 94", name: "MO 364 · Route N to MO 94", category: "major highway" },
  { id: "mo364-94-river", route: "364", endpoints: "MO 94 TO MISSOURI RIVER (ST. LOUIS COUNTY LINE)", name: "MO 364 · MO 94 to river", category: "major highway" },
  { id: "mo94-t-70", route: "94", endpoints: "RT T TO IS 70", name: "MO 94 · Route T to I-70", category: "major highway" },
  { id: "mo94-70-j", route: "94", endpoints: "IS 70 TO RT J", name: "MO 94 · I-70 to Route J", category: "major highway" },
  { id: "mo94-j-us67", route: "94", endpoints: "RT J TO US 67", name: "MO 94 · Route J to US 67", category: "major highway" },
  { id: "route-k", route: "K", endpoints: "IS 70 TO US 40 / 61", name: "Route K", category: "district connector" },
  { id: "route-n", route: "N", endpoints: "RT T TO MO 94", name: "Route N", category: "district connector" },
  { id: "route-d", route: "D", endpoints: "RT T TO MO 94", name: "Route D", category: "rural connector" },
  { id: "route-dd", route: "DD", endpoints: "US 40 / 61 TO DIEHR RD", name: "Route DD", category: "rural connector" },
];

const central = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});
function centralStamp(value) {
  const m = value.match(/^(\d\d?)-(\d\d?)-(\d{4}) at (\d\d?):(\d\d) (AM|PM)$/i);
  if (!m || +m[4] > 12 || +m[4] < 1) return null;
  const vals = [
    +m[3],
    +m[1],
    +m[2],
    (+m[4] % 12) + (/pm/i.test(m[6]) ? 12 : 0),
    +m[5],
  ];
  const [year, month, day, h, minute] = vals;
  // Choose the older occurrence of a repeated fall-back hour. Reject the
  // nonexistent spring-forward hour instead of silently shifting it.
  for (const offset of [5, 6]) {
    const epoch = Date.UTC(year, month - 1, day, h + offset, minute);
    const p = Object.fromEntries(
      central.formatToParts(epoch).map((x) => [x.type, +x.value]),
    );
    if (
      ["year", "month", "day", "hour", "minute"].every(
        (k, i) => p[k] === vals[i],
      )
    )
      return new Date(epoch).toISOString();
  }
  return null;
}

function text(s) {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function ageRoads(snapshot, now = Date.now()) {
  const segments = (snapshot.segments || []).map((segment) => {
    const stale =
      !segment.observedAt ||
      !(now - Date.parse(segment.observedAt) >= 0 && now - Date.parse(segment.observedAt) < maxAge) ||
      !(Date.parse(segment.expiresAt) > now);
    return {
      ...segment,
      stale,
      condition: stale ? "unknown" : segment.reportedCondition,
    };
  });
  const fresh = segments.filter((x) => x.condition !== "unknown");
  return {
    ...snapshot,
    segments,
    arcgis: ageMoDotArcgis(snapshot.arcgis, now),
    freshCount: fresh.length,
    worst: order[Math.max(0, ...fresh.map((x) => order.indexOf(x.condition)))],
  };
}

export function parseRoads(html, now = Date.now()) {
  const table = html.match(
    /<table\b[^>]*class=["']wrc-table["'][^>]*>([\s\S]*?)<\/table>/i,
  );
  if (!table) throw Error("MoDOT winter road table unavailable");
  const matches = new Map();
  for (const row of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    if (!/st\.?\s*charles/i.test(row[1])) continue;
    const cells = Array.from(
      row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),
      (m) => text(m[1]),
    );
    if (cells.length !== 4) continue;
    const [route, location, raw, stamp] = cells;
    const endpoints = location
      .replace(/\(\s*st\.?\s*charles\s*\)/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
    const corridor = corridors.find(
      (item) => route === item.route && endpoints === item.endpoints,
    );
    if (!corridor) continue;
    const observedAt = centralStamp(stamp);
    if (matches.has(corridor.id))
      throw Error("Ambiguous MoDOT winter segment " + corridor.id);
    matches.set(corridor.id, {
      corridorId: corridor.id,
      corridorCategory: corridor.category,
      route,
      name: corridor.name,
      location,
      observedAt,
      raw,
      reportedCondition: order.includes(raw.toLowerCase())
        ? raw.toLowerCase()
        : "unknown",
      expiresAt: observedAt
        ? new Date(Date.parse(observedAt) + maxAge).toISOString()
        : null,
    });
  }
  if (!matches.size)
    throw Error("MoDOT returned no matching St. Charles winter segments");
  const segments = corridors.map(
    (corridor) =>
      matches.get(corridor.id) ?? {
        corridorId: corridor.id,
        corridorCategory: corridor.category,
        route: corridor.route,
        location: corridor.endpoints,
        name: corridor.name,
        observedAt: null,
        expiresAt: null,
        reportedCondition: "unknown",
      },
  );
  return ageRoads(
    { segments, source: roadSource, checked: new Date(now).toISOString() },
    now,
  );
}

let cache,
  pending,
  retryAt = 0;
export async function fetchRouteReports(fetchFn = fetch, clock = Date.now) {
  if (pending) return pending;
  const started = clock();
  if (cache && started < retryAt) return cache;
  pending = (async () => {
    try {
      if (district.name !== "Francis Howell")
        throw Error("No road corridors configured");
      const response = await fetchFn(roadSource, {
        signal: AbortSignal.timeout(12000),
        headers: { "User-Agent": "SnowDayIntel/2.0 local weather dashboard", "Cache-Control": "no-cache" },
      });
      const retry = response.headers.get("Retry-After");
      if (retry)
        retryAt =
          (Number.isFinite(+retry)
            ? clock() + 1000 * +retry
            : Date.parse(retry)) || 0;
      if (!response.ok) throw Error("MoDOT HTTP " + response.status);
      cache = parseRoads(await response.text(), clock());
    } catch (e) {
      cache = {
        source: roadSource,
        segments: [],
        error: e.message,
        checked: new Date(clock()).toISOString(),
      };
    } finally {
      // Measure from request start so network latency cannot skip the next
      // five-minute timer tick. Keep a longer upstream Retry-After intact.
      retryAt = Math.max(retryAt, started + 5 * 60_000);
    }
    return cache;
  })();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}

export async function fetchRoads(targetDate) {
  const [routeResult, arcgisResult] = await Promise.allSettled([
    fetchRouteReports(),
    fetchMoDotArcgis({ targetDate }),
  ]);
  const routeSnapshot =
    routeResult.status === "fulfilled"
      ? routeResult.value
      : {
          source: roadSource,
          segments: [],
          error: routeResult.reason?.message || "MoDOT road feed unavailable",
          checked: new Date().toISOString(),
        };
  const arcgis =
    arcgisResult.status === "fulfilled"
      ? arcgisResult.value
      : {
          checkedAt: new Date().toISOString(),
          winter: {
            source: "https://mapping.modot.org/arcgis/rest/services/TravelerInformation/TravelerInformationMod/MapServer/26",
            checkedAt: new Date().toISOString(),
            stale: true,
            error: arcgisResult.reason?.message || "MoDOT ArcGIS unavailable",
            areas: [],
          },
          workZones: {
            source: "https://mapping.modot.org/arcgis/rest/services/TravelerInformation/TravelerInformationData/MapServer",
            checkedAt: new Date().toISOString(),
            stale: true,
            targetDate: targetDate || null,
            events: [],
            errors: [arcgisResult.reason?.message || "MoDOT ArcGIS unavailable"],
          },
        };
  return ageRoads({ ...routeSnapshot, arcgis });
}
