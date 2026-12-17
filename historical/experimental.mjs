// Offline workbench. No inferred outcome goes into evidence, replays or publication.
import { streak } from "../winter-shadow.mjs";
import { leadership } from "../leadership.mjs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { writeFileSync } from "node:fs";
import { district } from "../districts.mjs";
import { local, latest } from "./archive.mjs";
import { weather } from "./replay.mjs";
import { design, metrics } from "./benchmark.mjs";
import { classifyOutcome } from "./targets.mjs";

const root=new URL("../data/",import.meta.url);
const winter=day=>Number(day.slice(0,4))-Number(day.slice(5,7)<7);
const prior=(day,n)=>new Date(Date.parse(day)-n*86400000).toISOString().slice(0,10);
const weights=[0,0.25,0.5,1];
const fields=["low","snow","ice","eveningSnow"];
const lagFields=["depth","recentSnow","cold"];
export function label(c,o,notices=[]){
  if(!c.scheduled||!c.version||c.version==="official-outcome-confirmed")return null;
  if(notices.some(n=>n.correction||!o||n.status!==o.status))return null;
  if(!o)return {y:0,inferred:true,status:"Inferred open"};
  const {value}=classifyOutcome(o);
  if(value===null||o.verified===false)return null;
  return {y:value,inferred:false,status:o.status};
}

// Daily station release lags are unknown. Keep these in a separate diagnostic.
export function lagged(day,station){
  const a=station.get(prior(day,2)), b=station.get(prior(day,3));
  if(![a?.SNWD,a?.SNOW,b?.SNOW,a?.TMAX].every(Number.isFinite))return null;
  return {depth:a.SNWD,recentSnow:a.SNOW+b.SNOW,cold:Math.max(0,32-a.TMAX)};
}
export function samples(db,climate){
  if(district.name!=="Francis Howell")throw Error("FHSD only");
  const station=new Map(climate.prepare("SELECT day,body FROM daily WHERE station=?").all("USC00238805").map(r=>[r.day,JSON.parse(r.body)]));
  const notices=Map.groupBy(db.prepare("SELECT payload FROM evidence WHERE district=? AND kind='notice'").all(district.name).map(x=>JSON.parse(x.payload)),r=>r.day);
  const outcomes=new Map(latest(db,"outcome").map(o=>[o.day,o]));
  const revisions=Map.groupBy(db.prepare("SELECT payload FROM evidence WHERE district=? AND kind='outcome'").all(district.name).map(x=>JSON.parse(x.payload)),r=>r.day);
  const forecast=[],history=[],excluded=[],inventory=[];
  for(const c of latest(db,"calendar")){
    const {day}=c, year=winter(day);
    if(!c.scheduled||year<2023||year>2025||day<year+"-11-01"||day>=(year+1)+"-04-01")continue;
    const o=outcomes.get(day), alerts=notices.get(day)||[];
    const result=label(c,o,alerts);
    if(!result){excluded.push({day,reason:"unresolved, conflicting or non-weather"});continue}
    const at=local(day,-12);
    const times=[...alerts,...(revisions.get(day)||[])].flatMap(x=>[x.announcedAt,x.publishedAt]).map(t=>Date.parse(t)).filter(Number.isFinite);
    if(times.some(t=>t<=at)||(!result.inferred&&o.status!=="Open"&&!times.length)){
      excluded.push({day,reason:"announcement already made or missing time"});continue;
    }
    const row={day,year,...result,calendarId:c.id,outcomeId:o?.id??null,cutoff:new Date(at).toISOString()};
    const lag=lagged(day,station);
    if(lag)history.push({...row,...lag});
    const w=weather(db,day,at);
    const usable=w?.mode==="ndfd-proxy"&&fields.every(k=>Number.isFinite(w[k]));
    if(usable){
      const prev=outcomes.get(prior(day,1));
      const recovery=Number(prev?.weather===true&&["Closed","AMI"].includes(prev.status)&&
        Date.parse(prev.announcedAt)<at&&w.low<=32);
      forecast.push({...row,...w,recovery,frozenStreak:w.low<=32?streak(day,at,outcomes):0});
    }
    inventory.push({...row,lagged:Boolean(lag),forecast:usable});
  }
  return {inventory,history,forecast,excluded};
}

