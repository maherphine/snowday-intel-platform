// Exploratory only. Never write labels or scores to the published model.
import { DatabaseSync } from "node:sqlite";
import { readFileSync,writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { latest,local,horizons } from "./archive.mjs";
import { reportText } from "./winter-report.mjs";
import { weather } from "./replay.mjs";
import { district } from "../districts.mjs";

const root=new URL("../data/",import.meta.url);
const listed=new Set("01-06 01-07 01-08 01-09 01-10 02-12 02-18 02-19".split(" ").map(d=>"2025-"+d));
const disruption=o=>o?.weather===true&&["AMI","Closed"].includes(o.status);
const before=(day,n=1)=>new Date(Date.parse(day)-86400000*n).toISOString().slice(0,10);

export function group(r){
  if(!r.scheduled||r.eventOnly||r.status==="Non-weather")return null;
  if(r.version!=="2025-02-19-revised"||r.day<"2024-11-01"||r.day>"2025-02-19")return null;
  if(listed.has(r.day))return ["AMI","Closed"].includes(r.status)?"listed":null;
  return r.status==="Unknown"?"unlisted":null;
}

// Prior-day announcement time is a retrospective proxy for public knowledge.
// This is separate from the first-seen timestamps required for live replay.
export function recovery(day,cutoff,w,outcomes){
  const prior=outcomes.get(before(day));
  if(!disruption(prior)||!(Date.parse(prior.announcedAt)<cutoff))return null;
  if(!Number.isFinite(w?.low))return null;
  return w.low<=32;
}
export function similar(target,rows){
  const keys=["low","snow","eveningSnow","ice","ruralSnow"];
  const scales=[10,1,1,1,1];
  const complete=r=>keys.every(k=>Number.isFinite(r[k]));
  if(!complete(target))return [];
  return rows.filter(r=>complete(r)&&r.day<before(target.day,3)&&r.slot===target.slot&&r.mode===target.mode)
    .map(r=>({day:r.day,group:r.group,distance:Math.sqrt(keys.reduce((s,k,i)=>s+((target[k]-r[k])/scales[i])**2,0))}))
    .sort((a,b)=>a.distance-b.distance).slice(0,3);
}
export function study(db,report){
  if(district.name!=="Francis Howell"||report.district!==district.name)throw Error("FHSD only");
  const outcomes=new Map(latest(db,"outcome").map(o=>[o.day,o]));
  const calendar=new Map(latest(db,"calendar").map(c=>[c.day,c]));
  const times=new Map();
  for(const r of db.prepare("SELECT day,payload FROM evidence WHERE district=? AND kind IN ('notice','outcome')").iterate(district.name)){
    const o=JSON.parse(r.payload);
    const at=Date.parse(o.publishedAt||o.announcedAt);
    if(Number.isFinite(at))times.set(r.day,Math.min(at,times.get(r.day)??Infinity));
  }
  const rows=[],review=[];
  for(const r of report.rows){
    if(!r.scheduled||r.eventOnly||r.status==="Non-weather")continue;
    if(calendar.get(r.day)?.id!==r.calendarId||(outcomes.get(r.day)?.id??null)!==r.outcomeId)throw Error("Refresh winter audit first");
    const category=group(r);
    const available=[];
    for(const slot of ["12:00","21:00","04:30"]){
      const cutoff=local(r.day,horizons[slot]);
      if(times.get(r.day)<=cutoff)continue;
      const w=weather(db,r.day,cutoff);
      if(!w)continue;
      available.push(slot);
      if(!category||w.mode!=="ndfd-proxy")continue;
      if(category==="listed"&&(!times.has(r.day)||!disruption(outcomes.get(r.day))))continue;
      rows.push({day:r.day,slot,group:category,cutoff:new Date(cutoff).toISOString(),...w,
        priorDisruptionAndFreeze:recovery(r.day,cutoff,w,outcomes)});
    }
    if(r.status==="Unknown")review.push({day:r.day,group:category,signals:r.signals,available});
  }
  for(const r of rows)r.comparisons=similar(r,rows);
  const summary=["12:00","21:00","04:30"].flatMap(slot=>["listed","unlisted"].map(group=>{
    const sample=rows.filter(r=>r.slot===slot&&r.group===group);
    return {slot,group,usable:sample.length,lowScore:sample.filter(r=>r.v2<0.1).length,
      lowAfterFreeze:sample.filter(r=>r.v2<0.1&&r.priorDisruptionAndFreeze).length};
  }));
  return {warning:"Exploratory only. Unlisted dates are unconfirmed. Recorded notice times may be late. Several days may share one storm.",summary,rows,review};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const db=new DatabaseSync(new URL("replay.sqlite",root),{readOnly:true});
  try{
    const audit=JSON.parse(readFileSync(new URL("winter-review.json",root)));
    const result=study(db,audit);
    writeFileSync(new URL("winter-study.md",root),reportText(audit,result));
    writeFileSync(new URL("winter-study.json",root),JSON.stringify(result,null,2));
    console.table(result.summary);
    console.log("Outstanding",result.review.length,"unlisted",result.review.filter(r=>r.group==="unlisted").length);
  }finally{db.close()}
}
