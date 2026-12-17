import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { EventEmitter, once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { operations,presentation } from "./operations.mjs";
import { competition,recordComparison,evaluateModels } from "./competition.mjs";
import { supervisor } from "./supervisor.mjs";
import { viewer } from "./viewer.mjs";
import { lab } from "./lab.mjs";
import { district } from "./districts.mjs";
const day="2026-12-16", now=Date.parse("2026-12-16T01:00Z");
const stamp=(n=0)=>new Date(now+n).toISOString();
function fixture(){
  return {revision:1,checkedAt:stamp(),points:district.locations.map(([name])=>({
    name,retrievedAt:stamp(),issuedAt:stamp(),gridAt:stamp(),secret:"never expose"})),
    forecast:{targetDate:day,id:3,status:"Live",review:{},probability:2,stormTotalTrial:40,schoolDayTrial:10,
    provisional:{base:2,inputs:{day},checkedAt:stamp(),probability:25,road:{},effects:{roads:0}}},
    monitor:{sources:[],token:"private"},roads:{segments:[]}};
}
function database(t){
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());return db;
}
test("Repair attempts survive restart, stop after three tries, and reset on new cycle",t=>{
  const db=database(t);let at=now;
  let ops=operations(db,()=>at);
  ops.begin("point-1");ops=operations(db,()=>at);
  assert.deepEqual(ops.due(),["point-1"]);
  ops.begin("point-1");ops.end("point-1","timeout");
  assert.deepEqual(ops.due(),[]);
  at+=120000;assert.deepEqual(ops.due(),["point-1"]);
  ops.begin("point-1");ops.end("point-1","timeout");
  assert.equal(ops.inspect().jobs[0].state,"degraded");
  at+=3600000;assert.deepEqual(ops.due(),[]);
  ops.begin("point-1");ops.end("point-1",null,{issuedAt:new Date(at).toISOString(),gridAt:new Date(at).toISOString(),alerts:[],hours:[{}]});
  assert.equal(ops.inspect().jobs[0].state,"ready");
});
test("A failed worker rejects pending calls and only its lane is restarted",async t=>{
  const pool=[];
  const svc=supervisor(operations(database(t)),()=>{
    const w=new EventEmitter();w.postMessage=m=>w.last=m;w.unref=w.terminate=()=>{};
    pool.push(w);return w;
  });
  const a=svc.call("guidance"),b=svc.call("roads");
  pool[0].emit("exit",1);await assert.rejects(a,/stopped/);
  pool[1].emit("message",{id:pool[1].last.id,value:1});assert.equal(await b,1);
  const c=svc.call("guidance");pool[2].emit("message",{id:pool[2].last.id,value:2});
  assert.equal(await c,2);svc.close();
});
test("Research reuses identical inputs and rejects delayed results for another revision",async()=>{
  const s=fixture(),sent=[],done=[];
  const l=lab(x=>done.push(x),input=>new Promise(resolve=>sent.push(()=>resolve({revision:input.revision,target:day}))),1);
  l.update(s);await wait(25);s.revision++;s.forecast.id++;l.update(s);
  sent[0]();await wait(25);assert.equal(done.length,0);
  sent[1]();await wait(15);assert.equal(done.length,1);
  s.revision++;l.update(s);assert.equal(l.read(s).revision,3);assert.equal(sent.length,2);
});
test("Snapshot removes private fields, withholds stale data, and rejects conflicting notices",()=>{
  const s=fixture();const v=presentation(s,now);
  assert.equal(v.probability,2);assert.doesNotMatch(JSON.stringify(v),/private|secret|never expose/);
  assert.equal(presentation(s,now+1800000).probability,null);
  s.monitor.conflicts=[{date:day}];assert.equal(presentation(s,now).probability,null);
});
test("Viewer is read only, expires snapshots and tracks calendar dates without assigning outcomes",async t=>{
  const db=database(t),s=fixture();operations(db,()=>now).record(s);
  assert.ok(db.prepare("SELECT count(*) n FROM school_days WHERE scheduled=1").get().n>100);
  const api=viewer(db);api.listen(0,"127.0.0.1");await once(api,"listening");
  t.after(()=>api.close());
  const url="http://127.0.0.1:"+api.address().port;
  assert.equal((await fetch(url+"/api/history")).status,404);
  assert.equal((await fetch(url+"/api/outcome",{method:"POST"})).status,404);
  db.exec("UPDATE publication_snapshots SET body=json_set(body,'$.view.expiresAt',0)");
  const view=await (await fetch(url+"/api/snapshot")).json();
  assert.equal(view.status,"Offline");assert.equal(view.probability,null);
});
test("Model comparison gates and matched evaluation exclude unknown timing and post-notice runs",t=>{
  const s=fixture(), db=database(t);operations(db);
  const report={matches:[],impacts:{checkpoints:[{risk:"High"}]}};
  const m=competition(s,report,now);
  assert.equal(m.exposure,"High");assert.ok(m.results.Storm.probability>2);
  for(const k of ["District","History","Regional","Transportation"])assert.equal(m.results[k].probability,null);
  assert.equal(s.forecast.probability,2);
  recordComparison(db,m,now);
  const event={day,kind:"outcome",time:stamp(10000),announcedAt:stamp(4000),verified:true,
    announcementTimeVerified:true,announcementChannels:["email"],outcome:"AMI",weather:true};
  const score=e=>evaluateModels(db,[e],now+20000).scores[1].models[3];
  assert.equal(score(event).n,1);
  assert.ok(score(event).brier<score(event).baseline);
  assert.equal(score({...event,announcementTimeVerified:false}).n,0);
  assert.equal(score({...event,announcedAt:stamp()}).n,0);
  assert.equal(competition({...s,outcome:event},report,now),null);
});
test("Dated regional listings stay out of the ensemble and unknown weather evidence stays unknown",()=>{
  const s=fixture();
  const report={matches:[],impacts:{checkpoints:[]}};
  const baseline=competition(s,report,now);
  s.regional={checked:stamp(),districts:["A","B"].map(name=>({name,status:"Closed",report:"Schools closed 2026-12-16"}))};
  const next=competition(s,report,now);
  assert.ok(next.results.Regional.probability>2);
  assert.equal(next.results.Ensemble.probability,baseline.results.Ensemble.probability);
  assert.equal(next.exposure,"Unknown");
  s.regional.checked=stamp(-601000);
  assert.equal(competition(s,report,now).results.Regional.probability,null);
  s.conflicts=[{date:day}];
  assert.equal(competition(s,report,now),null);
});

test("Historical comparison requires both classes and timing-approved examples",()=>{
  const s=fixture();
  const matches=["Open","Early release","AMI","Closed"].map((status,i)=>({
    day:"2025-01-"+(10+i*4),status,eligible:true,score:80
  }));
  assert.ok(competition(s,{matches},now).results.History.probability>2);
  matches[0].eligible=false;
  assert.equal(competition(s,{matches},now).results.History.probability,null);
});
