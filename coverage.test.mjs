import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inside } from "./coverage.mjs";
import { districts } from "./districts.mjs";
test("FHSD coverage is tied to the configured points, with external comparators labeled", () => {
  const {
    features: [district, ...sites],
    routes,
  } = JSON.parse(
    readFileSync(new URL("./fhsd-coverage.geojson", import.meta.url)),
  );
  assert.equal(district.properties.GEOID, "2928950");
  assert.equal(sites.length, districts.fhsd.locations.length);
  for (const [name, lat, lon] of districts.fhsd.locations) {
    const point = sites.find((site) => site.properties.name === name);
    assert.deepEqual(point.geometry.coordinates, [lon, lat]);
    assert.equal(
      inside([lon, lat], district.geometry.coordinates),
      point.properties.inGeneralizedDistrict,
    );
  }
  for (const name of ["94", "D", "DD"])
    assert.equal(routes[name].hasVertexInDistrict, true);
});
