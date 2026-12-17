import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {setupWatch,saveDepth,recordWatch,readDepth,trajectory,checkpointsFor,phaseFor,timing,regionalView,neighborsInTime,scorecard} from "./storm-watch.mjs";
import {competition} from "./competition.mjs";
import {parseRegional} from "./regional.mjs";
import {parseListings} from "./social.mjs";
import {district} from "./districts.mjs";
import {local} from "./historical/archive.mjs";
const H=3600000,day="2026-12-17",now=local(day,-9),iso=t=>new Date(t).toISOString();
function fixture(t){
  const d=new DatabaseSync(":memory:");t.after(()=>d.close());
  d.exec("CREATE TABLE comparison_runs(district,day,stamp,body);CREATE TABLE checks(district,time,reason,run_id);CREATE TABLE social_events(district,affected_day,first_seen,published_at,status)");
  setupWatch(d);return d;
}
test("Depth requires consecutive observations per site. Expired reports cannot contribute",t=>{
  const db=fixture(t);
  for(const [date,depth] of [["2026-12-15",10],["2026-12-16",9]]){
    const at=iso(local(date,7));
    const feed={checked:at,rows:[{kind:"depth",day:date,name:"A",at,inches:depth}]};
    saveDepth(db,feed);saveDepth(db,feed);
  }
  const memory=readDepth(db,now);
  assert.equal(memory.max,9);assert.equal(memory.list[0].change,-1);
  assert.equal(readDepth(db,now+24*H).max,null);
  const forecast={status:"Live",review:{},targetDate:day,probability:2,provisional:{base:2,checkedAt:iso(now),inputs:{day,low:12},road:{},effects:{roads:0}}};
  const report={memory,matches:[],plan:{stations:[{name:"Defiance",hours:24,frozen:24}],pack:{day:"2026-12-16",expires:now+H,sites:[{name:"A",depth:9}]}}};
  const c=competition({forecast,checkedAt:iso(now)},report,now);
  assert.ok(c.results["Persistent snow"].probability>c.results.Snowpack.probability);
  assert.equal(forecast.probability,2);
  report.plan.pack.sites[0].depth=0;
  assert.equal(competition({forecast,checkedAt:iso(now)},report,now).results["Persistent snow"].probability,null);
});
test("Storm phases separate precipitation, missing weather, residual snow and refreeze",t=>{
  assert.deepEqual([{observed:true},{},{winter:true},{winter:true,rapid:true},{depth:3},{recent:true,refreeze:true},{clear:true,depth:0}].map(o=>phaseFor({ready:true,...o})),["Active","Monitoring","Approaching","Developing","Recovery","Refreeze risk","Resolved"]);
  assert.equal(phaseFor({}),"Awaiting weather");
  const db=fixture(t);
  for(const [phase,ms] of [["Active",0],["Active",5],["Recovery",8]])recordWatch(db,{day,checked:iso(now+ms),phase});
  assert.equal(db.prepare("SELECT count(*) n FROM storm_watch").get().n,2);
});
test("Same-target history and checkpoints ignore future and expired readings",t=>{
  const db=fixture(t);
  for(const [at,validUntil,base] of [[now-H,now+1,3],[now-3*H,now-3*H,9],[now-100,now+1,6],[now+1,now+H,77]]){
    db.prepare("INSERT INTO comparison_runs VALUES(?,?,?,?)").run(district.name,day,iso(at),JSON.stringify({day,validUntil,results:{Morning:{probability:base}},audit:{inputs:{day,base}}}));
  }
  assert.deepEqual(trajectory(db,day,{base:8},now).map(x=>x.base),[5,undefined,undefined,undefined,undefined]);
  const slots=checkpointsFor(db,day,now);
  assert.equal(slots[0].status,"No fresh record");assert.equal(slots[1].base,6);assert.equal(slots[2].status,"Upcoming");
});
test("KSDK empty page is valid, ten nearby districts exclude undated or stale reports",()=>{
  const empty='<p class="closings__error">No delays or closings.</p>';
  assert.deepEqual(parseListings(empty),[]);assert.equal(parseRegional(empty).length,10);
  assert.throws(()=>parseListings("<p>No delays or closings.</p>"));
  const districts=parseRegional('<li class="closings__item"><span class="closings__title">Warren County R-III School District</span><span class="closings__body">Closed 2026-12-17</span></li>');
  assert.deepEqual(regionalView({checked:iso(now),districts},day,now,[]).dated,["Warrenton"]);
  assert.deepEqual(regionalView({checked:iso(now),districts},day,now+H,[]).dated,[]);
  const row=districts.find(x=>x.name==="Warrenton");row.report="Closed tomorrow";
  assert.equal(regionalView({checked:iso(now),districts},day,now,[]).dated.length,0);
});
test("Comparable forecasts exclude post-announcement and later horizons",()=>{
  const x={snow:0,low:32,ruralSnow:0,ice:0,eveningSnow:0};
  const r={...x,day:"2025-01-06",mode:"ndfd-proxy",cutoff:iso(local("2025-01-06",-9))};
  assert.equal(neighborsInTime([r],day,x,now)[0].status,"Unknown");
  assert.equal(neighborsInTime([{...r,earliest:r.cutoff}],day,x,now).length,0);
  assert.equal(neighborsInTime([r],day,x,now-H).length,0);
});
test("Timing uses only remaining historical calls and suppresses small samples",()=>{
  const rows=Array.from({length:5},(_,i)=>{
    const date="2025-12-0"+(i+1);
    return {day:date,weather:true,status:"AMI",announcedAt:iso(local(date,i===0?-8:-4)),confirmedAt:iso(now-H)};
  });
  assert.equal(timing(rows,day,now,20).estimate,4);
  assert.equal(timing(rows,day,now+2*H,20).estimate,null);
  assert.equal(timing(rows,day,now,null).estimate,null);
});
test("Scorecard counts distinct successful intervals and skips historical imports",t=>{
  const db=fixture(t);
  for(const n of [1,2,16])db.prepare("INSERT INTO checks VALUES(?,?,NULL,1)").run(district.name,iso(now-n*60000));
  for(const n of [3,3000])db.prepare("INSERT INTO social_events VALUES(?,?,?,?,?)").run(district.name,String(n),iso(now),iso(now-n*60000),"AMI");
  const s=scorecard(db,null,now);
  assert.equal(s.coverage,2);assert.equal(s.detected,1);assert.equal(s.fast,1);
});
test("Historical scorecard separates missed disruptions and false alarms from live results",async()=>{
  const {trialScorecard}=await import("./public/lab.mjs");
  const html=trialScorecard({folds:[{name:"rural",n:12,closures:2,missed:1,falseAlarms:1}]});
  assert.match(html,/1 \/ 2<\/td><td>50%/);
  assert.match(html,/1 \/ 10<\/td><td>10%/);
  assert.equal(trialScorecard(null),"");
});
test("A dashboard handoff hides estimates at or after a known announcement",t=>{
  const db=fixture(t);
  assert.equal(checkpointsFor(db,day,now,now)[1].status,"Already announced");
});
