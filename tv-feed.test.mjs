import test from "node:test";
import assert from "node:assert/strict";
import { snapshot,tvTrials } from "./tv-feed.mjs";
import { signals } from "./signals.mjs";
test("TV only receives public outcome and report summaries", () => {
  const s = snapshot({
    points: [],
    monitor: { checked: "now", sources: ["private"] },
    outcome: { outcome: "AMI", source: "private" },
    todayDecision: {
      outcome: "AMI",
      targetDate: "2026-12-14",
      source: "official",
      provider: "Francis Howell",
      verified: true,
    },
    history: ["private"],
    forecast: { probability: 48 },
  });
  assert.ok(!JSON.stringify(s).includes("private"));
  assert.equal(s.forecast.probability, 48);
  assert.equal(s.outcome.outcome, "AMI");
  assert.deepEqual(s.todayDecision, {
    outcome: "AMI",
    targetDate: "2026-12-14",
    source: "official",
    provider: "Francis Howell",
    verified: true,
  });
});
test("TV receives closure-feed health and reviewed public reports without provider secrets", () => {
  const s = snapshot({
    points: [],
    forecast: { probability: 12, targetDate: "2026-12-15" },
    monitor: {
      checked: "2026-12-14T18:00:00.000Z",
      sources: [
        {
          key: "district",
          name: "Francis Howell",
          url: "https://fhsdschools.org/",
          state: "review",
          checked: "2026-12-14T18:00:00.000Z",
          lastSuccess: "2026-12-14T18:00:00.000Z",
          reports: [
            { date: "2026-12-15", status: "AMI", text: "Remote learning" },
          ],
          token: "secret-token",
          retryAt: "private-retry-state",
        },
      ],
    },
  });
  assert.equal(s.monitor.sources[0].name, "Francis Howell");
  assert.equal(s.monitor.sources[0].state, "review");
  assert.equal(s.monitor.sources[0].reports[0].status, "AMI");
  assert.ok(!JSON.stringify(s).includes("secret-token"));
  assert.ok(!JSON.stringify(s).includes("private-retry-state"));
});
test("refreeze flag needs wet wording above freezing followed by a freeze", () => {
  const now = Date.parse("2026-12-14T00:00Z");
  const point = {
    snow: [],
    observation: {
      observedAt: new Date(now - 2 * 3600000).toISOString(),
      windMph: 10,
    },
    hours: [2, 3, 9].map((i) => ({
      startTime: "2026-12-14T0" + i + ":00-06:00",
      endTime: "2026-12-14T0" + (i + 1) + ":00-06:00",
      temperature: i === 2 ? 35 : 31,
      temperatureUnit: "F",
      shortForecast: i === 2 ? "Rain" : "Cloudy",
    })),
  };
  const result = signals(point, "2026-12-14", now);
  assert.equal(result.refreeze, point.hours[1].startTime);
  assert.equal(result.wind, null);
  assert.equal(result.peak, null);
  point.hours[0].shortForecast = "Cloudy";
  assert.equal(signals(point, "2026-12-14", now).refreeze, null);
});

test("TV trials require the same reviewed forecast, current scores and no official call",()=>{
  const state={forecast:{id:42,status:"Live",targetDate:"2026-12-17",review:{},probability:6},revision:3};
  const report={target:"2026-12-17",revision:3,trial:{trained:254},competition:{run:42,day:"2026-12-17",validUntil:200,
    results:{Morning:{probability:6},"Winter fit":{probability:3},"Rural fit":{probability:2}}}};
  assert.deepEqual(tvTrials(state,report,100),{day:report.target,expires:200,weather:3,rural:2,stress:null,trained:254});
  assert.equal(tvTrials(state,report,200),null);
  assert.equal(tvTrials({...state,outcome:{}},report,100),null);
  assert.equal(tvTrials({...state,revision:4},report,100),null);
  report.competition.run=43;
  assert.equal(tvTrials(state,report,100),null);
});
