import { signals } from "./signals.mjs";

export const radarService = "https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer";
const minute = 60000;

function freshForecast(point, now) {
  const issuedAge = now - Date.parse(point.issuedAt);
  const retrievedAge = now - Date.parse(point.retrievedAt);
  return issuedAge >= 0 && issuedAge <= 12 * 60 * minute &&
    retrievedAge >= 0 && retrievedAge <= 30 * minute;
}

// A screening signal for possible surface icing. It never measures pavement.
export function surfaceRisk(point, now = Date.now()) {
  if (!freshForecast(point, now))
    return { level: "Unknown", reason: "Forecast freshness insufficient" };
  const hours = (point.hours || []).filter((h) =>
    h.temperatureUnit === "F" && Number.isFinite(h.temperature) &&
    Date.parse(h.endTime) > now && Date.parse(h.startTime) < now + 12 * 60 * minute,
  ).sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  if (!hours.length) return { level: "Unknown", reason: "Hourly forecast unavailable" };
  const freezing = /freezing (rain|drizzle|fog)|sleet|ice pellets/i;
  const wet = /rain|drizzle|snow|sleet|ice pellets|showers/i;
  if (hours.some((h) => freezing.test(h.shortForecast || "")))
    return { level: "Elevated", reason: "Freezing precipitation or ice in the next 12 hours" };
  let wetBeforeFreeze = false;
  for (const hour of hours) {
    if (wetBeforeFreeze && hour.temperature <= 32)
      return { level: "Elevated", reason: "Wet forecast followed by freezing air" };
    if (wet.test(hour.shortForecast || "")) wetBeforeFreeze = true;
  }
  const observation = point.observation;
  const age = now - Date.parse(observation?.observedAt);
  const coldObservation = age >= 0 && age <= 90 * minute &&
    Number.isFinite(observation?.temperatureF) && observation.temperatureF <= 32;
  if (coldObservation || hours.some((h) => h.temperature <= 32))
    return { level: "Watch", reason: "Freezing air forecast or observed, surface moisture unknown" };
  return { level: "Lower", reason: "No freezing air or icing signal in available hours" };
}

export function radarFrameTime(metadata, now = Date.now()) {
  const time = Number(metadata?.features?.[0]?.attributes?.idp_validtime);
  return Number.isFinite(time) && time > 0 && time <= now + 2 * minute ? time : null;
}

export function weatherMapPoints(points = [], targetDate, now = Date.now()) {
  return points.flatMap((point) => {
    if (!Array.isArray(point.hours) || !Array.isArray(point.snow)) return [];
    const forecastFresh = freshForecast(point, now);
    const hour = forecastFresh && point.hours.find((h) => Date.parse(h.startTime) <= now && Date.parse(h.endTime) > now);
    const observed = point.observation;
    const age = now - Date.parse(observed?.observedAt);
    const freshObservation = age >= 0 && age <= 90 * minute;
    const travel = signals(point, targetDate, now);
    return [{
      name: point.name,
      temperatureF: freshObservation && Number.isFinite(observed.temperatureF) ? observed.temperatureF : null,
      observedAt: freshObservation ? observed.observedAt : null,
      wetBulbF: travel.wetBulb ?? null,
      visibilityMi: travel.visibility ?? null,
      forecastTemperatureF: hour?.temperatureUnit === "F" ? hour.temperature : null,
      forecastText: hour?.shortForecast || null,
      possibleRefreezeAt: forecastFresh ? travel.refreeze || null : null,
      peakSnowInPerHour: forecastFresh ? travel.peak ?? null : null,
      forecastIssuedAt: point.issuedAt || null,
      retrievedAt: point.retrievedAt || null,
      surfaceRisk: surfaceRisk(point, now),
    }];
  });
}

export function forecastWindows(points = [], now = Date.now()) {
  return [0, 3, 6, 12].map((hoursAhead) => {
    const at = Math.floor(now / (60 * minute)) * 60 * minute + hoursAhead * 60 * minute;
    const samples = points.flatMap((point) => {
      if (!freshForecast(point, now)) return [];
      const hour = point.hours?.find((h) => Date.parse(h.startTime) <= at && Date.parse(h.endTime) > at);
      return hour?.temperatureUnit === "F" && Number.isFinite(hour.temperature)
        ? [{ name: point.name, temperature: hour.temperature, text: hour.shortForecast }] : [];
    });
    return { at: new Date(at).toISOString(), samples };
  });
}

export async function fetchRadarFrame(extent, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!extent || ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite))
    throw Error("Radar extent unavailable");
  if (extent.xmax <= extent.xmin || extent.ymax <= extent.ymin) throw Error("Invalid radar extent");
  const request = async (path, params) => {
    const response = await fetchFn(radarService + path, {
      method: "POST", body: new URLSearchParams(params), signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Error("NOAA radar HTTP " + response.status);
    return response;
  };
  const metadata = await (await request("/query", {
    f: "json", where: "1=1", outFields: "idp_validtime", orderByFields: "idp_validtime DESC",
    resultRecordCount: "1", returnGeometry: "false",
  })).json();
  const time = radarFrameTime(metadata, now);
  if (!time) throw Error("NOAA radar frame time unavailable");
  const width = 720;
  const height = Math.round(width * (extent.ymax - extent.ymin) / (extent.xmax - extent.xmin));
  if (height < 1 || height > 2000) throw Error("Radar extent ratio unsupported");
  const response = await request("/exportImage", {
    f: "image", bbox: [extent.xmin, extent.ymin, extent.xmax, extent.ymax].join(","),
    bboxSR: "4326", imageSR: "4326", size: `${width},${height}`,
    format: "png32", transparent: "true", time: String(time),
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 8 || bytes.length > 2_000_000 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71)
    throw Error("NOAA radar did not return a supported PNG");
  // ArcGIS can expand the requested extent to fit the image aspect ratio. Exact
  // district proportions avoid expansion for the configured FHSD extent.
  return { validAt: new Date(time).toISOString(), checkedAt: new Date(now).toISOString(),
    extent: { ...extent }, image: "data:image/png;base64," + Buffer.from(bytes).toString("base64") };
}
