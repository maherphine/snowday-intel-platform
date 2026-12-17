import { district } from "./districts.mjs";

const travelerService =
  "https://mapping.modot.org/arcgis/rest/services/TravelerInformation/TravelerInformationMod/MapServer";
const dataService =
  "https://mapping.modot.org/arcgis/rest/services/TravelerInformation/TravelerInformationData/MapServer";
export const modotWinterLayer = travelerService + "/26";
export const modotWorkZoneLayer = dataService;

const mileDegrees = 69.172;
const conditionRank = new Map([
  ["clear", 0],
  ["mostly clear", 1],
  ["partly covered", 2],
  ["covered", 3],
  ["closed", 4],
]);
const months = new Map(
  ["JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC"].join().split(" ").map((m, i) => [m, i]),
);

function makeAreas(districtConfig, radiusMiles) {
  return (districtConfig.locations || [])
    .filter(([, , , rural]) => rural)
    .map(([name, lat, lon]) => ({ name, lat, lon, radiusMiles }));
}

export function ruralEnvelope(areas) {
  if (!areas.length) return null;
  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;
  for (const area of areas) {
    const latPad = area.radiusMiles / mileDegrees;
    const lonPad = area.radiusMiles / (mileDegrees * Math.cos((area.lat * Math.PI) / 180));
    xmin = Math.min(xmin, area.lon - lonPad);
    xmax = Math.max(xmax, area.lon + lonPad);
    ymin = Math.min(ymin, area.lat - latPad);
    ymax = Math.max(ymax, area.lat + latPad);
  }
  return { xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } };
}

function segmentDistanceMiles(a, b, area) {
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    !Number.isFinite(a[0]) ||
    !Number.isFinite(a[1]) ||
    !Number.isFinite(b[0]) ||
    !Number.isFinite(b[1])
  )
    return Infinity;
  const scaleX = mileDegrees * Math.cos((area.lat * Math.PI) / 180);
  const px = area.lon * scaleX;
  const py = area.lat * mileDegrees;
  const ax = a[0] * scaleX;
  const ay = a[1] * mileDegrees;
  const bx = b[0] * scaleX;
  const by = b[1] * mileDegrees;
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)),
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function geometryDistanceMiles(geometry, area) {
  let nearest = Infinity;
  for (const path of geometry?.paths || [])
    for (let i = 1; i < path.length; i++)
      nearest = Math.min(nearest, segmentDistanceMiles(path[i - 1], path[i], area));
  return nearest;
}

export function aggregateWinterConditions(features, areas, checkedAt) {
  if (!Array.isArray(features) || !Array.isArray(areas))
    throw Error("MoDOT winter layer response is incomplete");
  const results = areas.map((area) => {
    const nearby = [];
    for (const feature of features) {
      const condition = String(feature?.attributes?.ROAD_COND_CODE || "")
        .trim()
        .toLowerCase();
      if (!conditionRank.has(condition)) continue;
      const distanceMiles = geometryDistanceMiles(feature.geometry, area);
      if (distanceMiles <= area.radiusMiles)
        nearby.push({ condition, distanceMiles });
    }
    nearby.sort((a, b) => a.distanceMiles - b.distanceMiles);
    const counts = Object.fromEntries(
      [...conditionRank.keys()].map((condition) => [condition, 0]),
    );
    for (const feature of nearby) counts[feature.condition]++;
    const worst = nearby
      .slice()
      .sort((a, b) => conditionRank.get(b.condition) - conditionRank.get(a.condition))[0];
    return {
      name: area.name,
      radiusMiles: area.radiusMiles,
      segmentCount: nearby.length,
      counts,
      nearest: nearby.length
        ? {
            condition: nearby[0].condition,
            distanceMiles: Math.round(nearby[0].distanceMiles * 100) / 100,
          }
        : null,
      worstCondition: worst?.condition || null,
    };
  });
  return {
    source: modotWinterLayer,
    checkedAt,
    stale: false,
    observationTimeAvailable: false,
    mapFeatures: winterMapFeatures(features),
    areas: results,
  };
}

export function winterMapFeatures(features) {
  if (!Array.isArray(features)) return [];
  return features.flatMap((feature) => {
    const attributes = feature?.attributes || {};
    const paths = (feature?.geometry?.paths || [])
      .map((path) =>
        path
          .filter(
            (point) =>
              Array.isArray(point) &&
              Number.isFinite(Number(point[0])) &&
              Number.isFinite(Number(point[1])),
          )
          .map(([lon, lat]) => [Number(lon), Number(lat)]),
      )
      .filter((path) => path.length >= 2);
    if (!paths.length) return [];
    return [{
      id: String(attributes.OBJECT_ID ?? attributes.OBJECTID ?? attributes.DATA_ID ?? ""),
      dataId: Number.isFinite(Number(attributes.DATA_ID))
        ? Number(attributes.DATA_ID)
        : null,
      level: Number.isFinite(Number(attributes.LEVEL_NO))
        ? Number(attributes.LEVEL_NO)
        : null,
      condition: String(attributes.ROAD_COND_CODE || "unknown")
        .trim()
        .toLowerCase(),
      paths,
    }];
  });
}

