import { accessStress } from "./winter-shadow.mjs";
import { district } from "./districts.mjs";
import { local } from "./historical/archive.mjs";
import { metrics } from "./historical/skills.mjs";
import { announcementTiming, classifyOutcome } from "./historical/targets.mjs";
import { classify } from "./social.mjs";
const valid = p=>Number.isFinite(p)&&p>=0&&p<=100;
const hour=3600000;
const labels=["Morning","Recovery","Transportation","Storm","District","Regional","History","Snowpack","Ensemble","Winter fit","Rural fit","Access stress","Persistent snow"];
export function competition(state,report,now=Date.now()){
  const f=state.forecast, p=f.provisional, day=f.targetDate;
  if(state.conflicts?.some(c=>c.date===day) || f.status!=="Live" || !f.review || !p || !valid(f.probability) || state.outcome ||
    p.base!==f.probability || p.inputs.day!==day ||
    !(now-Date.parse(p.checkedAt)>=0 && now-Date.parse(p.checkedAt)<30*60000))return null;
  const results={};
  function add(key,value,reason,refs=[]){
    results[key]={probability:valid(value)?Math.round(value):null,reason,refs};
  }
  const base=f.probability;
  add("Morning",base,"Reviewed NWS rule",[f.id]);
  add("Recovery",p.probability,"Evening, dismissal, cold and recovery",[p.checkedAt]);
  const driver=p.road.driver;
  const roads=state.roads?.error?[]:(state.roads?.segments || []).filter(r=>!r.stale &&
    now>=Date.parse(r.observedAt) && now-Date.parse(r.observedAt)<2*hour &&
    Date.parse(r.expiresAt)>now && ["clear","mostly clear","partly covered","covered","closed"].includes(r.condition));
  const roadReady=roads.length && (!driver || roads.some(r=>r.name===driver.name && r.observedAt===driver.observedAt));
  const freeze=report.impacts?.zones?.some(z=>z.rural && z.refreeze===true);
  add("Transportation",roadReady?base+(1-base/100)*Math.max(p.effects.roads,freeze?6:0):null,
    roadReady?roads.length+" timed segments"+(freeze?" · possible rural refreeze":""):"Needs current road observations",
    roads.map(r=>[r.name,r.condition,r.observedAt,r.expiresAt]));
  const windows=[f.stormTotalTrial,f.schoolDayTrial];
  const peak=windows.every(valid)?Math.max(base,...windows):null;
  add("Storm",peak===null?null:base+0.65*(peak-base),peak===null?"Incomplete extended forecast":"Evening through dismissal",windows);
  const d=report.leadership;
  add("District",d?.eligible && d.targetDate===day?d.probability:null,d?.reason || "District behavior",[d?.version,d?.days,d?.horizon]);
  const region=state.regional;
  const neighbors=new Set();
  if(!region?.error && now>=Date.parse(region?.checked) && now-Date.parse(region.checked)<600000){
    for(const row of region.districts || []){
      if(!row.name || !["AMI","Closed"].includes(row.status) || !row.report)continue;
      const notices=classify(row.report).filter(x=>x.date===day);
      if(notices.length===1 && !notices[0].correction && notices[0].status===row.status)neighbors.add(row.name);
    }
  }
  add("Regional",neighbors.size>=2?base+(1-base/100)*Math.min(12,neighbors.size*3):null,
    neighbors.size+" dated media listings · needs two", [...neighbors]);
  const cases=report.matches.filter(r=>r.eligible && r.score>=50);
  const positives=cases.filter(r=>["Closed","AMI"].includes(r.status)).length;
  const balanced=cases.length>=4 && positives>=2 && cases.length-positives>=2;
  add("History",balanced?(base*10+100*positives)/(10+cases.length):null,
    cases.length+" eligible similar storms · needs two per class",cases.map(r=>r.day));
  // Separate trial. Daily snowfall is not a substitute for depth or road observations.
  const pack=report.plan?.pack;
  const sites=pack?.sites.filter(s=>Number.isFinite(s.depth))||[];
  const depth=sites.length?Math.max(...sites.map(s=>s.depth)):null;
  const rural=report.plan?.stations.filter(s=>district.locations.some(([name,,,isRural])=>isRural&&s.name===name))||[];
  const frozen=rural.some(s=>s.frozen>=12);
  const thawFreeze=rural.some(s=>s.refreeze);
  const usable=pack?.expires>now && depth!==null && rural.some(s=>s.hours>=12) &&
    Date.parse(day)-Date.parse(pack.day)<=2*86400000 && p.inputs.low<=32;
  const increment=usable && depth>=1 ? Math.min(18,depth*2+(frozen?3:0)+(thawFreeze?3:0)):0;
  add("Snowpack",usable?base+(1-base/100)*increment:null,
    usable?depth+"″ max station depth · experimental":"Needs recent depth, freezing low and rural hours",
    pack?[pack.day,pack.checked,sites.map(s=>[s.name,s.depth]),frozen,thawFreeze]:[]);
  const memory=report.memory;
  const paired=memory?.list.filter(s=>s.fresh&&s.day===pack?.day&&Number.isFinite(s.change)&&
    sites.some(t=>t.name===s.site&&t.depth===s.depth))||[];
  const retained=paired.filter(s=>s.depth>=1&&s.change>=-1);
  const continuous=rural.some(s=>s.hours>=12&&s.frozen===s.hours);
  const weight=retained.length&&continuous?Math.min(12,Math.max(...retained.map(s=>s.depth))*1.5):0;
  add("Persistent snow",usable&&paired.length?
    base+(1-base/100)*Math.min(28,increment+weight):null,
    retained.length+" sites retaining snow · "+(continuous?"continuous forecast freeze":"thaw or limited hours"),
    retained.map(s=>[s.site,s.depth,s.change,s.day]));
  const trial=report.trial;
  const refs=trial?[trial.created,trial.inputs,trial.count]:[];
  for(const [name,key] of [["Winter fit","forecast"],["Rural fit","rural"]]){
    add(name,trial?.values[key],trial?.reason||"No current fit",refs);
  }
  const stress=accessStress({roads,depth:usable?depth:null,rural,low:p.inputs.low,base,count:trial?.count??0,recovery:report.recovery,surface:report.surface});
  add("Access stress",stress?.value,stress?.reason||"Needs rural hours and fresh depth or connector observations",[...refs,report.recovery?.end,report.recovery?.status,report.recovery?.limited,report.surface?.checked,report.surface?.sites]);
  const voters=["Morning","Recovery","Transportation","Storm","District","History"]
    .filter(k=>valid(results[k].probability));
  add("Ensemble",voters.length>=3?voters.reduce((a,k)=>a+results[k].probability,0)/voters.length:null,
    "Equal weights · excludes media · needs three models",voters);
  const risks=report.impacts?.checkpoints?.filter(c=>!c.archived).map(c=>c.risk)||[];
  const flags=[];
  if(!roadReady)flags.push("No timed road coverage");
  if(peak===null)flags.push("Missing forecast window");
  if(valid(peak)&&peak-base>=15)flags.push("Morning estimate misses later or earlier snow");
  if(p.effects.roads>=8 && base<20)flags.push("Road reports challenge low forecast");
  if(f.review.sensitive)flags.push("Sensitive to weather assumptions");
  const exposure=risks.includes("High")||p.effects.roads>=16?"High":
    risks.includes("Elevated")||p.effects.roads>0||freeze?"Elevated":
    risks.length&&risks.every(k=>k==="Low")?"Low":"Unknown";
  return {version:"comparison-1",day,run:f.id,results,flags,exposure,
    snowpack:pack||null,
    audit:{inputs:p.inputs,effects:p.effects,challenge:p.challenge,priorDay:p.priorDay,freeze},
    weatherAt:state.checkedAt,roadAt:state.roads?.checked,regionalAt:region?.checked,
    validUntil:Math.min(Date.parse(state.checkedAt)+1800000,
      ...roads.map(r=>Math.min(Date.parse(r.expiresAt),Date.parse(r.observedAt)+2*hour)),
      ...(usable?[pack.expires]:[]),
      ...(usable&&stress&&report.surface?[report.surface.expires]:[]),
      ...(neighbors.size?[Date.parse(region.checked)+600000]:[]))};
}

