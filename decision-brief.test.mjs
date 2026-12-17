import test from "node:test";
import assert from "node:assert/strict";
import { decisionBrief } from "./decision-brief.mjs";

const target = "2026-12-15";
const district = {
  name: "Francis Howell",
  zone: "America/Chicago",
  official: "https://www.fhsdschools.org/",
  decisionSupport: {
    roadCheckStart: "03:30",
    decisionTarget: "05:00",
    guidanceUrl: "https://www.fhsdschools.org/weather",
    roadScope: "D, DD and 94 sections only; no bus-route coverage.",
  },
};
const area = (name, rural, amounts, low = 24, ice = false) => ({
  name,
  rural,
  amounts,
  low,
  ice,
});
const baseState = () => ({
  district,
  forecast: {
    targetDate: target,
    status: "Live",
    probability: 18,
    areas: [
      area("St. Charles", false, [0, 0, 0, 0]),
      area("New Melle", true, [0.2, 0.4, 0.8, 1.5], 22),
      area("Defiance", true, [0.3, 0.5, 1.0, 1.8], 20, true),
    ],
  },
  calendar: { verified: true, target: { scheduled: true } },
  guidance: {
    day: target,
    checked: "2026-12-14T15:00:00Z",
    rows: [
      { name: "GFS", mean: 0.6 },
      { name: "HRRR", mean: 1.1 },
      { name: "ICON", mean: 0.9 },
    ],
  },
  roads: {
    checked: "2026-12-14T15:00:00Z",
    segments: [
      {
        name: "Route D",
        condition: "partly covered",
        location: "RT T to MO 94",
        observedAt: "2026-12-14T15:00:00Z",
        expiresAt: "2026-12-14T17:00:00Z",
        stale: false,
      },
    ],
  },
});

test("brief separates the planning, rural forecast, model and road evidence", () => {
  const state = baseState();
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:30:00Z"));
  assert.equal(brief.targetDate, target);
  assert.equal(brief.calendar.verified, true);
  assert.equal(brief.timing.phase, "planning");
  assert.equal(brief.windows[2].sites[1].snowInches, 1.0);
  assert.deepEqual([brief.guidance.min, brief.guidance.max], [0.6, 1.1]);
  assert.equal(brief.roads.reports[0].name, "Route D");
  assert.match(brief.roads.scope, /no bus-route coverage/i);
  assert.equal(brief.probability, 18);
});

test("early-morning clock uses district timezone and passes without negative countdown", () => {
  const state = baseState();
  const duringReview = decisionBrief(
    state,
    Date.parse("2026-12-15T09:00:00Z"), // 3:00 AM CT
  );
  assert.equal(duringReview.timing.phase, "planning");
  const targetPassed = decisionBrief(
    state,
    Date.parse("2026-12-15T11:30:00Z"), // 5:30 AM CT
  );
  assert.equal(targetPassed.timing.phase, "target-passed");
  assert.match(targetPassed.timing.detail, /not a deadline/i);
  assert.ok(targetPassed.timing.minutesToTarget < 0);
});

test("expired or stale road reports never appear as current evidence", () => {
  const state = baseState();
  state.roads.segments.push({
    name: "Route DD",
    condition: "covered",
    observedAt: "2026-12-14T10:00:00Z",
    expiresAt: "2026-12-14T12:00:00Z",
    stale: false,
  });
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:00:00Z"));
  assert.deepEqual(brief.roads.reports.map((row) => row.name), ["Route D"]);
});

test("contradictory snow and roadway signals are surfaced without changing the probability", () => {
  const state = baseState();
  state.forecast.areas = [
    area("New Melle", true, [0, 0, 0, 0]),
    area("Defiance", true, [0, 0, 0, 0]),
  ];
  state.forecast.probability = 2;
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:30:00Z"));
  assert.ok(brief.review.some((row) => /Evidence differs/.test(row.text)));
  assert.equal(brief.probability, 2);
});

test("missing calendar, rural forecast and guidance are called out rather than treated as clear", () => {
  const state = baseState();
  state.calendar.verified = false;
  state.forecast.areas[1].amounts[2] = null;
  state.guidance.day = "2026-12-14";
  state.roads.segments = [];
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:30:00Z"));
  assert.equal(brief.calendar.verified, false);
  assert.ok(brief.review.some((row) => /Confirm that the target date/.test(row.text)));
  assert.ok(brief.review.some((row) => /missing amounts are not zero/.test(row.text)));
  assert.ok(brief.review.some((row) => /Multi-model guidance/.test(row.text)));
  assert.ok(brief.review.some((row) => /named FHSD-area MoDOT corridors/.test(row.text)));
});

test("model data from another target date is excluded", () => {
  const state = baseState();
  state.guidance.day = "2026-12-14";
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:30:00Z"));
  assert.deepEqual(brief.guidance.models, []);
  assert.ok(brief.review.some((row) => /unavailable or stale/.test(row.text)));
});

