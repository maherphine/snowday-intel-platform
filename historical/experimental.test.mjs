import test from "node:test";
import assert from "node:assert/strict";
import {fit,grouped,label,lagged,run} from "./experimental.mjs";
const c={scheduled:true,version:"reviewed"};
test("Inferred negatives require a real schedule and no contrary evidence",()=>{
  assert.equal(label(c).inferred,true);
  assert.equal(label({...c,scheduled:false}),null);
  assert.equal(label({...c,version:"official-outcome-confirmed"}),null);
  assert.equal(label(c,null,[{status:"Closed"}]),null);
  assert.equal(label(c,{status:"Unknown"}),null);
  assert.equal(label(c,{status:"AMI",weather:false}),null);
  assert.equal(label(c,{status:"Closed",weather:true}).y,1);
  assert.equal(label(c,{status:"Early release"}).y,0);
  assert.equal(label(c,{status:"Open"},[{status:"Closed"}]),null);
});
test("Daily history excludes final totals on the target and previous day",()=>{
  const station=new Map([["2025-01-01",{SNOW:1}],["2025-01-02",{SNOW:2,SNWD:2,TMAX:28}],
    ["2025-01-03",{SNOW:100}],["2025-01-04",{SNOW:200}]]);
  assert.deepEqual(lagged("2025-01-04",station),{depth:2,recentSnow:3,cold:4});
  station.delete("2025-01-01");
  assert.equal(lagged("2025-01-04",station),null);
});
const rows=grouped([2023,2024,2025].flatMap(year=>[0,1,1].map((y,i)=>({
  year,day:year+"-12-0"+(i+1),y,inferred:!y,low:y?10:40
}))));
test("One storm gets one training weight and assumed days can be removed",()=>{
  assert.equal(rows[1].eventId,rows[2].eventId);
  assert.equal(fit(rows,["low"],0),null);
  const m=fit(rows,["low"],1);
  assert.equal(m.artifact.center[0],25);
  assert.equal(m.score({low:-100}),m.score({low:10}));
});
test("Later winters and later outcomes cannot influence prior test forecasts",()=>{
  const result=run(rows,["low"])[2].folds[0];
  const edited=rows.map(r=>r.year===2025?{...r,low:500}:r);
  assert.deepEqual(run(edited,["low"])[2].folds[0],result);
  assert.equal(result.oneCorrection.length,2);
  assert.equal(result.train,3);
  assert.equal(result.inferred,1);
});
