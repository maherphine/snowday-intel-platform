import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateWinterConditions,
  ageMoDotArcgis,
  fetchMoDotArcgis,
  parseMoDotDate,
  ruralEnvelope,
  targetDayWorkZones,
} from "./modot-arcgis.mjs";

const areas = [
  { name: "New Melle", lat: 38.7103, lon: -90.8799, radiusMiles: 5 },
  { name: "Defiance", lat: 38.6303, lon: -90.7812, radiusMiles: 5 },
];

test("rural road envelope covers the configured buffers and segment summaries use distance", () => {
  const envelope = ruralEnvelope(areas);
  assert.ok(envelope.xmin < -90.9 && envelope.xmax > -90.7);
  const winter = aggregateWinterConditions(
    [
      {
        attributes: { ROAD_COND_CODE: "PARTLY COVERED", OBJECT_ID: 1 },
        geometry: { paths: [[[-90.881, 38.7103], [-90.877, 38.7103]]] },
      },
      {
        attributes: { ROAD_COND_CODE: "MOSTLY CLEAR" },
        geometry: { paths: [[[-90.88, 39.0], [-90.87, 39.0]]] },
      },
    ],
    areas,
    "2026-12-14T15:00:00.000Z",
  );
  assert.equal(winter.areas[0].segmentCount, 1);
  assert.equal(winter.areas[0].worstCondition, "partly covered");
  assert.equal(winter.areas[0].nearest.condition, "partly covered");
  assert.equal(winter.observationTimeAvailable, false);
  assert.deepEqual(winter.mapFeatures[0], {
    id: "1",
    dataId: null,
    level: null,
    condition: "partly covered",
    paths: [[[-90.881, 38.7103], [-90.877, 38.7103]]],
  });
  assert.equal(winter.areas[1].segmentCount, 0);
});

test("MoDOT dates and work-zone filtering keep only active St. Charles records for target day", () => {
  assert.equal(parseMoDotDate("14-DEC-2026"), "2026-12-14");
  assert.equal(parseMoDotDate("31-FEB-2026"), null);
  const events = targetDayWorkZones(
    [
      {
        attributes: {
          ID: "local-1",
          COUNTY_NAME: "St. Charles",
          STATUS: "ACTIVE",
          DESIGNATION: "IS 64",
          DIRECTION: "E",
          START_DATE: "01-DEC-2026",
          END_DATE: "01-JAN-2027",
          WORK_TYPE: "Shoulder work",
          NUMBER_LANES_CLOSED: "1",
          LEVEL_OF_IMPACT: "EXPECT DELAYS",
          CONTRACTOR_NAME: "Private value must not leave the parser",
          PHONE: "555-0100",
        },
      },
      {
        attributes: {
          ID: "old",
          COUNTY_NAME: "St. Charles",
          STATUS: "ACTIVE",
          DESIGNATION: "MO 94",
          START_DATE: "01-DEC-2026",
          END_DATE: "10-DEC-2026",
        },
      },
      {
        attributes: {
          ID: "other-county",
          COUNTY_NAME: "Warren",
          STATUS: "ACTIVE",
          DESIGNATION: "MO 94",
          START_DATE: "01-DEC-2026",
          END_DATE: "01-JAN-2027",
        },
      },
    ],
    "2026-12-15",
    33,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].route, "IS 64 E");
  assert.equal(events[0].lanesClosed, 1);
  assert.equal(events[0].impact, "EXPECT DELAYS");
  assert.equal("CONTRACTOR_NAME" in events[0], false);
  assert.equal("PHONE" in events[0], false);
});

test("live ArcGIS requests use the correct services and only allowlisted fields", async () => {
  const requested = [];
  const workZone = {
    ID: "live-1",
    COUNTY_NAME: "St. Charles",
    STATUS: "ACTIVE",
    DESIGNATION: "IS 64",
    DIRECTION: "E",
    START_DATE: "01-DEC-2026",
    END_DATE: "01-JAN-2027",
    WORK_TYPE: "Shoulder work",
    NUMBER_LANES_CLOSED: "1",
    LEVEL_OF_IMPACT: "EXPECT DELAYS",
  };
  const result = await fetchMoDotArcgis({
    now: Date.now(),
    targetDate: "2026-12-15",
    districtConfig: {
      decisionSupport: {
        ruralRoadRadiusMiles: 5,
        roadMapEnvelope: { xmin: -91.02, ymin: 38.45, xmax: -90.3, ymax: 39.02 },
      },
      locations: [
        ["St. Charles", 38.7881, -90.4974, false],
        ["New Melle", 38.7103, -90.8799, true],
        ["Defiance", 38.6303, -90.7812, true],
      ],
    },
    fetchFn: async (url) => {
      requested.push(new URL(url));
      const layer = /MapServer\/(\d+)\/query/.exec(url)?.[1];
      const features = layer === "26"
        ? [{
            attributes: { ROAD_COND_CODE: "PARTLY COVERED" },
            geometry: { paths: [[[-90.881, 38.7103], [-90.877, 38.7103]]] },
          }]
        : layer === "33"
          ? [{ attributes: workZone }]
          : [];
      return {
        ok: true,
        status: 200,
        json: async () => ({ features }),
      };
    },
  });
  assert.equal(requested.length, 4);
  assert.ok(requested.some((url) => url.pathname.endsWith("TravelerInformationMod/MapServer/26/query")));
  assert.ok(requested.some((url) => url.pathname.endsWith("TravelerInformationData/MapServer/33/query")));
  for (const url of requested) {
    const fields = url.searchParams.get("outFields");
    assert.doesNotMatch(fields, /CONTRACTOR|PHONE|EMAIL|PERSON/i);
    assert.equal(url.searchParams.get("returnGeometry"), url.pathname.includes("MapServer/26/") ? "true" : "false");
    if (url.pathname.endsWith("MapServer/26/query")) {
      assert.equal(url.searchParams.get("geometry"), "-91.02,38.45,-90.3,39.02");
      assert.match(fields, /LEVEL_NO/);
    }
  }
  assert.equal(result.winter.areas[0].segmentCount, 1);
  assert.equal(result.winter.mapFeatures.length, 1);
  assert.equal(result.winter.extent.xmin, -91.02);
  assert.equal(result.workZones.events.length, 1);
  assert.equal(result.workZones.events[0].route, "IS 64 E");
  assert.ok(result.workZones.layerCheckedAt[33]);
});

test("MoDOT summaries become stale as their feed-check timestamps age", () => {
  const snapshot = {
    checkedAt: "2026-12-14T14:00:00.000Z",
    winter: { checkedAt: "2026-12-14T14:00:00.000Z", areas: [] },
    workZones: {
      checkedAt: "2026-12-14T14:00:00.000Z",
      layerCheckedAt: { 33: "2026-12-14T14:00:00.000Z" },
    },
  };
  const aged = ageMoDotArcgis(snapshot, Date.parse("2026-12-14T14:31:00.000Z"));
  assert.equal(aged.winter.stale, true);
  assert.equal(aged.workZones.stale, true);
});
