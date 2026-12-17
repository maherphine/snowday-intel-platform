import { district } from "./districts.mjs";
import { local } from "./historical/archive.mjs";
export const models = {
  gfs_global: "GFS",
  gfs_hrrr: "HRRR",
  ecmwf_ifs025: "ECMWF IFS",
  icon_global: "ICON",
};
export function summarize(payload, day, now = Date.now()) {
  const start = local(day),
    hour = 3600000;
  const checked = new Date(now).toISOString();
  if (!Array.isArray(payload) || payload.length !== district.locations.length)
    throw Error("Location coverage incomplete");
  const rows = Object.entries(models).map(([key, name]) => {
    const sites = payload.map((p, i) => {
      const [place, lat, lon] = district.locations[i];
      const h = p.hourly,
        u = p.hourly_units,
        s = "snowfall_" + key,
        t = "temperature_2m_" + key;
      if (
        !(
          Math.abs(p.latitude - lat) < 0.5 && Math.abs(p.longitude - lon) < 0.5
        ) ||
        u?.time !== "unixtime" ||
        u[s] !== "inch" ||
        u[t] !== "°F"
      )
        return null;
      const indexes = Array.from({ length: 10 }, (_, j) =>
        h.time.indexOf((start + hour * j) / 1000),
      );
      if (indexes.includes(-1)) return null;
      const snow = indexes.slice(1).map((j) => h[s]?.[j]);
      const temps = indexes.slice(0, 9).map((j) => h[t]?.[j]);
      if (
        !snow.every((v) => Number.isFinite(v) && v >= 0) ||
        !temps.every(Number.isFinite)
      )
        return null;
      return {
        place,
        snow: +snow.reduce((a, b) => a + b, 0).toFixed(2),
        low: Math.min(...temps),
      };
    });
    if (sites.some((s) => !s))
      return { name, error: "Incomplete forecast window" };
    return {
      name,
      sites,
      mean: +(sites.reduce((n, x) => n + x.snow, 0) / sites.length).toFixed(2),
    };
  });
  const values = rows.map((r) => r.mean).filter(Number.isFinite);
  return {
    checked,
    day,
    rows,
    range:
      values.length >= 2 ? [Math.min(...values), Math.max(...values)] : null,
    error: !values.length ? "No complete models for this day" : undefined,
  };
}
export async function guidance(day) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: district.locations.map((l) => l[1]).join(","),
    longitude: district.locations.map((l) => l[2]).join(","),
    models: Object.keys(models).join(","),
    hourly: "temperature_2m,snowfall",
    temperature_unit: "fahrenheit",
    precipitation_unit: "inch",
    timeformat: "unixtime",
    forecast_days: "7",
  });
  const r = await fetch(url, { signal: AbortSignal.timeout(14000) });
  if (!r.ok) throw Error("Model provider HTTP " + r.status);
  return summarize(await r.json(), day);
}
