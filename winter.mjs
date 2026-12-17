import { local } from "./historical/archive.mjs";
import { district } from "./districts.mjs";
import { snow, exposure } from "./model.mjs";
const H=3600000, D=24*H, iso=t=>new Date(t).toISOString();
const finite=Number.isFinite;
const shift=(day,n)=>iso(Date.parse(day)+n*D).slice(0,10);
export function parseCoop(html,kind,now=Date.now()){
  const rows=[];
  for(const part of html.split(/id="mnContainer-[^"]+">/i).slice(1)){
    const text=part.split("</div>")[0];
    const match=text.match(/^(SNOW DEPTH|24 HOUR SNOWFALL) DATA IN INCHES,\s*(?:REPORTED|ENDING) AT 7 AM (\w+) (\w+ \d+, 20\d\d)\./i);
    if(!match || (kind==="depth")!==/DEPTH/i.test(match[1]))continue;
    const stamp=Date.parse(match[3]+" UTC");
    if(!finite(stamp)||new Date(stamp).toLocaleDateString("en-US",{weekday:"long",timeZone:"UTC"}).toUpperCase()!==match[2].toUpperCase())continue;
    const day=iso(stamp).slice(0,10),at=local(day,7);
    if(at>now || now-at>7*D)continue;
    const section=text.split(/\bMISSOURI\b/)[1]?.split(/ILLINOIS/)[0]||"";
    for(const [,name,value] of section.matchAll(/^[ \t]*(St Peters|NWS WFO|Cottleville|Weldon Spring|St Charles)[ \t]+(T|\d+(?:\.\d+)?)[ \t]*\r?$/gm)){
      if(value!=="T" && +value>120)continue;
      rows.push({name,day,at:iso(at),kind,inches:value==="T"?0:+value,trace:value==="T"});
    }
  }
  return rows;
}
export async function collectSnow(){
  if(district.office!=="LSX")throw Error("No local snow station profile");
  const now=Date.now();
  const sources=["depth","fall"].map(key=>"https://www.weather.gov/lsx/dailycoopsnow"+key);
  const responses=await Promise.allSettled(sources.map(async(url,i)=>{
    const response=await fetch(url,{signal:AbortSignal.timeout(14000),redirect:"error"});
    if(!response.ok)throw Error("NWS snow report "+response.status);
    return parseCoop(await response.text(),i?"fall":"depth",now);
  }));
  const rows=responses.flatMap(r=>r.value||[]);
  if(!rows.length)throw Error("No recent local cooperative reports");
  return {checked:iso(Date.now()),sources,rows};
}
export function pack(feed,now){
  if(!(Date.parse(feed?.checked)<=now && now-Date.parse(feed.checked)<3*H))return null;
  if(!Array.isArray(feed.rows))return null;
  const rows=feed.rows.filter(r=>Date.parse(r.at)<=now && finite(r.inches));
  const day=rows.map(r=>r.day).sort().at(-1);
  if(!day||now-local(day,7)>30*H)return null;
  const sites=[...new Set(rows.map(r=>r.name))].map(name=>{
    function get(kind,offset=0){
      const list=rows.filter(r=>r.name===name&&r.kind===kind&&r.day===shift(day,-offset));
      return list.length===1?list[0].inches:null;
    }
    const totals=[1,2,3].map(n=>{
      const values=Array.from({length:n},(_,i)=>get("fall",i));
      return values.every(finite)?+values.reduce((a,b)=>a+b,0).toFixed(2):null;
    });
    return {name,depth:get("depth"),totals,trace:rows.some(r=>r.name===name&&r.day===day&&r.trace)};
  }).filter(s=>finite(s.depth)||finite(s.totals[0]));
  return {day,sites,checked:feed.checked,observedAt:iso(local(day,7)),sources:feed.sources,
    expires:Math.min(Date.parse(feed.checked)+3*H,local(day,7)+30*H)};
}
export function winters(rows,calendar,outcomes,now){
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:district.zone}).format(now);
  const end=+today.slice(0,4)-Number(+today.slice(5,7)<7);
  const known=new Map(outcomes.filter(o=>o.status!=="Unknown"&&Date.parse(o.confirmedAt)<=now).map(o=>[o.day,o.status]));
  const schedule=new Map(calendar.map(c=>[c.day,c.scheduled]));
  return Array.from({length:10},(_,i)=>{
    const year=end-i;
    const dates=rows.filter(r=>r.day>=year+"-11-01"&&r.day<(year+1)+"-04-01"&&r.day<today)
      .sort((a,b)=>a.day.localeCompare(b.day));
    const pending=dates.filter(r=>schedule.get(r.day)===true&&!known.has(r.day));
    return {year,days:dates.length,events:dates.filter((r,i)=>!i||Date.parse(r.day)-Date.parse(dates[i-1].day)>3*D).length,
      unscheduled:dates.filter(r=>!schedule.has(r.day)).length,open:dates.filter(r=>known.get(r.day)==="Open").length,
      known:dates.filter(r=>known.has(r.day)).length,pending:pending.length};
  });
}
function windowAt(points,time){
  const sites=points.map(p=>{
    const hours=p.hours.filter(h=>h.temperatureUnit==="F"&&finite(h.temperature)&&h.shortForecast);
    const at=h=>hours.find(x=>Date.parse(x.startTime)===time+h*H);
    const current=at(0), prior=[-3,-2,-1].map(at);
    const amount=snow(p.snow,time-3*H,time);
    if(!current||!prior.every(Boolean)||!finite(amount))return null;
    const wet=/snow|rain|sleet|drizzle|ice pellets/i;
    const refreeze=current.temperature<=32&&prior.some(h=>h.temperature>32&&wet.test(h.shortForecast));
    const ice=[...prior,current].some(h=>/freezing rain|sleet|freezing drizzle|ice pellets/i.test(h.shortForecast));
    const risk=exposure({inches:amount,low:current.temperature,rural:p.rural,ice,winter:/snow|flurr/i.test(current.shortForecast)});
    return {name:p.name,amount,temperature:current.temperature,risk:Math.max(risk,refreeze?35:0),ice,refreeze};
  });
  if(sites.length!==district.locations.length || sites.some(x=>!x))return null;
  const worst=sites.sort((a,b)=>b.risk-a.risk)[0];
  return {...worst,level:worst.risk>=65?"High":worst.risk>=25?"Elevated":"Low",time:iso(time)};
}
// Only use evidence captured by the start of an elapsed interval.
export function asOf(db,cutoff){
  if(!db)return [];
  const row=db.prepare("SELECT points FROM weather_snapshots WHERE district=? AND time<=? AND time>=? ORDER BY time DESC,id DESC LIMIT 1")
    .get(district.name,iso(cutoff),iso(cutoff-hourLimit));
  if(!row)return [];
  const fresh=t=>cutoff>=Date.parse(t)&&cutoff-Date.parse(t)<=12*H;
  return JSON.parse(row.points).filter(p=>fresh(p.gridAt)&&fresh(p.issuedAt)&&
    cutoff>=Date.parse(p.retrievedAt)&&cutoff-Date.parse(p.retrievedAt)<=hourLimit);
}
const hourLimit=H/2;
export function planning(state,now=Date.now(),db=null){
  const f=state.forecast,points=state.points||[];
  if(!["Live","Partial"].includes(f?.status)||state.outcome||!f.review||
     !district.locations.every(([name])=>points.some(p=>p.name===name))||
     !points.every(p=>[p.retrievedAt,p.gridAt,p.issuedAt].every((s,i)=>now>=Date.parse(s)&&now-Date.parse(s)<(i?12:0.5)*H)))return null;
  const day=f.targetDate;
  const stored=new Map();
  const read=t=>{
    if(!stored.has(t))stored.set(t,asOf(db,t));
    return stored.get(t);
  };
  function trip(t){
    if(t===null)return null;
    if(t-3*H>now)return windowAt(points,t);
    const selected=t<=now?read(t):points;
    const complete=selected.map(p=>{
      const hours=p.hours.filter(h=>Date.parse(h.startTime)>=Math.min(t,now));
      for(let n=1;n<=3;n++){
        const at=t-n*H;
        if(at>=now)continue;
        const earlier=read(at).find(s=>s.name===p.name);
        const slot=earlier?.hours.find(h=>Date.parse(h.startTime)===at);
        if(slot)hours.push(slot);
      }
      return {...p,hours};
    });
    const result=windowAt(complete,t);
    return result?{...result,archived:t<=now,mixed:t>now}:null;
  }
  const slots=[["Normal start",7,15],["One-hour delay",8,15],["Two-hour delay",9,15],["Early dismissal",7,12],["AMI",null,null]];
  const cache=new Map();
  const plans=slots.map(([label,a,b])=>{
    const windows=[a,b].map(h=>h===null?null:local(day,h));
    const [am,pm]=windows.map(t=>{
      if(!cache.has(t))cache.set(t,trip(t));
      return cache.get(t);
    });
    return {label,am,pm,windows:windows.map(t=>t===null?"Remote":t<=now?"Elapsed":iso(t)),
      peak:am&&pm?(am.risk>=pm.risk?am:pm):null};
  });
  const trips=[6,7,8,9,10,11,12,13,14,15,16,17].map(h=>{
    const t=local(day,h);
    return {hour:h,at:iso(t),trip:cache.has(t)?cache.get(t):trip(t)};
  });
  const stations=points.map(p=>{
    const obs=p.observation;
    const t=Date.parse(obs?.observedAt);
    const old=now>=t&&now-t<=1.5*H&&finite(obs.temperatureF)?read(t).find(x=>x.name===p.name):null;
    const h=old ? old.hours.find(x=>Date.parse(x.startTime)<=t&&Date.parse(x.endTime)>t&&x.temperatureUnit==="F"&&finite(x.temperature)):null;
    const hours=p.hours.filter(x=>Date.parse(x.startTime)>=now&&Date.parse(x.startTime)<now+24*H&&x.temperatureUnit==="F"&&finite(x.temperature));
    const wet=/snow|sleet|ice pellets|freezing rain|freezing drizzle/i;
    const start=hours.find(x=>wet.test(x.shortForecast));
    const rates=hours.map(x=>snow(p.snow,Date.parse(x.startTime),Date.parse(x.startTime)+H)).filter(finite);
    const temps=hours.map(x=>x.temperature);
    return {name:p.name,peak:rates.length===hours.length&&rates.length?Math.max(...rates):null,station:obs?.station,at:h?obs.observedAt:null,delta:h?+(obs.temperatureF-h.temperature).toFixed(1):null,
      frozen:temps.filter(x=>x<=32).length,hours:temps.length,thaw:temps.some(x=>x>32),
      refreeze:temps.some((x,i)=>x<=32&&temps.slice(0,i).some(y=>y>32)),
      start:start?.startTime||null,phase:start?.shortForecast||null};
  });
  return {plans,trips,stations,pack:pack(state.snowpack,now),partial:f.status==="Partial",day};
}
