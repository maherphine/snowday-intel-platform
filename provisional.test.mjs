import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { trial, replayTrial } from "./provisional.mjs";
import { initialize, iso } from "./publication.mjs";
import { readPublished, scorePublished } from "./historical/skills.mjs";
import { district } from "./districts.mjs";

const day = "2026-12-14", now = Date.parse("2026-12-14T01:00Z");
const x = {day,base:2,snow:0,ruralSnow:0,low:18,ice:false};
const prior = {day:"2026-12-13",verified:true,weather:true,status:"AMI",announcedAt:iso(now-1)};
const road = {condition:"covered",corridorCategory:"rural connector",
  observedAt:iso(now-60000),expiresAt:iso(now+3600000)};
test("Recovery and road risks use independent timestamps and avoid stacking",()=>{
  const run = (p,s) => trial(x,[s],p,now);
  assert.equal(run(null,null).probability,2);
  assert.equal(run(prior,road).probability,run(null,road).probability);
  assert.ok(run(prior,null).probability>2);
  for(const patch of [{verified:false},{weather:false},{status:"Open"},{day},{announcedAt:iso(now+1)}])
    assert.equal(run({...prior,...patch},null).probability,2);
  for(const patch of [{stale:true},{expiresAt:iso(now)},{observedAt:iso(now+1)},{observedAt:iso(now-7200000)}])
    assert.equal(run(null,{...road,...patch}).probability,2);
  assert.ok(run(null,road).probability>run(null,{...road,corridorCategory:"interstate"}).probability);
});
test("Trial captures wider windows, missing coverage, and excludes post-notice replays",()=>{
  const weather = {...x,stormSnow:2,ruralStormSnow:3};
  const result = trial(weather,[],null,now);
  assert.ok(result.probability>2);
  assert.equal(result.effects.dismissal,null);
  assert.equal(trial({...weather,schoolDaySnow:2,ruralSchoolDaySnow:3},[],null,now).probability,result.probability);
  const r = {verified:true,mode:"ndfd-proxy",v2:.02,day,cutoff:iso(now),earliest:iso(now+1),featureRecord:{features:weather}};
  assert.equal(replayTrial(r,[]).probability,result.probability);
  assert.equal(replayTrial({...r,earliest:iso(now)},[]),null);
  assert.equal(replayTrial({...r,verified:false},[]),null);
});
test("A road-only update pairs with the same publication, then a verified call freezes the trial",t=>{
  const db = new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const store=initialize(db);
  const state={checkedAt:iso(now),errors:[],points:district.locations.map(([name,,,rural])=>({
    name,rural,grid:"grid",source:"hourly",gridAt:iso(now),issuedAt:iso(now),retrievedAt:iso(now),alerts:[],
    hours:Array.from({length:9},(_,i)=>({temperature:18,temperatureUnit:"F",shortForecast:"Cloudy",
      startTime:iso(now+(i+5)*3600000)})),
    snow:[{validTime:iso(now+5*3600000)+"/PT12H",value:0}]
  }))};
  const first=store.publish(state,day,now-1000,"weather").forecast;
  state.roads={segments:[road]};
  const next=store.publish(state,day,now,"roads").forecast;
  assert.equal(first.id,next.id);
  assert.equal(first.probability,next.probability);
  assert.ok(next.provisional.probability>first.provisional.probability);
  const d={verified:true,weather:true,outcome:"AMI",announcementTimeVerified:true,
    announcementChannels:["email","website"],announcedAt:iso(now+60000)};
  db.prepare("INSERT INTO history(district,day,kind,time,payload) VALUES(?,?,'outcome',?,?)")
    .run(district.name,day,iso(now+60000),JSON.stringify(d));
  assert.equal(store.publish(state,day,now+61000,"roads").forecast.provisional,null);
  const ledger=readPublished(db);
  const pair=scorePublished(ledger,now+120000).checkpoints[1].paired;
  assert.equal(pair.provisional.n,1);
  assert.ok(pair.provisional.brier<pair.baseline.brier);
  ledger[0].trials.clear();
  assert.equal(scorePublished(ledger,now+120000).checkpoints[1].paired.baseline.n,0);
});
