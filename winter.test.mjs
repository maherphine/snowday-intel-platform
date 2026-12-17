import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,rmSync,readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure,maintain } from "./maintenance.mjs";
import { movement } from "./radar-motion.mjs";
import { asOf,pack,parseCoop,planning,winters } from "./winter.mjs";
import { saveMail,recentMail } from "./district-mail.mjs";
import { competition } from "./competition.mjs";
import { district } from "./districts.mjs";
const hour=3600000, day="2026-12-16", now=Date.parse("2026-12-15T16:00Z");
const at=i=>new Date(now+i*hour).toISOString();
test("A WAL reader holds a consistent snapshot while a second connection commits",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"snow-archive-test-"));
  const file=join(dir,"history.sqlite"),writer=new DatabaseSync(file);
  const reader=new DatabaseSync(file,{readOnly:true,timeout:1000});
  t.after(()=>{reader.close();writer.close();rmSync(dir,{recursive:true,force:true});});
  assert.equal(configure(writer),"wal");
  writer.exec("CREATE TABLE r(n); INSERT INTO r VALUES(1)");
  reader.exec("BEGIN");const count=reader.prepare("SELECT count(*) n FROM r");
  assert.equal(count.get().n,1);writer.exec("INSERT INTO r VALUES(2)");
  assert.equal(count.get().n,1);reader.exec("COMMIT");assert.equal(count.get().n,2);
  for(let d=0;d<8;d++)await maintain(dir,now+d*24*hour);
  const files=readdirSync(join(dir,"daily-backups"));
  assert.equal(files.length,7);
  const copy=new DatabaseSync(join(dir,"daily-backups",files[0]),{readOnly:true});
  assert.equal(copy.prepare("SELECT count(*) n FROM r").get().n,2);copy.close();
});
test("Coop windows respect reporting times, station identity and missing depth",()=>{
  const report=(date,value)=>'<div id="mnContainer-current">24 HOUR SNOWFALL DATA IN INCHES, ENDING AT 7 AM '+date+', 2026.\n MISSOURI\n St Peters   '+value+'\n</div>';
  const rows=parseCoop(report("TUESDAY DECEMBER 15",1)+report("MONDAY DECEMBER 14",2)+report("WEDNESDAY DECEMBER 16",9),"fall",now);
  assert.equal(rows.length,2);
  const s=pack({checked:at(0),rows},now).sites[0];
  assert.deepEqual(s.totals,[1,3,null]);assert.equal(s.depth,null);
  assert.equal(pack({checked:at(0),rows},now+4*hour),null);
  assert.equal(pack({checked:at(1),rows},now),null);
  assert.equal(pack({checked:at(0),error:"failed"},now),null);
});
test("Delayed trips compare distinct windows. AMI does not imply a zero probability.",()=>{
  const points=district.locations.map(([name,,,rural])=>({
    name,rural,issuedAt:at(-1),retrievedAt:at(0),gridAt:at(-1),
    snow:[{validTime:at(0)+"/PT19H",value:0},{validTime:at(19)+"/PT1H",value:76.2},{validTime:at(20)+"/PT20H",value:0}],
    hours:Array.from({length:40},(_,i)=>({temperatureUnit:"F",temperature:28,startTime:at(i),endTime:at(i+1),shortForecast:i===19?"Snow":"Cloudy"}))
  }));
  const state={points,forecast:{targetDate:day,status:"Live",review:{}}};
  const {plans}=planning(state,now);
  assert.equal(plans[0].peak.level,"High");assert.equal(plans[2].peak.level,"Low");
  assert.equal(plans[4].peak,null);
  points[0].hours.splice(21,1);assert.equal(planning(state,now).plans[0].am,null);
  assert.equal(planning(state,now+hour),null);
});
test("Daily depth adds a separate trial and never changes the ensemble or baseline",()=>{
  const s={checkedAt:at(0),forecast:{status:"Live",targetDate:day,review:{},probability:2,
    provisional:{probability:2,base:2,inputs:{low:12,day},road:{},effects:{roads:0},checkedAt:at(0)}}};
  const report={matches:[],plan:{stations:[{name:"Defiance",hours:24,frozen:18}],pack:{sites:[{name:"WFO",depth:6}],expires:now+hour,day:"2026-12-15"}}};
  const a=competition(s,report,now);assert.ok(a.results.Snowpack.probability>2);
  report.plan.pack.sites[0].depth=null;
  const b=competition(s,report,now);
  assert.equal(b.results.Snowpack.probability,null);assert.deepEqual(a.results.Ensemble,b.results.Ensemble);
});
test("Radar rejects stale or weak motion and recovers a moving echo",()=>{
  const grid=x=>({w:60,h:60,cells:Array.from({length:3600},(_,i)=>Number(i%60>=x&&i%60<x+10&&Math.floor(i/60)<9))});
  const extent={xmin:-91,xmax:-90,ymin:38,ymax:39};
  assert.equal(movement(grid(4),grid(8),5,extent).direction,"E");
  assert.equal(movement(grid(4),grid(8),25,extent).direction,null);
  assert.equal(movement(grid(4),grid(4),5,extent).direction,null);
});
test("District mail stores no private content and deduplicates with explicit verification",t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const r={sender:"communications@fhsdschools.org",authenticated:true,day,status:"AMI",correction:false,sent:at(-1),subject:"private"};
  assert.throws(()=>saveMail(db,[{...r,authenticated:false}],now));
  assert.throws(()=>saveMail(db,[{...r,sent:at(1)}],now));
  assert.equal(saveMail(db,[r],now),1);assert.equal(saveMail(db,[r],now),0);
  assert.equal(recentMail(db,now).length,1);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM social_events").all()),/private/);
});
test("Ten winters separate unknown dates from verified open dates",()=>{
  const list=winters(["2025-12-01","2025-12-02","2025-12-06"].map(day=>({day})),
    [{day:"2025-12-01",scheduled:true},{day:"2025-12-02",scheduled:true}],
    [{day:"2025-12-01",confirmedAt:at(-1),status:"Open"}],now);
  assert.equal(list.length,10);assert.deepEqual(list[1],{year:2025,days:3,events:2,unscheduled:1,open:1,known:1,pending:1});
});

test("Trip replay excludes later snapshots, late issuances and stale retrievals",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE weather_snapshots(id INTEGER PRIMARY KEY,district TEXT,time TEXT,points TEXT)");
    const add=db.prepare("INSERT INTO weather_snapshots(district,time,points) VALUES (?,?,?)");
    const at=minutes=>new Date(now+minutes*60000).toISOString();
    const p={issuedAt:at(-60),gridAt:at(-60),retrievedAt:at(-5)};
    add.run(district.name,at(-5),JSON.stringify([p,{...p,issuedAt:at(1)},{...p,retrievedAt:at(-31)}]));
    add.run(district.name,at(1),JSON.stringify([]));
    assert.deepEqual(asOf(db,now),[p]);
    assert.deepEqual(asOf(db,now-hour),[]);
  }finally{db.close()}
});
