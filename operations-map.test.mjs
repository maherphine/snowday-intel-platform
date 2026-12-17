import test from "node:test";
import assert from "node:assert/strict";
import { radarFrameTime, fetchRadarFrame, weatherMapPoints, forecastWindows, surfaceRisk } from "./operations-map.mjs";

const now = Date.parse("2026-12-15T02:00:00Z");
test("radar timestamps reject missing and future frames", () => {
  assert.equal(radarFrameTime({}, now), null);
  assert.equal(radarFrameTime({ features: [{ attributes: { idp_validtime: now + 180000 } }] }, now), null);
  assert.equal(radarFrameTime({ features: [{ attributes: { idp_validtime: now - 60000 } }] }, now), now - 60000);
});
test("radar export requests the selected frame and validates PNG", async () => {
  const requests = [];
  const fetchFn = async (url, options) => {
    requests.push({ url, params: options.body });
    return url.endsWith("/query")
      ? { ok: true, json: async () => ({ features: [{ attributes: { idp_validtime: now - 60000 } }] }) }
      : { ok: true, arrayBuffer: async () => Uint8Array.from([137,80,78,71,13,10,26,10]).buffer };
  };
  const result = await fetchRadarFrame({ xmin:-91, ymin:38, xmax:-90, ymax:39 }, { fetchFn, now });
  assert.equal(requests[1].params.get("time"), String(now - 60000));
  assert.equal(result.validAt, "2026-12-15T01:59:00.000Z");
  assert.match(result.image, /^data:image\/png;base64,/);
  await assert.rejects(fetchRadarFrame({ xmin:1, ymin:1, xmax:0, ymax:0 }, { fetchFn, now }));
});
test("map weather excludes stale observations and uses forecast windows", () => {
  const points = [{ name:"Defiance", issuedAt:new Date(now - 3600000).toISOString(), retrievedAt:new Date(now).toISOString(), observation:{ observedAt:"2026-12-15T00:00:00Z", temperatureF:29 },
    hours:[{startTime:"2026-12-15T02:00:00Z",endTime:"2026-12-15T03:00:00Z",temperature:30,temperatureUnit:"F",shortForecast:"Cloudy"}], snow:[] }];
  const mapped = weatherMapPoints(points, "2026-12-15", now);
  assert.equal(mapped[0].temperatureF, null);
  assert.equal(mapped[0].forecastTemperatureF, 30);
  assert.equal(forecastWindows(points, now)[0].samples[0].temperature, 30);
  points[0].retrievedAt = new Date(now - 3600000).toISOString();
  assert.equal(weatherMapPoints(points, "2026-12-15", now)[0].forecastTemperatureF, null);
  assert.equal(forecastWindows(points, now)[0].samples.length, 0);
});
test("surface screening distinguishes freezing precipitation, cold air and missing evidence", () => {
  const point = { issuedAt: new Date(now - 3600000).toISOString(), retrievedAt: new Date(now).toISOString(),
    hours: [{ startTime: new Date(now).toISOString(), endTime: new Date(now + 3600000).toISOString(), temperature: 30, temperatureUnit:"F", shortForecast:"Cloudy" }] };
  assert.equal(surfaceRisk(point, now).level, "Watch");
  point.hours[0].shortForecast = "Freezing Rain";
  assert.equal(surfaceRisk(point, now).level, "Elevated");
  point.retrievedAt = new Date(now - 3600000).toISOString();
  assert.equal(surfaceRisk(point, now).level, "Unknown");
});