export function parseMoDotDate(value) {
  const match = /^(\d{1,2})-([A-Z]{3})-(\d{4})$/i.exec(String(value || "").trim());
  if (!match) return null;
  const month = months.get(match[2].toUpperCase());
  if (month === undefined) return null;
  const date = new Date(Date.UTC(Number(match[3]), month, Number(match[1]), 12));
  if (
    date.getUTCFullYear() !== Number(match[3]) ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== Number(match[1])
  )
    return null;
  return date.toISOString().slice(0, 10);
}

export function targetDayWorkZones(features, targetDate, sourceLayer) {
  if (!Array.isArray(features) || !/^\d{4}-\d\d-\d\d$/.test(targetDate || ""))
    return [];
  const events = [];
  for (const feature of features) {
    const a = feature?.attributes || {};
    if (!/^ST\.?\s*CHARLES$/i.test(String(a.COUNTY_NAME || "").trim())) continue;
    if (String(a.STATUS || "").trim().toUpperCase() !== "ACTIVE") continue;
    const startDate = parseMoDotDate(a.START_DATE);
    const endDate = parseMoDotDate(a.END_DATE);
    if (!startDate || !endDate || targetDate < startDate || targetDate > endDate)
      continue;
    const direction = String(a.DIRECTION || "").trim();
    const route = [a.DESIGNATION, a.TRAVELWAY_NAME, direction]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(" ");
    if (!route) continue;
    const lanes = Number.parseInt(a.NUMBER_LANES_CLOSED, 10);
    events.push({
      id: String(a.ID ?? a.OBJECTID ?? ""),
      route,
      county: "St. Charles",
      kind: sourceLayer === 29 ? "Road closure" : "Work zone",
      workType: String(a.WORK_TYPE || "Road work").trim(),
      impact: String(a.LEVEL_OF_IMPACT || "Impact not reported").trim(),
      lanesClosed: Number.isFinite(lanes) ? lanes : null,
      status: "ACTIVE",
      startDate,
      endDate,
      startTime: String(a.START_TIME || "").trim() || null,
      endTime: String(a.END_TIME || "").trim() || null,
      location:
        [a.BEG_REF_PT, a.END_REF_PT]
          .map((part) => String(part || "").trim())
          .filter(Boolean)
          .join(" → ") || null,
      lastChanged: String(a.LAST_CHANGED_DATE || "").trim() || null,
      sourceLayer,
      source: modotWorkZoneLayer + "/" + sourceLayer,
    });
  }
  const unique = new Map();
  for (const event of events) {
    const key = `${event.id}:${event.route}`;
    if (!unique.has(key) || event.kind === "Road closure") unique.set(key, event);
  }
  return [...unique.values()].sort(
    (a, b) =>
      Number(b.kind === "Road closure") - Number(a.kind === "Road closure") ||
      a.route.localeCompare(b.route),
  );
}

function extentParams(areas, configuredEnvelope = null) {
  const envelope = configuredEnvelope || ruralEnvelope(areas);
  if (!envelope) return null;
  return {
    geometry: [envelope.xmin, envelope.ymin, envelope.xmax, envelope.ymax].join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
  };
}

async function queryLayer(fetchFn, baseUrl, layer, params) {
  const url = new URL(baseUrl + "/" + layer + "/query");
  url.search = new URLSearchParams({
    where: "1=1",
    outFields: params.outFields,
    returnGeometry: params.returnGeometry ? "true" : "false",
    ...extentParams(params.areas, params.envelope),
    f: "json",
  }).toString();
  const response = await fetchFn(url.href, {
    signal: AbortSignal.timeout(12000),
    redirect: "error",
    headers: {
      Accept: "application/json",
      "User-Agent": "SnowDayIntel/3.4 (local personal weather dashboard)",
    },
  });
  if (!response.ok) throw Error("MoDOT ArcGIS layer " + layer + " HTTP " + response.status);
  const body = await response.json();
  if (body.error) throw Error("MoDOT ArcGIS layer " + layer + " query failed");
  if (!Array.isArray(body.features) || body.exceededTransferLimit)
    throw Error("MoDOT ArcGIS layer " + layer + " returned incomplete data");
  return body.features;
}

const layerCache = new Map();
const layerPending = new Map();
const layerCacheMs = 10 * 60_000;

async function cachedLayer(fetchFn, baseUrl, layer, params, now) {
  const key =
    baseUrl +
    "/" +
    layer +
    ":" +
    JSON.stringify(extentParams(params.areas, params.envelope));
  const cached = layerCache.get(key);
  if (cached && now >= Date.parse(cached.checkedAt) && now - Date.parse(cached.checkedAt) < layerCacheMs)
    return cached;
  if (layerPending.has(key)) return layerPending.get(key);
  const pending = (async () => {
    try {
      const features = await queryLayer(fetchFn, baseUrl, layer, params);
      const result = { features, checkedAt: new Date(now).toISOString(), error: null };
      layerCache.set(key, result);
      return result;
    } catch (error) {
      if (cached)
        return { ...cached, error: error?.message || "MoDOT layer unavailable" };
      throw error;
    } finally {
      layerPending.delete(key);
    }
  })();
  layerPending.set(key, pending);
  return pending;
}

