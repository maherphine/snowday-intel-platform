import { areaListings } from "./crawl.mjs";
import { district } from "./districts.mjs";
import { listing, predict } from "./model.mjs";
import { schoolTarget } from "./calendar.mjs";
import { review } from "./review.mjs";
import { enrichPoints } from "./continuity.mjs";
import { parseRoads } from "./roads.mjs";

async function read(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw Error("Feed unavailable");
  return res.text();
}
async function nws(url) {
  return JSON.parse(await read("/nws" + new URL(url).pathname)).properties;
}
async function point([name, lat, lon, rural]) {
  const p = await nws("https://api.weather.gov/points/" + lat + "," + lon);
  const [hours, grid] = await Promise.all([
    nws(p.forecastHourly),
    nws(p.forecastGridData),
  ]);
  if (grid.snowfallAmount.uom !== "wmoUnit:mm") throw Error("Units");
  return {
    name,
    lat,
    lon,
    rural,
    source: p.forecastHourly,
    grid: p.forecastGridData,
    retrievedAt: new Date().toISOString(),
    hours: hours.periods,
    issuedAt: hours.updateTime || hours.generatedAt,
    gridAt: grid.updateTime,
    snow: grid.snowfallAmount.values,
  };
}

export async function localWeather(targetDate) {
  const fresh = await Promise.all(district.locations.map(point));
  let prior = [];
  try { prior = JSON.parse(localStorage.getItem("prior") || "[]"); } catch {}
  const points = enrichPoints(fresh, prior);
  try { localStorage.setItem("prior", JSON.stringify(points)); } catch {}
  const forecast = review(predict(points, Date.now(), targetDate));
  return { forecast, hours: points[0].hours, issuedAt: points[0].issuedAt };
}
export async function localRoads() { return parseRoads(await read("/roads")); }
export async function localClosings() {
  const html = await read("/closures");
  return { report: listing(html), listings: areaListings(html) };
}
export { district, schoolTarget };
