import { district } from "./districts.mjs";
const {locations} = district;
const api = "https://api.weather.gov";
const ua =
  process.env.NWS_USER_AGENT || "SnowDayIntel/2.1 local personal dashboard";
const stamp = () => new Date().toISOString();
const cooldown = new Map(),
  cache = new Map();
async function get(url) {
  let error;
  for (let i = 0; i < 2; i++) {
    try {
      if (new URL(url).origin !== api) throw Error("Unexpected API host");
      if (cooldown.get(url) > Date.now()) throw Error("Upstream cooldown");
      const old = cache.get(url);
      const r = await fetch(url, {
        redirect: 'error',
        headers: {
          ...(old?.etag ? { "If-None-Match": old.etag } : {}),
          "User-Agent": ua,
          Accept: "application/geo+json",
        },
        signal: AbortSignal.timeout(12000),
      });
      if (r.status === 304 && old) return old.data;
      if (r.status === 429 || r.status === 503) {
        const wait = r.headers.get("retry-after");
        cooldown.set(
          url,
          Date.now() +
            Math.max(
              60000,
              Number(wait) * 1000 || Date.parse(wait) - Date.now() || 0,
            ),
        );
      }
      if (!r.ok) throw Error(`HTTP ${r.status}`);
      const data = await r.json();
      if (cache.size > 100) cache.clear();
      cache.set(url, { data, etag: r.headers.get("etag") });
      return data;
    } catch (e) {
      error = e;
      if (i === 0) await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw error;
}
export async function point([name, lat, lon]) {
  const url = `${api}/points/${lat},${lon}`;
  const p = (await get(url)).properties;
  const [h, d, a, g] = await Promise.allSettled([
    get(p.forecastHourly),
    get(p.forecast),
    get(`${api}/alerts/active?point=${lat},${lon}`),
    get(p.forecastGridData),
  ]);
  if (h.status !== "fulfilled") throw h.reason;
  if (g.status !== "fulfilled") throw g.reason;
  const grid = g.value?.properties;
  if (
    !Number.isFinite(Date.parse(grid?.updateTime)) ||
    grid.snowfallAmount?.uom !== "wmoUnit:mm" ||
    !Array.isArray(grid.snowfallAmount.values) ||
    !grid.snowfallAmount.values.length
  ) throw Error("Missing NWS snowfall grid");
  return {
    rural: locations.find((x) => x[0] === name)[3],
    grid: p.forecastGridData,
    gridAt: grid.updateTime,
    snow: grid.snowfallAmount.values,
    name,
    lat,
    lon,
    retrievedAt: stamp(),
    source: p.forecastHourly,
    issuedAt:
      h.value.properties.updateTime || h.value.properties.generatedAt || null,
    hours: h.value.properties.periods.slice(0, 100),
    daily:
      d.status === "fulfilled" ? d.value.properties.periods.slice(0, 4) : [],
    alerts:
      a.status === "fulfilled"
        ? a.value.features.map((f) => ({
            event: f.properties.event,
            headline: f.properties.headline,
            sent: f.properties.sent,
            expires: f.properties.expires,
            url: f.id,
          }))
        : null,
  };
}
export async function afd() {
  const x = await get(`${api}/products/types/AFD/locations/${district.office}`);
  const url = x["@graph"]?.[0]?.["@id"];
  if (!url) throw Error("No discussion");
  const d = await get(url);
  return {
    source: url,
    issuedAt: d.issuanceTime,
    text: d.productText,
    retrievedAt: stamp(),
  };
}
