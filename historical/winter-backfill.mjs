import { pathToFileURL } from "node:url";
import { statfsSync, readFileSync } from "node:fs";
import { district } from "../districts.mjs";
import { openArchive, horizons, local, latest } from "./archive.mjs";
import { collect } from "./collect.mjs";
import { weather } from "./replay.mjs";

const root=new URL("../data/",import.meta.url);
export function queue(rows,today){
  const priority=r=>r.day<"2024-11-01"?3:r.status!=="Unknown"?0:r.signals.length?1:2;
  return rows.filter(r=>r.scheduled===true&&!r.eventOnly&&r.day<today&&r.status!=="Non-weather")
    .sort((a,b)=>priority(a)-priority(b)||a.day.localeCompare(b.day))
    .flatMap(({day})=>["12:00","21:00","04:30"].map(slot=>({day,slot})));
}
function hasRecentFields(db,at){
  const rows=db.prepare("SELECT payload FROM evidence WHERE district=? AND kind='forecast' AND available BETWEEN ? AND ?")
    .all(district.name,new Date(at-3*3600000).toISOString(),new Date(at).toISOString());
  const fields=new Set(rows.map(({payload})=>JSON.parse(payload)).filter(r=>r.decoder==="ndfd-coordinate-v2").map(r=>r.field));
  return ["snow","iceaccum","temp"].every(k=>fields.has(k));
}
export async function run(db,limit,fetchDay=collect){
  if(!Number.isInteger(limit)||limit<1||limit>100)throw Error("Specify 1–100 forecast windows");
  const report=JSON.parse(readFileSync(new URL("winter-review.json",root)));
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:district.zone}).format(Date.now());
  if(report.district!==district.name)throw Error("Wrong district");
  const active=new Set(latest(db,"calendar").filter(c=>c.scheduled).map(c=>c.id));
  const stop=new Map();
  for(const {day,payload} of db.prepare("SELECT day,payload FROM evidence WHERE district=? AND kind IN ('notice','outcome')").iterate(district.name)){
    const row=JSON.parse(payload);
    const time=Date.parse(row.announcedAt||row.publishedAt);
    if(Number.isFinite(time))stop.set(day,Math.min(time,stop.get(day)??Infinity));
  }
  const jobs=queue(report.rows.filter(r=>active.has(r.calendarId)),today);
  const seen=db.prepare("SELECT count(*) n FROM imports WHERE district=? AND source=? ");
  let attempted=0,failed=0;
  for(const {day,slot} of jobs){
    if(attempted>=limit)break;
    const at=local(day,horizons[slot]);
    if(stop.get(day)<=at)continue;
    const count=()=>seen.get(district.name,"NDFD "+day+" "+slot).n;
    const source="NDFD "+day+" "+slot;
    const grid=weather(db,day,at);
    const complete=db.prepare("SELECT 1 FROM imports WHERE district=? AND source=? AND rejected=0 AND accepted+duplicates>0 LIMIT 1").get(district.name,source);
    if(complete&&grid&&hasRecentFields(db,at))continue;
    if(count()>=3)continue; // Leave persistent gaps for manual investigation.
    const disk=statfsSync(root);
    if(disk.bavail*disk.bsize<20*1024**3)throw Error("Archive disk reserve reached");
    const [result]=await fetchDay(db,[day],[slot],false);
    attempted++;
    const ready=Boolean(weather(db,day,at))&&hasRecentFields(db,at);
    console.log(JSON.stringify({day,slot,ready,added:result.accepted,problems:result.problems,rejected:result.rejected}));
    failed=result.problems.length||result.rejected?failed+1:0;
    if(failed>=3)break;
  }
  return {attempted};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const db=openArchive();
  try{console.log(await run(db,Number(process.argv[2]||8)))}finally{db.close()}
}
