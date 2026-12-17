import { createHash } from "node:crypto";
import { district } from "./districts.mjs";
import { calendarAt, schoolDay } from "./calendar.mjs";
const iso = t => new Date(t).toISOString();
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fresh = (stamp,now,minutes) => now-Date.parse(stamp)>=0 && now-Date.parse(stamp)<minutes*60000;
const valid = x => Number.isFinite(x) && x>=0 && x<=100;
export function presentation(s,now=Date.now()) {
  const f=s.forecast || {}, p=s.points?.find(x=>x.name===district.locations[0][0]);
  const obs=p?.observation;
  const usable = !s.storageError && !s.outcome && f.review && valid(f.probability) &&
    ["Live","Partial"].includes(f.status) && s.points?.length===district.locations.length &&
    district.locations.every(([name])=>s.points.some(p=>p.name===name)) &&
    s.points.every(x=>fresh(x.retrievedAt,now,30)&&fresh(x.issuedAt,now,720)&&fresh(x.gridAt,now,720));
  const observations = s.roads?.error ? [] : (s.roads?.segments || []).filter(x=>
    !x.stale && fresh(x.observedAt,now,120) && Date.parse(x.expiresAt)>now &&
    ["clear","mostly clear","partly covered","covered","closed"].includes(x.condition));
  const feeds=(s.monitor?.sources || []).filter(x=>!x.manual && x.state!=="not configured");
  const responding=feeds.filter(x=>["no match","review"].includes(x.state)&&fresh(x.lastSuccess,now,10)).length;
  const conflict=!!s.monitor?.conflicts?.some(x=>x.date===f.targetDate);
  const flags=[];
  if(!usable) flags.push("Forecast unavailable or stale");
  if(!observations.length) flags.push("No fresh road observations");
  if(!responding || responding<feeds.length) flags.push("Closure monitoring incomplete");
  if(conflict) flags.push("Conflicting notices require review");
  if(f.review?.windowWarning) flags.push(f.review.windowWarning);
  if(usable && f.probability<20 && observations.some(r=>["covered","closed"].includes(r.condition)))
    flags.push("Low estimate despite reported road disruption");
  const decision=s.todayDecision;
  const called=decision?.verified===true && decision.targetDate===f.targetDate;
  const canShow=usable && !called && !conflict;
  const trial=f.provisional;
  const driver=trial?.road?.driver;
  return {
    expiresAt:Math.min(now+600000,
      ...(fresh(s.regional?.checked,now,10)?[Date.parse(s.regional.checked)+600000]:[]),
      ...observations.map(x=>Math.min(Date.parse(x.expiresAt),Date.parse(x.observedAt)+7200000)),
      ...feeds.filter(x=>fresh(x.lastSuccess,now,10)).map(x=>Date.parse(x.lastSuccess)+600000),
      ...(fresh(obs?.observedAt,now,90)?[Date.parse(obs.observedAt)+5400000]:[]),
      ...(usable?s.points.flatMap(x=>[Date.parse(x.retrievedAt)+1800000,Date.parse(x.issuedAt)+43200000,Date.parse(x.gridAt)+43200000]):[])),
    regional:!s.regional?.error && fresh(s.regional?.checked,now,10)?
      (s.regional.districts||[]).map(x=>({name:x.name,status:x.status,checked:s.regional.checked})):[],
    schema:1,district:district.name,target:f.targetDate,revision:s.revision,asOf:iso(now),
    status:called?"Called":canShow?f.status:"Withheld",
    probability:canShow?f.probability:null,
    provisional:canShow && f.status==="Live" && valid(trial?.probability) &&
      (!driver || (fresh(driver.observedAt,now,120)&&Date.parse(driver.expiresAt)>now))?trial.probability:null,
    decision:decision?.verified===true ? {day:decision.targetDate,status:decision.outcome}:null,
    station:fresh(obs?.observedAt,now,90)&&Number.isFinite(obs.temperatureF)?
      {name:obs.station,temperatureF:obs.temperatureF,observedAt:obs.observedAt}:null,
    coverage:{responding,total:feeds.length,roads:observations.length},
    flags
  };
}
export function operations(db, clock=Date.now) {
  const name=district.name;
  db.exec(`CREATE TABLE IF NOT EXISTS worker_jobs(district,task,state,attempts,started,finished,next,issue,PRIMARY KEY(district,task));
    CREATE TABLE IF NOT EXISTS source_health(district,source,checked,success,state,retry,PRIMARY KEY(district,source));
    CREATE TABLE IF NOT EXISTS publication_snapshots(id INTEGER PRIMARY KEY,district,day,stamp,digest,body);
    CREATE INDEX IF NOT EXISTS snapshot_recent ON publication_snapshots(district,id);
    CREATE TABLE IF NOT EXISTS comparison_runs(id INTEGER PRIMARY KEY,district,day,stamp,body);
    CREATE INDEX IF NOT EXISTS comparison_day ON comparison_runs(district,day,stamp);
    CREATE TABLE IF NOT EXISTS school_days(district,day,scheduled,source,PRIMARY KEY(district,day));`);

  db.prepare("UPDATE worker_jobs SET state='retry',next=?,issue='Interrupted' WHERE district=? AND state='running'").run(clock(),name);
  const get=k=>db.prepare("SELECT * FROM worker_jobs WHERE district=? AND task=?").get(name,k);
  const save=db.prepare("INSERT OR REPLACE INTO worker_jobs VALUES(?,?,?,?,?,?,?,?)");
  let problem=null, lastDay;
  function guard(fn) {
    try { return fn(); } catch(e) {problem=e.code || "Workflow storage failure";console.error("Operations",problem);}
  }
  function begin(k) {
    guard(()=>{
      const row=get(k);
      save.run(name,k,"running",row?.state==="retry"?row.attempts+1:1,clock(),null,null,null);
    });
  }
  function end(k,error,value) {
    guard(()=>{
      const now=clock(), row=get(k);
      if(!row)return;
      if(k==="observe" && Array.isArray(value) && value.some(x=>!x.observation?.station))
        error ||= "Station coverage incomplete";
      if(k==="monitor"){
        for(const x of value?.sources || [])
          db.prepare("INSERT OR REPLACE INTO source_health VALUES(?,?,?,?,?,?)")
            .run(name,x.key,x.checked??null,x.lastSuccess??null,x.state,x.retryAt??null);
        if(value?.conflicts?.length) error="Conflicting announcements";
        else if(value?.sources?.some(x=>x.state==="unavailable")) error="Partial closure coverage";
      }
      if(k==="roads" && value?.arcgis?.winter?.stale) error ||= "Map stale";
      if(k==="research" && value?.errors?.length) error="Incomplete research · "+value.errors.join(", ");
      if(k.startsWith("point-") && value && (!fresh(value.issuedAt,now,720)||!fresh(value.gridAt,now,720)||!value.hours?.length||!value.alerts))
        error ||= "NWS inputs incomplete";
      const retry=error && row.attempts<3 && !["review","observe"].includes(k) &&
        !(k==="monitor" && value?.sources?.length);
      const delay=k==="roads" ? 300000 : 60000*2**(row.attempts-1);
      save.run(name,k,error?(retry?"retry":"degraded"):"ready",row.attempts,row.started,now,
        retry?now+delay:null,error?String(error).slice(0,120):null);
    });
  }
  function due() {
    return guard(()=>db.prepare("SELECT task FROM worker_jobs WHERE district=? AND state='retry' AND next<=?").all(name,clock()).map(r=>r.task)) || [];
  }
  function inspect(){
    return guard(()=>({problem,jobs:db.prepare("SELECT task,state,attempts,started,finished,next,issue FROM worker_jobs WHERE district=?").all(name),
      sources:db.prepare("SELECT source,checked,success,state,retry FROM source_health WHERE district=?").all(name)})) || {problem,jobs:[],sources:[]};
  }
  function record(s) {
    guard(()=>{
      const now=clock(), view=presentation(s,now), day=view.target;
      if(!day)return;
      if(lastDay!==day){
        const cal=calendarAt(now,day);
        if(cal.start && cal.end){
          const put=db.prepare("INSERT OR REPLACE INTO school_days VALUES(?,?,?,?)");
          db.exec("SAVEPOINT roster");
          try {
            for(let t=Date.parse(cal.start);t<=Date.parse(cal.end);t+=86400000){
              const c=schoolDay(iso(t).slice(0,10));
              if(c.verified&&c.source)put.run(name,c.date,Number(c.scheduled),c.source);
            }
            db.exec("RELEASE roster");
          } catch(e){db.exec("ROLLBACK TO roster; RELEASE roster");throw e;}
        }
        lastDay=day;
      }
      const {asOf,revision,expiresAt,...facts}=view;
      const evidence={
        run:s.forecast.id,version:s.forecast.version,
        weather:s.points.map(x=>[x.name,x.gridAt,x.issuedAt,x.retrievedAt]),
        roads:s.roads?.checked,monitor:s.monitor?.checked,guidance:s.guidance?.checked
      };
      const id=digest([facts,evidence]);
      if(!s.checkedAt && view.status==="Withheld" && !view.decision && !s.storageError)return;
      if(db.prepare("SELECT digest FROM publication_snapshots WHERE district=? AND stamp>? ORDER BY id DESC LIMIT 1").get(name,iso(now-240000))?.digest!==id)
        db.prepare("INSERT INTO publication_snapshots(district,day,stamp,digest,body) VALUES(?,?,?,?,?)")
          .run(name,day,asOf,id,JSON.stringify({view,evidence}));
    });
  }
  return {begin,end,due,inspect,record};
}