test("mapped rural road conditions and target-date MoDOT impacts reach the briefing without changing probability", () => {
  const state = baseState();
  state.roads.arcgis = {
    radiusMiles: 5,
    winter: {
      checkedAt: "2026-12-14T15:25:00Z",
      stale: false,
      observationTimeAvailable: false,
      areas: [
        {
          name: "New Melle",
          radiusMiles: 5,
          segmentCount: 5,
          counts: { clear: 0, "mostly clear": 3, "partly covered": 2, covered: 0, closed: 0 },
          nearest: { condition: "partly covered", distanceMiles: 0.03 },
          worstCondition: "partly covered",
        },
      ],
    },
    workZones: {
      checkedAt: "2026-12-14T15:25:00Z",
      stale: false,
      complete: true,
      partial: false,
      targetDate: target,
      events: [
        {
          kind: "Work zone",
          route: "IS 64 E",
          workType: "Shoulder work",
          impact: "EXPECT DELAYS",
          lanesClosed: 1,
          startDate: "2026-12-01",
          endDate: "2027-01-01",
          source: "https://mapping.modot.org/",
        },
      ],
      errors: [],
    },
  };
  state.district.decisionSupport = {
    ...state.district.decisionSupport,
    transportationUrl: "https://www.fhsdschools.org/programsservices/transportation",
    transportationAccessNote: "Assigned routes are in the Parent Portal.",
  };
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:30:00Z"));
  assert.equal(brief.roads.winter.areas[0].segmentCount, 5);
  assert.equal(brief.roads.winter.observationTimeAvailable, false);
  assert.equal(brief.roads.workZones.events[0].route, "IS 64 E");
  assert.equal(brief.transportation.url, state.district.decisionSupport.transportationUrl);
  assert.ok(brief.review.some((row) => /observation time/i.test(row.text)));
  assert.ok(brief.review.some((row) => /work-zone\/closure notice.*overlap/.test(row.text)));
  assert.equal(brief.probability, 18);
});

test("red-team briefing surfaces feed outages, official-source gaps, evening snow, alerts, and model disagreement", () => {
  const state = baseState();
  state.monitor = {
    checked: "2026-12-14T15:30:00Z",
    sources: [
      { key: "district", name: "Francis Howell", state: "unavailable", lastSuccess: null },
      { key: "ksdk", name: "KSDK", state: "unavailable" },
      { key: "firstalert", name: "First Alert", state: "no match", lastSuccess: "2026-12-14T15:30:00Z" },
      { key: "facebook", name: "Facebook", state: "manual", manual: true },
    ],
  };
  state.forecast.probability = 5;
  state.forecast.schoolDayTrial = 28;
  state.forecast.review = { sensitive: true };
  state.forecast.areas[1].eveningSnow = 0.7;
  state.forecast.areas[2].ice = true;
  state.guidance.rows = [
    { name: "GFS", mean: 3.0 },
    { name: "HRRR", mean: 3.5 },
    { name: "ICON", mean: 4.0 },
  ];
  state.points = [
    {
      name: "Defiance",
      alerts: [
        {
          event: "Winter Storm Warning",
          headline: "Heavy snow expected",
          sent: "2026-12-14T14:00:00Z",
          expires: "2026-12-15T18:00:00Z",
        },
      ],
    },
  ];
  const brief = decisionBrief(state, Date.parse("2026-12-14T15:30:00Z"));
  const messages = brief.review.map((row) => row.text).join("\n");
  assert.match(messages, /1 of 3 automatic feeds responded/);
  assert.match(messages, /official district website feed has never returned/);
  assert.match(messages, /shadow forecast.*higher/i);
  assert.match(messages, /sensitive to timing/i);
  assert.match(messages, /before midnight/);
  assert.match(messages, /freezing precipitation/);
  assert.match(messages, /active NWS winter-weather alert/i);
  assert.match(messages, /Independent model guidance averages/i);
  assert.equal(brief.probability, 5);
  assert.deepEqual(brief.closureMonitoring, {
    responding: 1,
    automatic: 3,
    checkedAt: "2026-12-14T15:30:00Z",
    officialWebsiteEverSucceeded: false,
  });
});

test("freezing rural conditions after a verified weather disruption flag unresolved route risk", () => {
  const state = baseState();
  const at = Date.parse("2026-12-14T15:30:00Z");
  const decision = { verified: true, weather: true, outcome: "AMI", targetDate: "2026-12-14" };
  const warns = patch => decisionBrief({
    ...state, priorWeatherDecision: { ...decision, ...patch },
  }, at).review.some(r => r.text.includes("remaining ice"));
  assert.ok(warns({}));
  for (const patch of [{verified:false}, {weather:false}, {outcome:"Open"},
    {targetDate:target}, {targetDate:"2026-12-10"}]) assert.equal(warns(patch), false);
});