export function recordComparison(db,model,now=Date.now()){
  if(!model || !(model.validUntil>now))return;
  db.prepare("INSERT INTO comparison_runs(district,day,stamp,body) VALUES(?,?,?,?)")
    .run(district.name,model.day,new Date(now).toISOString(),JSON.stringify(model));
}

export function evaluateModels(db,history,now=Date.now()){
  const days=Object.groupBy(history.filter(r=>r.kind==="outcome"&&Date.parse(r.time)<=now),r=>r.day);
  const rows=[],reports=[];

  for(const [day,events] of Object.entries(days)){
    const d=events.at(-1);
    const y=classifyOutcome({status:d.outcome,weather:d.weather}).value;
    const first=Math.min(...events.map(e=>Date.parse(e.announcedAt)));
    if(events.some(e=>Date.parse(e.announcedAt)>Date.parse(e.time)) || !d.verified || y===null || !Number.isFinite(first) || first>Date.parse(d.time) ||
       !announcementTiming(d,null,new Date(first).toISOString()).verified)continue;

    const runs=db.prepare("SELECT stamp,body FROM comparison_runs WHERE district=? AND day=? AND stamp<? ORDER BY id DESC")
      .all(district.name,day,new Date(first).toISOString()).map(r=>({...JSON.parse(r.body),at:Date.parse(r.stamp)}))
      .filter(r=>r.version==="comparison-1" && r.day===day);
    const slots=[];
    for(const lead of [24,12,6,3]){
      const cutoff=local(day,7)-lead*hour;
      if(cutoff>=first || cutoff>now)continue;
      const run=runs.find(r=>r.at<=cutoff);
      if(!run || cutoff-run.at>hour/2 || run.validUntil<=cutoff)continue;
      const predictions=Object.fromEntries(labels.map(k=>[k,run.results[k]?.probability]));
      if(!valid(predictions.Morning))continue;
      rows.push({lead,y,predictions});
      slots.push({lead,predictions,flags:run.flags});
    }
    reports.push({day,status:d.outcome,slots});
  }
  const scores=[24,12,6,3].map(lead=>({lead,models:labels.map(name=>{
    const pairs=rows.filter(r=>r.lead===lead && valid(r.predictions[name]));
    const score=k=>metrics(pairs.map(r=>({lead,y:r.y,p:r.predictions[k]/100})));
    return {name,...score(name),baseline:score("Morning").brier};
  })}));
  return {scores,reports:reports.sort((a,b)=>b.day.localeCompare(a.day)).slice(0,10)};
}
