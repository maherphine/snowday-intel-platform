import test from "node:test";
import assert from "node:assert/strict";
import { makeRoadProjection, roadConditionColor } from "./public/road-map.mjs";

test("road condition map uses distinct, stable colors for every MoDOT status", () => {
  assert.notEqual(roadConditionColor("clear"), roadConditionColor("mostly clear"));
  assert.notEqual(roadConditionColor("partly covered"), roadConditionColor("covered"));
  assert.notEqual(roadConditionColor("covered"), roadConditionColor("closed"));
  assert.equal(roadConditionColor("unexpected"), roadConditionColor("unknown"));
});

test("regional map projection fits valid FHSD coordinates and rejects invalid extents", () => {
  const project = makeRoadProjection(
    { xmin: -91.02, ymin: 38.45, xmax: -90.3, ymax: 39.02 },
    1000,
    520,
  );
  assert.equal(typeof project, "function");
  const projected = project([-90.8799, 38.7103]);
  assert.ok(projected[0] > 0 && projected[0] < 1000);
  assert.ok(projected[1] > 0 && projected[1] < 520);
  assert.equal(makeRoadProjection({ xmin: 2, ymin: 2, xmax: 1, ymax: 3 }), null);
  assert.equal(project([Number.NaN, 0]), null);
});