export async function fetchMoDotArcgis({
  fetchFn = fetch,
  now = Date.now(),
  districtConfig = district,
  targetDate,
} = {}) {
  const radiusMiles = districtConfig.decisionSupport?.ruralRoadRadiusMiles || 5;
  const roadMapEnvelope = districtConfig.decisionSupport?.roadMapEnvelope || null;
  const areas = makeAreas(districtConfig, radiusMiles);
  const mapExtent = roadMapEnvelope || ruralEnvelope(areas);
  const checkedAt = new Date(now).toISOString();
  const unavailable = (source, error) => ({
    source,
    checkedAt,
    stale: true,
    observationTimeAvailable: false,
    mapFeatures: [],
    extent: mapExtent,
    error: error?.message || "No rural coverage configured",
  });
  if (!areas.length)
    return {
      checkedAt,
      radiusMiles,
      winter: unavailable(modotWinterLayer),
      workZones: unavailable(modotWorkZoneLayer),
    };

  const winterRequest = cachedLayer(fetchFn, travelerService, "26", {
    areas,
    envelope: roadMapEnvelope,
    returnGeometry: true,
    outFields: "ROAD_COND_CODE,OBJECT_ID,DATA_ID,LEVEL_NO",
  }, now);
  const workZoneRequests = [29, 33, 34].map((layer) =>
    cachedLayer(fetchFn, dataService, String(layer), {
      areas,
      returnGeometry: false,
      outFields:
        "ID,OBJECTID,COUNTY_NAME,TRAVELWAY_NAME,DESIGNATION,DIRECTION,START_DATE,END_DATE,START_TIME,END_TIME,WORK_TYPE,NUMBER_LANES_CLOSED,STATUS,LEVEL_OF_IMPACT,BEG_REF_PT,END_REF_PT,LAST_CHANGED_DATE",
    }, now).then((result) => ({ layer, ...result })),
  );
  const [winterResult, ...workZoneResults] = await Promise.allSettled([
    winterRequest,
    ...workZoneRequests,
  ]);
  const winter =
    winterResult.status === "fulfilled"
      ? {
          ...aggregateWinterConditions(
            winterResult.value.features,
            areas,
            winterResult.value.checkedAt,
          ),
          extent: mapExtent,
          error: winterResult.value.error,
        }
      : unavailable(modotWinterLayer, winterResult.reason);
  const successfulLayers = workZoneResults
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
  const events = targetDate
    ? successfulLayers.flatMap(({ layer, features }) =>
        targetDayWorkZones(features, targetDate, layer),
      )
    : [];
  const workZoneErrors = workZoneResults
    .filter((result) => result.status === "rejected")
    .map((result) => String(result.reason?.message || "MoDOT work-zone query failed"));
  const availableWorkZoneLayers = successfulLayers.filter(({ error }) => !error);
  const workZonesComplete =
    workZoneResults.length === 3 &&
    availableWorkZoneLayers.length === 3 &&
    workZoneErrors.length === 0;
  return {
    checkedAt,
    radiusMiles,
    winter,
    workZones: {
      source: modotWorkZoneLayer,
      checkedAt,
      stale: availableWorkZoneLayers.length === 0,
      targetDate: targetDate || null,
      events,
      complete: workZonesComplete,
      partial: !workZonesComplete,
      errors: [
        ...workZoneErrors,
        ...successfulLayers.map(({ layer, error }) =>
          error ? `Layer ${layer}: ${error}` : null,
        ).filter(Boolean),
      ],
      layerCheckedAt: Object.fromEntries(
        successfulLayers.map(({ layer, checkedAt: layerAt }) => [layer, layerAt]),
      ),
    },
  };
}

export function ageMoDotArcgis(snapshot, now = Date.now(), maxAge = 30 * 60000) {
  if (!snapshot) return snapshot;
  const stale = (entry) =>
    !Number.isFinite(Date.parse(entry?.checkedAt)) ||
    Date.parse(entry.checkedAt) > now ||
    now - Date.parse(entry.checkedAt) >= maxAge ||
    Boolean(entry.error);
  return {
    ...snapshot,
    stale: stale({ checkedAt: snapshot.checkedAt }),
    winter: snapshot.winter
      ? { ...snapshot.winter, stale: stale(snapshot.winter) }
      : null,
    workZones: snapshot.workZones
      ? {
          ...snapshot.workZones,
          stale:
            snapshot.workZones.stale ||
            Object.values(snapshot.workZones.layerCheckedAt || {}).length !== 3 ||
            Object.values(snapshot.workZones.layerCheckedAt || {}).some((checkedAt) =>
              stale({ checkedAt }),
            ),
        }
      : null,
  };
}