// Each weather closure sequence is one training event. Do not turn consecutive
// assumed open dates into one season-long event.
export function grouped(rows){
  let last=null, eventId=null;
  return [...rows].sort((a,b)=>a.day.localeCompare(b.day)).map(r=>{
    if(!r.y)return {...r,eventId:r.day};
    if(!last||prior(r.day,3)>last)eventId=r.day;
    last=r.day;
    return {...r,eventId};
  });
}
export function fit(rows,keys,weight){
  const train=rows.filter(r=>!r.inferred||weight>0);
  if(new Set(train.map(r=>r.y)).size<2)return null;
  const events=Map.groupBy(train,r=>r.eventId);
  const sample=train.map(r=>(r.inferred?weight:1)/events.get(r.eventId).length);
  // Bound extrapolation to the earlier winters' observed feature range.
  const bounds=Object.fromEntries(keys.map(k=>{
    const values=train.map(r=>r[k]);
    return [k,[Math.min(...values),Math.max(...values)]];
  }));
  const model=design(train,keys,sample);
  return {artifact:{...model.artifact,bounds},score:r=>model.score(Object.fromEntries(keys.map(k=>{
    const [lo,hi]=bounds[k];
    return [k,Math.max(lo,Math.min(hi,r[k]))];
  })))};

}
export function run(rows,keys){
  const data=grouped(rows);
  return weights.map(weight=>{
    const folds=[2024,2025].map(year=>{
      const train=data.filter(r=>r.year<year);
      const test=data.filter(r=>r.year===year);
      const model=fit(train,keys,weight);
      if(!model||!test.length)return {year,reason:"Missing class or test data"};
      const predictions=test.map(r=>({day:r.day,eventId:r.eventId,y:r.y,inferred:r.inferred,p:model.score(r),v2:r.v2}));
      const uncertain=predictions.filter(r=>r.inferred);
      const sensitivity=uncertain.length?uncertain.map(row=>metrics(predictions.map(r=>r===row?{...r,y:1}:r),"p").brier):[];
      const oneCorrection=sensitivity.length?[Math.min(...sensitivity),Math.max(...sensitivity)]:null;
      return {year,train:train.length,oneCorrection,predictions,trial:metrics(predictions,"p"),
        baseline:keys.includes("snow")?metrics(predictions,"v2"):null,
        inferred:test.filter(r=>r.inferred).length};
    });
    const model=fit(data,keys,weight);
    return {weight,folds,artifact:model?.artifact??null};
  });
}
// Compare only different terms under similar forecast conditions. Descriptive only.
export function termCheck(rows){
  const groups=Map.groupBy(grouped(rows),r=>leadership(r.day)?.termId);
  groups.delete(undefined);
  const results=[];
  for(const [term,data] of groups){
    const prior=[...groups].filter(([id])=>id<term).flatMap(([,g])=>g);
    if(!prior.length)continue;
    const used=new Set(),pairs=[];
    for(const r of data.filter(x=>x.snow>=0.1||x.ice||x.low<=15)){
      const candidates=prior.filter(p=>!used.has(p.eventId)&&p.ice===r.ice&&Math.abs(p.low-r.low)<=5&&
        Math.abs(p.snow-r.snow)<=0.5&&Math.abs(p.eveningSnow-r.eveningSnow)<=0.5&&Math.abs(p.ruralSnow-r.ruralSnow)<=0.5);
      const distance=p=>Math.abs(p.low-r.low)/5+2*(Math.abs(p.snow-r.snow)+Math.abs(p.eveningSnow-r.eveningSnow)+Math.abs(p.ruralSnow-r.ruralSnow));
      const match=candidates.sort((a,b)=>distance(a)-distance(b))[0];
      if(!match||used.has(r.eventId))continue;
      used.add(match.eventId);used.add(r.eventId);
      pairs.push({day:r.day,prior:match.day,inferred:r.inferred||match.inferred,different:r.y!==match.y});
    }
    results.push({term,pairs});
  }
  return results;
}
export function experiment(db,climate){
  const {inventory,history,forecast,excluded}=samples(db,climate);
  const rural=run(forecast,[...fields,"ruralSnow","frozenStreak"]);
  const terms=Object.entries(Object.groupBy(grouped(forecast),r=>leadership(r.day)?.superintendent||"Unknown")).map(([name,rows])=>({
    name,days:rows.length,assumed:rows.filter(r=>r.inferred).length,closures:rows.filter(r=>r.y).length,
    events:new Set(rows.filter(r=>r.y).map(r=>r.eventId)).size,
    seasons:new Set(rows.map(r=>r.year)).size,
    documentedInPerson:rows.filter(r=>!r.inferred&&!r.y).length
  }));
  return {matched:termCheck(forecast),rural,terms,version:2,created:new Date().toISOString(),experimental:true,inventory,excluded,
    lagged:run(history,lagFields),forecast:run(forecast,fields),recovery:run(forecast,[...fields,"recovery"])};
}
const fmt=n=>n==null?"—":n.toFixed(3);
export function markdown(result){
  const a=result.inventory;
  const lines=["# FHSD experimental winter model","","Research only. The target is weather-related loss of in-person instruction. A weather early dismissal counts as in-person. Absence of a recorded disruption creates a provisional negative only in this experiment.","",
    "| Winter | Presumed open | Documented outcomes | Prior-noon forecasts | Lagged station data |",
    "|---|---:|---:|---:|---:|"];
  for(const year of [2023,2024,2025]){
    const rows=a.filter(r=>r.year===year);
    lines.push("| "+[year+"–"+String(year+1).slice(2),rows.filter(x=>x.inferred).length,rows.filter(x=>!x.inferred).length,rows.filter(x=>x.forecast).length,rows.filter(x=>x.lagged).length].join(" | ")+" |");
  }
  lines.push("","Excluded dates — "+result.excluded.map(r=>r.day+" ("+r.reason+")").join(", "),"",
    "## Earlier winters predict the following winter","",
    "Brier scores measure squared error, lower is better. Scores treat inferred open days as negatives in testing. The correction range reclassifies one presumed open test day at a time as closed, holding forecasts and event weights fixed. A missed closure has a score below 50%. Weight changes apply only to training. Consecutive documented disruptions within three days share one event weight. Inputs outside the earlier training range are clipped to that range. The rural variant adds peak rural snowfall and the length of an announced closure streak during freezing conditions. No score here establishes live accuracy.","",
    "Lagged history uses Weldon Spring station depth, snowfall and cold two to three days earlier. Publication times are unknown. This diagnostic stays separate from the NOAA forecast trial. The recovery variant adds a prior calendar day disruption recorded before noon with a forecast low at or below freezing. Notice times are provisional.","",
    "| Inputs | Test winter | Inferred weight | Test days | Inferred | Misses / closures | Trial Brier | V2 Brier | One correction |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|");
  for(const key of ["lagged","forecast","recovery","rural"])for(const {weight,folds} of result[key])for(const f of folds){
    lines.push("| "+[key,f.year,weight,f.trial?.n??"Unavailable",f.inferred??"—",f.trial?f.trial.misses+" / "+f.trial.positives:"—",fmt(f.trial?.brier),fmt(f.baseline?.brier),f.oneCorrection?.map(fmt).join("–")??"—"].join(" | ")+" |");
  }
  lines.push("","## Individual prior-noon estimates at half weight","","These estimates use earlier winters only. Calendar evidence can change. The 2026–27 season is reserved.","","| Date | Status | Frozen V2 | Forecast trial | With recovery |","|---|---|---:|---:|---:|");
  const predictions=k=>result[k].find(x=>x.weight===0.5).folds.flatMap(f=>f.predictions||[]);
  const extra=new Map(predictions("recovery").map(r=>[r.day,r.p]));
  for(const r of predictions("forecast"))lines.push("| "+[r.day,a.find(x=>x.day===r.day).status,...[r.v2,r.p,extra.get(r.day)].map(x=>Math.round(x*100)+"%")].join(" | ")+" |");
  lines.push("","## Superintendent evidence","","The district model remains pooled. Terms coincide with different winters. Inferred days do not count as documented in-person examples.","",
    "| Superintendent | Winters | Forecasts | Inferred | Documented in person | Disruptions | Storm clusters |","|---|---:|---:|---:|---:|---:|---:|");
  for(const t of result.terms)lines.push("| "+[t.name,t.seasons,t.days,t.assumed,t.documentedInPerson,t.closures,t.events].join(" | ")+" |");
  for(const t of result.matched)lines.push("","Cross-term check for "+t.term+" found "+t.pairs.length+" forecast pairs. "+t.pairs.filter(x=>!x.inferred).length+" have documented decisions on both sides. Match limits are 5°F for low, half an inch for evening, morning and rural snow, and the same ice flag. These comparisons cannot establish a leadership effect.");
  return lines.join("\n")+"\n";
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const open=n=>new DatabaseSync(new URL(n+".sqlite",root),{readOnly:true});
  const db=open("replay"),climate=open("climate");
  try{
    const result=experiment(db,climate);
    const names=["forecast","recovery","rural"];
    const trial=k=>result[k].find(m=>m.weight===0.5);
    const shadow={version:1,district:district.name,created:result.created,through:"2026-03-31",
      trained:result.inventory.filter(r=>r.forecast).length,terms:result.terms,
      models:Object.fromEntries(names.map(k=>[k,trial(k).artifact])),
      folds:names.flatMap(k=>trial(k).folds.filter(f=>f.trial).map(f=>({
        name:k,year:f.year,n:f.trial.n,brier:f.trial.brier,baseline:f.baseline.brier,
        missed:f.trial.misses,falseAlarms:f.trial.falseAlarms,closures:f.trial.positives})))};
    writeFileSync(new URL("shadow.json",root),JSON.stringify(shadow));
    writeFileSync(new URL("experimental.json",root),JSON.stringify(result,null,2));
    writeFileSync(new URL("experimental.md",root),markdown(result));
    console.log(markdown(result).split("\n").slice(4,10).join("\n"));
  }finally{db.close();climate.close()}
}
