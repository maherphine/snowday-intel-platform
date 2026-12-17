// Local one-way bridge. Input is a reviewed decision label only. No email body, URL or recipient list.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { district } from "./districts.mjs";
import { setupSocial } from "./social.mjs";
import { local } from "./historical/archive.mjs";
export function saveMail(db,records,now=Date.now()){
  if(district.name!=="Francis Howell" || !Array.isArray(records) || records.length>50)throw Error("Invalid import");
  const hash=s=>createHash("sha256").update(s).digest("hex");
  const validated=records.map(r=>{
    const t=Date.parse(r.sent);
    if(!/^\d{4}-\d\d-\d\d$/.test(r.day)||!["AMI","Closed","Delayed","Early release","Open","Review"].includes(r.status)||
      !/(?:Z|[+-]\d\d:\d\d)$/.test(r.sent) || !(t<=now && t>=local(r.day,-96)&&t<local(r.day,24)) ||
      r.sender!=="communications@fhsdschools.org" || r.authenticated!==true || typeof r.correction!=="boolean")
      throw Error("Missing sender verification, date or decision");
    const sent=new Date(t).toISOString();
    return [district.name,"district-mail",hash(sent+r.day),hash(sent+r.day+r.status+r.correction),
      r.day,r.status,sent,new Date(now).toISOString(),district.official,Number(r.correction),null];
  });
  setupSocial(db);
  const insert=db.prepare("INSERT OR IGNORE INTO social_events VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  db.exec("BEGIN IMMEDIATE");
  try{
    const accepted=validated.reduce((n,r)=>n+insert.run(...r).changes,0);
    db.exec("COMMIT");return accepted;
  }catch(e){db.exec("ROLLBACK");throw e;}
}
export function recentMail(db,now=Date.now()){
  if(district.name!=="Francis Howell")return [];
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:district.zone}).format(now);
  return db.prepare("SELECT affected_day date,status,published_at publishedAt,first_seen firstSeen,correction FROM social_events WHERE district=? AND provider='district-mail' AND affected_day>=? AND published_at<=? ORDER BY published_at DESC LIMIT 12")
    .all(district.name,today,new Date(now).toISOString()).map(x=>({...x,text:"District email · verify the latest notice",url:district.official}));
}
export function sourceHistory(db){
  const rows=db.prepare("SELECT affected_day day,provider,status,published_at sent,first_seen received FROM social_events WHERE district=? AND affected_day IS NOT NULL AND status!='Review' ORDER BY affected_day DESC,first_seen LIMIT 250").all(district.name);
  return rows.map(r=>({...r,delay:r.sent&&Date.parse(r.sent)<=Date.parse(r.received)?Math.round((Date.parse(r.received)-Date.parse(r.sent))/60000):null}));
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  let input="";
  for await(const chunk of process.stdin){input+=chunk;if(input.length>24000)throw Error("Batch too large");}
  const db=new DatabaseSync(new URL("./data/history.sqlite",import.meta.url),{timeout:8000});
  try{console.log("New district labels",saveMail(db,JSON.parse(input)));}finally{db.close();}
}
