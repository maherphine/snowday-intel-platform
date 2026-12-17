import test from "node:test";
import assert from "node:assert/strict";
import {estimateRecovery,history} from "./road-recovery.mjs";
import {accessStress} from "./winter-shadow.mjs";
import {DatabaseSync} from "node:sqlite";
import {district} from "./districts.mjs";
const t=Date.parse("2026-12-15T00:00Z"),H=3600000,at=n=>new Date(t+n*H).toISOString();
const obs=(n,description,temperatureF=29)=>({station:"KSUS",observedAt:at(n),description,temperatureF});
const road=(n,name="D",condition="mostly clear")=>({name,observedAt:at(n),expiresAt:at(n+2),condition,corridorCategory:"rural connector"});
const observations=[obs(0,"Light Snow"),obs(1,"Clear"),obs(2,"Clear"),obs(3,"Clear"),obs(4,"Clear")];
const run=(segments=[],wx=observations)=>estimateRecovery({observations:wx,segments},t+4*H);
test("Repeated timestamps and one corridor cannot establish district recovery",()=>{
  const one=run([road(3),road(3),road(3,"DD")]);
  assert.equal(one.improving,false);
  assert.equal(one.elapsed,3);
  assert.equal(one.limited,true);
  assert.equal(one.roads[0].firstClearHours,2);
  assert.equal(one.stations[0].frozen,3);
  const both=run([road(2),road(3),road(2,"DD"),road(3,"DD")]);
  assert.ok(both.improving);
  const s={base:5,low:15,count:1,depth:4,rural:[{hours:18,frozen:18}],roads:[]};
  assert.ok(accessStress({...s,recovery:both}).value<accessStress({...s,recovery:one}).value);
});
test("Renewed snow, gaps, future data and expired reports cannot signal recovery",()=>{
  assert.equal(run([],observations.concat(obs(4,"Snow"))).end,null);
  assert.equal(run([],[obs(0,"Snow"),obs(3,"Clear")]).end,null);
  assert.equal(run([],[obs(0,"Snow"),obs(1,null),obs(5,"Clear")]).end,null);
  assert.equal(run([road(2,"D","covered")]).blocked,false);
  assert.equal(run([road(3,"D","covered")]).blocked,true);
  assert.equal(run([road(3,"D","covered"),road(4,"D","clear")]).roads[0].trend,"Improving");
});
test("Temperature crossings are separate from thaw duration",()=>{
  const x=run([],[obs(0,"Snow"),obs(1,"Clear",36),obs(2,"Clear",34),obs(3,"Clear",29)]);
  assert.equal(x.stations[0].thaw,1);
  assert.ok(x.stations[0].refreeze);
});
test("An archived snapshot cannot be used before retrieval, even after a later replay",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE weather_snapshots(id INTEGER PRIMARY KEY,district,time,points);CREATE TABLE road_snapshots(id INTEGER PRIMARY KEY,district,time,payload)");
    db.prepare("INSERT INTO weather_snapshots VALUES(1,?,?,?)").run(district.name,at(3),JSON.stringify([{observation:obs(1,"Snow")}]));
    assert.equal(history(db,t+4*H).observations.length,1);
    assert.equal(history(db,t+2*H).observations.length,0);
  }finally{db.close()}
});
