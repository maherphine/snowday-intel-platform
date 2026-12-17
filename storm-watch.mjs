import { district } from "./districts.mjs";
import { local } from "./historical/archive.mjs";
import { leadership } from "./leadership.mjs";
import { neighbors } from "./regional.mjs";
import { classify } from "./social.mjs";

const H=3600000,D=24*H,iso=t=>new Date(t).toISOString(),finite=Number.isFinite;
const diff=(a,b)=>finite(a)&&finite(b)?+(a-b).toFixed(2):null;
const active=/snow|sleet|freezing (rain|drizzle)|ice pellets/i;
const closed=s=>["AMI","Closed"].includes(s);
const name=district.name;
export function setupWatch(db){
  db.exec(`CREATE TABLE IF NOT EXISTS storm_watch(
    district TEXT,day TEXT,stamp TEXT,phase TEXT,body TEXT,PRIMARY KEY(district,day,stamp));
    CREATE TABLE IF NOT EXISTS snow_depth_history(
    district TEXT,site TEXT,day TEXT,checked TEXT,depth REAL,PRIMARY KEY(district,site,day,checked));
`);
}
export function saveDepth(db,feed){
  const save=db.prepare("INSERT OR IGNORE INTO snow_depth_history VALUES(?,?,?,?,?)");
  for(const r of feed?.rows||[])if(r.kind==="depth"&&finite(r.inches)&&r.inches>=0&&Date.parse(r.at)<=Date.parse(feed.checked))
    save.run(name,r.name,r.day,feed.checked,r.inches);
}
export function recordWatch(db,w){
  if(!w)return;
  const last=db.prepare("SELECT stamp,phase FROM storm_watch WHERE district=? AND day=? ORDER BY stamp DESC LIMIT 1").get(name,w.day);
  if(last?.phase===w.phase&&Date.parse(w.checked)-Date.parse(last.stamp)<5*60000)return;
  const {phase,day,checked,x,depth,rapid,region,timing,weatherAt}=w;
  db.prepare("INSERT OR IGNORE INTO storm_watch VALUES(?,?,?,?,?)").run(name,day,checked,phase,
    JSON.stringify({x,depth,rapid,weatherAt,nearby:region?.dated,notice:timing?.estimate}));
}
export function depthState(rows,now){
  const sites=new Map();
  for(const r of rows){
    const time=local(r.day,7);
    if(!finite(r.depth)||r.depth<0||Date.parse(r.checked)<time||time>now||now-time>72*H||!(Date.parse(r.checked)<=now))continue;
    if(!sites.has(r.site))sites.set(r.site,new Map());
    const days=sites.get(r.site);
    if(!days.has(r.day)||r.checked>days.get(r.day).checked)days.set(r.day,r);
  }
  const list=[...sites].map(([site,days])=>{
    const [a,b]=[...days.values()].sort((a,b)=>b.day.localeCompare(a.day));
    return {site,day:a.day,depth:a.depth,change:b&&Date.parse(a.day)-Date.parse(b.day)===D?diff(a.depth,b.depth):null,
      age:+((now-local(a.day,7))/H).toFixed(1),fresh:now-local(a.day,7)<30*H};
  });
  const fresh=list.filter(s=>s.fresh);
  return {list,max:fresh.length?Math.max(...fresh.map(s=>s.depth)):null};
}
export function trajectory(db,day,x,now){
  const lookup=db.prepare("SELECT stamp,body FROM comparison_runs WHERE district=? AND day=? AND stamp BETWEEN ? AND ? ORDER BY stamp DESC LIMIT 1");
  return [1,3,6,12,24].map(hours=>{
    const at=now-hours*H;
    const row=lookup.get(name,day,iso(at-H/2),iso(at));
    const c=row&&JSON.parse(row.body),old=c?.audit?.inputs;
    if(!x||old?.day!==day||!(c.validUntil>at))return {hours};
    return {hours,at:row.stamp,base:diff(x.base,old.base),snow:diff(x.stormSnow,old.stormSnow),
      rural:diff(x.ruralSnow,old.ruralSnow),low:diff(x.low,old.low),ice:x.ice&&!old.ice?"New":!x.ice&&old.ice?"Ended":"Unchanged"};
  });
}
export function phaseFor({observed,activeRoad,refreeze,depth,recent,rapid,winter,ready,clear}){
  if(observed)return "Active";
  if(!ready)return "Awaiting weather";
  if(refreeze&&(recent||activeRoad||depth>0))return "Refreeze risk";
  if(rapid&&winter)return "Developing";
  if(winter)return "Approaching";
  if(clear&&!activeRoad&&depth===0)return "Resolved";
  if(depth>0||activeRoad||recent)return "Recovery";
  return "Monitoring";
}
export function timing(outcomes,day,now,base){
  const offset=now-local(day,7);
  const current=leadership(day);
  const rows=outcomes.filter(o=>o.day<day&&o.weather===true&&closed(o.status)&&o.verified!==false&&
    Date.parse(o.confirmedAt)<=now&&Date.parse(o.announcedAt)<now)
    .map(o=>({offset:Date.parse(o.announcedAt)-local(o.day,7),term:leadership(o.day)?.termId,day:o.day}))
    .filter(r=>r.offset>=-48*H&&r.offset<=2*H&&r.offset>offset);
  const count=items=>items.filter(r=>r.offset<=offset+3*H).length;
  const own=rows.filter(r=>current&&r.term===current.termId);
  const estimate=rows.length>=5&&finite(base)&&offset>=-24*H&&offset<2*H?
    +(base*count(rows)/rows.length).toFixed(1):null;
  return {remaining:rows.length,hits:count(rows),leader:current?.superintendent,own:own.length,ownHits:count(own),estimate,until:iso(now+3*H)};
}
export function regionalView(feed,day,now,history){
  const age=now-Date.parse(feed?.checked),fresh=!feed?.error&&age>=0&&age<600000;
  const districts=neighbors.map(([district])=>{
    const r=fresh&&feed.districts?.find(x=>x.name===district);
    const reports=r?.report?classify(r.report):[];
    const dated=reports.length===1&&reports[0].date===day&&!reports[0].correction&&reports[0].status===r.status;
    const past=history.filter(x=>x.district===district&&x.day<day&&!x.retracted&&!x.superseded&&!x.correction);
    return {district,status:!r?"Unavailable":!r.report?"No listing":dated?r.status:"Review date",
      days:new Set(past.map(x=>x.day)).size,verified:new Set(past.filter(x=>x.verified).map(x=>x.day)).size};
  });
  return {fresh,checked:feed?.checked,districts,dated:districts.filter(r=>closed(r.status)).map(r=>r.district)};
}
export function neighborsInTime(rows,day,x,now){
  if(!x)return [];
  const lead=local(day,7)-now, values=[];
  for(const r of rows){
    if(r.mode!=="ndfd-proxy"||Date.parse(day)-Date.parse(r.day)<=3*D||Date.parse(r.cutoff)>=now||
        ![r.low,r.snow,r.ice,r.ruralSnow,r.eveningSnow,x.eveningSnow,x.low,x.ruralSnow,x.snow].every(finite))continue;
    const gap=(local(r.day,7)-Date.parse(r.cutoff)-lead)/H;
    if(!finite(gap)||gap<0||gap>6||Date.parse(r.earliest)<=Date.parse(r.cutoff)||Date.parse(r.announcedAt)<=Date.parse(r.cutoff))continue;
    const distance=Math.hypot((r.low-x.low)/8,r.snow-x.snow,r.ruralSnow-x.ruralSnow,
      2*(r.ice-Number(x.ice)),r.eveningSnow-x.eveningSnow,gap/6);
    const verified=r.verified&&Date.parse(r.confirmedAt)<=now&&Date.parse(r.earliest)>Date.parse(r.cutoff);
    values.push({day:r.day,score:Math.round(100*Math.exp(-distance/2)),low:r.low,snow:r.snow,
      status:verified?r.status:"Unknown",horizon:r.horizon});
  }
  const best=[];
  for(const v of values.sort((a,b)=>b.score-a.score||b.day.localeCompare(a.day))){
    if(v.score>=30&&best.every(b=>Math.abs(Date.parse(b.day)-Date.parse(v.day))>3*D))best.push(v);
    if(best.length===5)break;
  }
  return best;
}
export function scorecard(db,scores,now){
  const start=now-24*H;
  const bins=new Map();
  for(const row of db.prepare("SELECT time,reason,run_id FROM checks WHERE district=? AND time BETWEEN ? AND ? ORDER BY time").iterate(name,iso(start),iso(now))){
    const bin=Math.floor((now-Date.parse(row.time))/(15*60000));
    if(bin>=0&&bin<96&&row.run_id&&!row.reason)bins.set(bin,true);
  }
  const notices=db.prepare("SELECT affected_day day,first_seen seen,published_at sent FROM social_events WHERE district=? AND status IN ('AMI','Closed','Delayed','Early release') AND published_at IS NOT NULL AND first_seen<=? ORDER BY first_seen").all(name,iso(now));
  const delays=new Map();
  for(const r of notices){
    const minutes=(Date.parse(r.seen)-Date.parse(r.sent))/60000;
    if(r.day&&minutes>=0&&minutes<=1440&&!delays.has(r.day))delays.set(r.day,minutes);
  }
  return {coverage:bins.size,total:96,detected:delays.size,fast:[...delays.values()].filter(x=>x<5).length,
    slots:(scores?.checkpoints||[]).map(r=>({hours:r.hours,n:r.n,positive:r.positives,misses:r.missed,falseAlarms:r.falseAlarms,
      detection:r.positives?1-r.missRate:null,falseRate:r.falsePositiveRate,lead:r.lead}))};
}
export function readDepth(db,now){
  return depthState(db.prepare("SELECT site,day,checked,depth FROM snow_depth_history WHERE district=? AND checked BETWEEN ? AND ?").all(name,iso(now-4*D),iso(now)),now);
}
export function buildWatch(db,state,now,{outcomes,past,regional,scores,recovery,surface,competition,memory}){
  const f=state.forecast,day=f.targetDate;
  const ready=!!day&&competition?.day===day&&competition.validUntil>now;
  const inputs=ready?competition.audit.inputs:null;
  const x=inputs?{...inputs,eveningSnow:diff(inputs.stormSnow,inputs.snow)}:null;
  const deltas=trajectory(db,day,x,now);
  const rapid=deltas.some(r=>r.hours<=6&&(r.snow>=0.5||r.rural>=0.5||r.ice==="New"||r.base>=10||r.low<=-4&&x?.low<=32));
  const depth=memory||{list:[],max:null};
  const points=state.points||[];
  const observed=points.some(p=>{const age=now-Date.parse(p.observation?.observedAt);return age>=0&&age<1.5*H&&active.test(p.observation?.description)});
  const winter=!!x&&(x.ice||x.stormSnow>0||x.schoolDaySnow>0||points.some(p=>p.hours?.some(h=>
    Date.parse(h.endTime)>now&&Date.parse(h.startTime)<local(day,16)&&active.test(h.shortForecast))));
  const recent=finite(recovery?.elapsed)&&recovery.elapsed<=24;
  const activeRoad=!!recovery?.blocked;
  const previous=db.prepare("SELECT phase,stamp FROM storm_watch WHERE district=? AND stamp BETWEEN ? AND ? ORDER BY stamp DESC").all(name,iso(now-72*H),iso(now));
  const pending=previous.find(s=>["Active","Recovery","Refreeze risk"].includes(s.phase));
  const clear=!!pending&&depth.max===0&&recovery?.improving&&!observed&&!winter;
  let phase=phaseFor({observed,activeRoad,refreeze:surface?.refreeze||competition?.audit?.freeze,depth:depth.max,recent,rapid,winter,ready,clear});
  if(phase==="Monitoring"&&pending&&previous[0]?.phase!=="Resolved"&&now-Date.parse(pending.stamp)<6*H)phase="Recovery pending";
  const timeline=[];
  for(const r of [{phase,stamp:iso(now)},...previous]){
    if(timeline.at(-1)?.phase===r.phase)timeline.at(-1).stamp=r.stamp;
    else if(timeline.length<6)timeline.push({...r});else break;
  }
  const checkpoints=checkpointsFor(db,day,now);
  const prior=db.prepare("SELECT DISTINCT day FROM comparison_runs WHERE district=? AND day<? AND stamp<=? ORDER BY day DESC LIMIT 5").all(name,day,iso(now)).map(({day:target})=>{
    const events=db.prepare("SELECT payload FROM history WHERE district=? AND day=? AND kind='outcome' AND time<=? ORDER BY id").all(name,target,iso(now)).map(r=>JSON.parse(r.payload));
    const last=events.at(-1);
    const first=Math.min(...events.map(x=>Date.parse(x.announcedAt)).filter(finite));
    return {day:target,status:last?.verified?last.outcome:"Outcome unverified",slots:checkpointsFor(db,target,now,first)};
  });
  return {day,checkpoints,prior,checked:iso(now),weatherAt:state.checkedAt,x,depth,phase,timeline,rapid,deltas,
    region:regionalView(state.regional,day,now,regional),matches:neighborsInTime(past,day,x,now),
    timing:timing(outcomes,day,now,x?.base),scorecard:scorecard(db,scores,now)};
}

// Display only snapshots originally logged for the target. Never recreate a missed cutoff.
export function checkpointsFor(db,day,now,first=Infinity){
  const query=db.prepare("SELECT stamp,body FROM comparison_runs WHERE district=? AND day=? AND stamp BETWEEN ? AND ? ORDER BY stamp DESC");
  return [["Prior noon",-12],["3 PM",-9],["6 PM",-6],["9 PM",-3],["Midnight",0],["3:30 AM",3.5],["4:30 AM",4.5]].map(([label,h])=>{
    const t=local(day,h);
    if(t>=first)return {label,status:"Already announced"};
    if(t>now)return {label,status:"Upcoming"};
    for(const row of query.iterate(name,day,iso(t-H/2),iso(t))){
      const v=JSON.parse(row.body);
      if(v.day!==day||!(v.validUntil>t)||!finite(v.results?.Morning?.probability))continue;
      return {label,at:row.stamp,base:v.results.Morning.probability,weather:v.results["Winter fit"]?.probability,
        rural:v.results["Rural fit"]?.probability,depth:v.results["Persistent snow"]?.probability};
    }
    return {label,status:"No fresh record"};
  });
}
