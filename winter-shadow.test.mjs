import test from "node:test";
import assert from "node:assert/strict";
import {streak,predict,accessStress,shadow} from "./winter-shadow.mjs";
import {district} from "./districts.mjs";
import {fit,grouped,termCheck} from "./historical/experimental.mjs";
const day="2026-12-16",now=Date.parse("2026-12-15T19:00Z");
test("Streaks require contiguous pre-cutoff weather decisions",()=>{
  const rows=new Map(["15","14","12"].map(n=>["2026-12-"+n,{status:"AMI",weather:true,announcedAt:"2026-12-"+n+"T10:00Z"}]));
  assert.equal(streak(day,now,rows),2);
  rows.get("2026-12-14").weather=false;
  assert.equal(streak(day,now,rows),1);
  rows.get("2026-12-15").announcedAt=new Date(now).toISOString();
  assert.equal(streak(day,now,rows),0);
});
test("Bounded fit scores match the offline artifact and missing inputs withhold",()=>{
  const m=fit(grouped([{day:"2025-01-01",low:3,y:1},{day:"2025-01-05",low:34,y:0}]),["low"],0.5);
  for(const low of [-20,19,45])assert.equal(predict(m.artifact,{low}),Math.round(100*m.score({low})));
  assert.equal(predict(m.artifact,{}),null);
});
test("Rural stress requires measured evidence and handles thaw and refreeze separately",()=>{
  const s={roads:[],rural:[{hours:18,frozen:8}],low:20,base:2,count:2};
  assert.equal(accessStress(s),null);
  const thaw=accessStress({...s,depth:4});
  s.rural[0].refreeze=true;
  assert.ok(accessStress({...s,depth:4}).value>thaw.value);
  assert.equal(accessStress({...s,roads:[{corridorCategory:"highway",condition:"closed"}]}),null);
});
test("Official outcomes, stale evidence and incomplete evening snow prevent live trial scores",()=>{
  const artifact={district:district.name,version:1,through:"2026-03-31",created:new Date(now).toISOString(),
    models:{forecast:{fields:["low"],bounds:{low:[0,40]},center:[20],scale:[5],weights:[0,1]}}};
  const f={targetDate:day,status:"Live",probability:2,review:{},areas:district.locations.map(([name])=>({name,eveningSnow:0})),
    provisional:{checkedAt:artifact.created,base:2,inputs:{day,ice:false,low:20,snow:0,ruralSnow:0}}};
  assert.equal(shadow({forecast:f},[],now,artifact).values.forecast,50);
  assert.deepEqual(shadow({forecast:f,outcome:{}},[],now,artifact).values,{});
  assert.deepEqual(shadow({forecast:f},[],now+1800000,artifact).values,{});
  f.areas[0].eveningSnow=null;
  assert.deepEqual(shadow({forecast:f},[],now,artifact).values,{});
});

test("Leadership comparisons require weather overlap and retain evidence uncertainty",()=>{
  const a={day:"2025-02-12",snow:1,ruralSnow:2,eveningSnow:0,low:20,ice:1,y:1,inferred:false};
  const b={...a,day:"2026-01-12",inferred:true,y:0};
  const pairs=termCheck([a,b,{...b,day:"2026-01-19"}])[0].pairs;
  assert.equal(pairs.length,1);
  assert.equal(pairs[0].inferred,true);
  assert.equal(termCheck([a,{...b,ice:0}])[0].pairs.length,0);
});
