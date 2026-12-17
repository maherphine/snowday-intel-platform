import test from "node:test";
import assert from "node:assert/strict";
import {openArchive,latest} from "./archive.mjs";
import {extend,winterCalendars} from "./winter-calendars.mjs";
import {queue} from "./winter-backfill.mjs";
import {group,similar,recovery} from "./winter-study.mjs";
test("District schedule preserves leap days, breaks and scheduled snow days",()=>{
  const rows=winterCalendars(), date=d=>rows.find(r=>r.day===d);
  assert.equal(new Set(rows.map(r=>r.day)).size,605);
  assert.equal(rows.filter(r=>r.scheduled).length,348);
  for(const d of ["2021-01-01","2021-11-02","2022-12-30","2023-01-02","2024-03-29"])assert.equal(date(d).scheduled,false);
  assert.equal(date("2024-02-29").scheduled,true);
  assert.equal(date("2022-02-02").scheduled,true);
  assert.equal(date("2022-02-02").partial,true);
});
test("Calendar extension can resume and segregates non-weather learning",()=>{
  const db=openArchive(":memory:");
  try{
    assert.equal(extend(db).accepted,608);
    assert.equal(extend(db).accepted,0);
    assert.deepEqual(latest(db,"outcome").map(o=>o.status),["Closed","Non-weather","Non-weather"]);
  }finally{db.close()}
});
test("Snow day register has strict scope and cannot confirm an open day",()=>{
  const r={scheduled:true,status:"Unknown",version:"2025-02-19-revised",day:"2025-01-14"};
  assert.equal(group(r),"unlisted");
  assert.equal(group({...r,day:"2025-02-20"}),null);
  assert.equal(group({...r,day:"2025-01-06"}),null);
  assert.equal(group({...r,day:"2025-01-06",status:"AMI"}),"listed");
  assert.equal(group({...r,scheduled:false}),null);
});
test("Recovery requires a prior day weather disruption announced before cutoff",()=>{
  const o={weather:true,status:"AMI",announcedAt:"2025-01-05T19:00Z"};
  const prior=new Map([["2025-01-06",o]]);
  const at=Date.parse(o.announcedAt);
  assert.equal(recovery("2025-01-07",at,{low:9},prior),null);
  assert.equal(recovery("2025-01-07",at+1,{low:9},prior),true);
  assert.equal(recovery("2025-01-08",at+1,{low:9},prior),null);
  o.weather=false;
  assert.equal(recovery("2025-01-07",at+1,{low:9},prior),null);
});
test("Analogs omit nearby days, different windows, incomplete inputs and future dates",()=>{
  const r={day:"2025-01-08",low:10,snow:1,ice:0,eveningSnow:0,ruralSnow:1,slot:"12:00",mode:"ndfd-proxy"};
  const old={...r,day:"2024-12-02"};
  assert.deepEqual(similar(r,[old,{...old,slot:"21:00"},{...old,ice:null},{...r,day:"2025-01-05"},{...r,day:"2025-02-08"}]).map(x=>x.day),[old.day]);
});
test("Collection includes quiet days but never holidays, non-weather closures or today",()=>{
  const r={day:"2025-01-07",status:"Unknown",scheduled:true,signals:[]};
  assert.equal(queue([r,{...r,scheduled:false},{...r,status:"Non-weather"},{...r,day:"2025-01-08"}],"2025-01-08").length,3);
});
