import {test} from "node:test";
import assert from "node:assert/strict";
import { currentWeather } from "./public/sky.mjs";
import { analogues } from "./historical/skills.mjs";
import { local } from "./historical/archive.mjs";
import { priorSeason } from "./research.mjs";
import { seasonTable } from "./public/lab.mjs";
const now = local("2026-12-15", 18);
const time = minutes => new Date(now + minutes * 60000).toISOString();
const point = {
  issuedAt: time(-120), retrievedAt: time(-10),
  hours: [-60,0,60].map((m,i)=>({startTime:time(m),temperature:32-i})),
  observation:{station:"KSTL",temperatureF:29,observedAt:time(-20)}
};
test("Station display survives forecast failure, drops expired observations and expired hours",()=>{
  assert.equal(currentWeather(point,now).temperature,29);
  assert.equal(currentWeather({...point,retrievedAt:time(-40)},now).temperature,29);
  for(const observedAt of [time(-91),time(2)]) {
    const result=currentWeather({...point,observation:{...point.observation,observedAt}},now);
    assert.equal(result.temperature,31);
    assert.equal(result.hours.length,2);
  }
  assert.equal(currentWeather({...point,observation:null,hours:point.hours.slice(2)},now).temperature,undefined);
});
const day="2026-01-26";
const row = { day, horizon:"12:00", mode:"ndfd-proxy", confirmedAt:time(-60),
  earliest:new Date(local(day,-10)).toISOString(), cutoff:new Date(local(day,-12)).toISOString(),
  verified:true,status:"AMI",weather:true,y:1,low:12,snow:0,ruralSnow:0,ice:0,v2:0.02,
  reason:"earliest public notice time unverified",announcementTimeVerified:false };
const f={targetDate:"2026-12-16",status:"Live",areas:[{rural:true,amounts:[0,0,0,0],eveningSnow:0,low:12}]};
test("Exploratory weather comparisons exclude unknowns, late forecasts, future evidence and shorter leads",()=>{
  const matches=analogues([row],f,now);
  assert.equal(matches.length,1);
  assert.equal(matches[0].eligible,false);
  for(const patch of [{verified:false},{earliest:row.cutoff},{confirmedAt:time(5)},{status:"Unknown"},
    {earliest:null},{cutoff:new Date(local(day,-3)).toISOString(),earliest:new Date(local(day)).toISOString()}])
    assert.equal(analogues([{...row,...patch}],f,now).length,0);
});
test("Prior year separates station depth from forecast and suppresses post-notice scores",()=>{
  const season=priorSeason([row,{...row,day:"2026-01-27",earliest:row.cutoff},
    {...row,day:"2024-01-01"}],[{day,depth:8}],[],f.targetDate,now);
  assert.equal(season.days.length,2);
  assert.equal(season.days[0].depth,8);
  assert.equal(season.days[0].replay,2);
  assert.equal(season.days[1].replay,null);
  assert.match(seasonTable(season),/2025–26/);
});
