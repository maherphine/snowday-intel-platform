import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {parse,save,summarize} from "./historical/pavement.mjs";
import {summarizeSurface,parseSurface} from "./surface.mjs";
import {accessStress} from "./winter-shadow.mjs";
const H=3600000,now=Date.parse("2026-12-15T04:00Z");
const grids=()=>[[38.71,-90.88],[38.63,-90.78]].map(([latitude,longitude])=>({latitude,longitude,
  hourly_units:{time:"unixtime",shortwave_radiation:"W/m²",soil_temperature_0cm:"°F"},
  hourly:{time:Array.from({length:13},(_,i)=>(now+(i-6)*H)/1000),shortwave_radiation:Array(13).fill(0),soil_temperature_0cm:Array(13).fill(28)}}));
test("Model hour coverage, snow end, low solar and refreeze stay distinct",()=>{
  const data=grids();
  const feed=parseSurface(data,now);
  const s=summarizeSurface(feed,now,new Date(now-2.5*H).toISOString());
  assert.equal(s.sites[0].hours,2);
  assert.equal(s.littleWarming,true);
  assert.equal(s.refreeze,false);
  assert.equal(summarizeSurface(feed,now+2*H),null);
  data[0].hourly.soil_temperature_0cm[7]=36;
  data[1].hourly.shortwave_radiation[8]=null;
  const r=summarizeSurface(parseSurface(data,now),now);
  assert.equal(r.refreeze,true);
  assert.equal(r.sites[1].nextSolar,null);
  assert.equal(r.littleWarming,false);
  data[1].hourly_units.soil_temperature_0cm="°C";
  assert.throws(()=>parseSurface(data,now));
});
test("Surface model alone cannot create a road score or imply a clear road",()=>{
  const s={roads:[],rural:[{frozen:6,hours:20}],low:20,base:3,count:1,recovery:{elapsed:5,limited:false}};
  const surface={littleWarming:true};
  assert.equal(accessStress({...s,surface}),null);
  assert.ok(accessStress({...s,surface,depth:3}).value>accessStress({...s,depth:3}).value);
});
test("Pavement archive separates sensors, ignores absent readings and rejects long treatment gaps",()=>{
  const d=new DatabaseSync(":memory:");
  try{
    const data=parse(["station,obtime,tfs0,tfs1,tfs2,tfs3,tfs0_text,tfs1_text",
      "MO032,2022-02-01 00:00:00,28,29,,,Wet and chemically treated,Dry",
      "MO032,2022-02-01 00:15:00,27,,,,Frost,",
      "MO032,2022-02-01 01:00:00,27,,,,Chemical Wet,",
      "MO032,2022-02-01 02:00:00,27,,,,Dry,"].join("\n"));
    assert.equal(save(d,data,"fixture"),5);
    assert.equal(save(d,data,"fixture"),0);
    const [s]=summarize(d,now);
    assert.equal(s.samples,4);assert.equal(s.coldChemical,2);
    assert.equal(s.changes.paired,1);assert.equal(s.changes.warning,1);
    assert.equal(summarize(d,0).length,0);
  }finally{d.close()}
});
