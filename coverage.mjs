// Offline evidence audit. This script does not run inside the web server.
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { districts } from "./districts.mjs";

const census =
  "https://tigerweb.geo.census.gov/arcgis/rest/services/Generalized_ACS2025/School/MapServer/5";
const dot =
  "https://mapsonline.modot.mo.gov/arcgis/rest/services/BaseMap/RoadsDynamic/MapServer";

async function query(layer, params) {
  const q = new URLSearchParams({
    f: "geojson",
    outSR: "4326",
    geometryPrecision: "5",
    ...params,
  });
  const r = await fetch(layer + "/query?" + q, {
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw Error("Map server HTTP " + r.status);
  const data = await r.json();
  if (data.error || data.exceededTransferLimit || !data.features?.length)
    throw Error("Missing or incomplete geometry from " + layer);
  return data.features;
}

export function inside([x, y], rings) {
  let hit = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = ring[i],
        [c, d] = ring[j];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
    }
  }
  return hit;
}

async function build() {
  const envelope = {
    geometry: "-90.96,38.54,-90.48,38.85",
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "NAME,FULL_NAME",
    maxAllowableOffset: "0.0003",
  };
  const [[boundary], mo, rt] = await Promise.all([
    query(census, { where: "GEOID='2928950'", outFields: "NAME,GEOID" }),
    query(dot + "/3", { ...envelope, where: "NAME='94'" }),
    query(dot + "/4", { ...envelope, where: "NAME in ('D','DD')" }),
  ]);
  if (
    boundary.geometry.type !== "Polygon" ||
    !boundary.properties.NAME.includes("Francis Howell")
  )
    throw Error("Review changed district geometry");
  boundary.properties.source = census;
  boundary.properties.vintage = "2025-01-01";
  const polygon = boundary.geometry.coordinates;
  const routes = {};
  for (const route of ["94", "D", "DD"]) {
    const lines = [...mo, ...rt].filter((f) => f.properties.NAME === route);
    if (!lines.length || lines.some((f) => f.geometry.type !== "LineString"))
      throw Error("Review changed route geometry");
    routes[route] = {
      source: dot + (route === "94" ? "/3" : "/4"),
      directions: lines.map((f) => f.properties.FULL_NAME).sort(),
      hasVertexInDistrict: lines.some((f) =>
        f.geometry.coordinates.some((p) => inside(p, polygon)),
      ),
    };
  }
  const points = districts.fhsd.locations.map(([name, lat, lon, rural]) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      name,
      rural,
      inGeneralizedDistrict: inside([lon, lat], polygon),
    },
  }));
  const output = {
    type: "FeatureCollection",
    routes,
    features: [boundary, ...points],
  };
  await writeFile(
    new URL("./fhsd-coverage.geojson", import.meta.url),
    JSON.stringify(output) + "\n",
  );
  console.log(
    routes,
    points.map((p) => p.properties),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await build();
