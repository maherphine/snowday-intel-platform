import { readFileSync } from "node:fs";
import { district } from "./districts.mjs";
import { local } from "./historical/archive.mjs";
import { leadership } from "./leadership.mjs";

export function streak(day,cutoff,outcomes){
  let count=0;
  for(let i=1;i<=5;i++){
    const date=new Date(Date.parse(day)-i*86400000).toISOString().slice(0,10);
    const o=outcomes.get(date);
    if(!o||o.verified===false||o.weather!==true||!["Closed","AMI"].includes(o.status)||
      !(Date.parse(o.announcedAt)<cutoff))break;
    count++;
  }
  return count;
}
export function predict(model,inputs){
  if(!model?.fields?.length||model.weights.length!==model.fields.length+1)return null;
  let z=model.weights[0];
  for(const [i,k] of model.fields.entries()){
    const [lo,hi]=model.bounds[k];
    if(![inputs[k],lo,hi,model.scale[i],model.center[i],model.weights[i+1]].every(Number.isFinite)||
       lo>hi||model.scale[i]<=0)return null;
    z+=model.weights[i+1]*(Math.max(lo,Math.min(hi,inputs[k]))-model.center[i])/model.scale[i];
  }
  return Number.isFinite(z)?Math.round(100/(1+Math.exp(-z))):null;
}
export function shadow(state,outcomes,now,artifact){
  const f=state.forecast,p=f.provisional;
  if(!artifact){
    try{artifact=JSON.parse(readFileSync(new URL("./data/shadow.json",import.meta.url),"utf8"))}
    catch{return null}
  }
  if(artifact.version!==1||artifact.district!==district.name||artifact.through>=f.targetDate||
    !(Date.parse(artifact.created)<=now)||!artifact.models)return null;
  const term=leadership(f.targetDate);
  const result={trained:artifact.trained,term:term?.superintendent,terms:artifact.terms,folds:artifact.folds,
    created:artifact.created,day:f.targetDate,values:{},reason:"Waiting for complete, reviewed weather"};
  if(f.status!=="Live"||!f.review||state.outcome||state.conflicts?.some(x=>x.date===f.targetDate)||
    p?.inputs?.day!==f.targetDate||p.base!==f.probability||!(now>=Date.parse(p.checkedAt)&&now-Date.parse(p.checkedAt)<1800000)||
    !f.areas?.length||!district.locations.every(([name])=>f.areas.some(a=>a.name===name&&Number.isFinite(a.eveningSnow))))return result;
  const x=p.inputs;
  const count=streak(f.targetDate,now,new Map(outcomes.map(o=>[o.day,o])));
  const inputs={low:x.low,snow:x.snow,ice:Number(x.ice),ruralSnow:x.ruralSnow,
    eveningSnow:f.areas.reduce((s,a)=>s+a.eveningSnow,0)/f.areas.length,
    frozenStreak:x.low<=32?count:0};
  if(!Object.values(inputs).every(Number.isFinite)||typeof x.ice!=="boolean")return result;
  result.count=count;
  result.inputs=inputs;
  result.hoursFromNoon=Math.round((now-local(f.targetDate,-12))/3600000);
  result.reason="Experimental · trained on prior-noon forecasts";
  for(const [name,model] of Object.entries(artifact.models))result.values[name]=predict(model,inputs);
  return result;
}

// Independent stress test. Use only fresh connector reports and never infer plowing.
export function accessStress({roads,depth,rural,low,base,count,recovery,surface}){
  const links=roads.filter(s=>s.corridorCategory==="rural connector");
  const stations=rural.filter(s=>s.hours>=12);
  if(!Number.isFinite(low)||!stations.length||(!links.length&&!Number.isFinite(depth)))return null;
  const thaw=stations.every(s=>s.hours-s.frozen>=6&&!s.refreeze);
  const refreeze=stations.some(s=>s.refreeze)||surface?.refreeze===true;
  const packed=depth>=1&&low<=32;
  const postSnow=Number.isFinite(recovery?.elapsed)&&recovery.elapsed<=24;
  const cold=postSnow&&(recovery.limited||surface?.littleWarming===true)&&low<=32;
  const repeat=postSnow&&recovery.improving&&!recovery.blocked;
  const points=Math.max(0,...links.map(s=>({"partly covered":8,covered:16,closed:20}[s.condition]||0)),
    packed?Math.min(18,Math.round(depth*2)+(refreeze?4:0)+Math.min(count,3)*2+(cold?3:0))*
      (repeat&&!refreeze?0.5:thaw&&!cold&&!refreeze?0.5:1):0);
  return {value:base+(1-base/100)*points,reason:[links.length+" fresh rural segments",
    Number.isFinite(depth)?depth+"″ measured depth":"depth unknown",
    refreeze?"refreeze possible":thaw?"thaw possible":"limited thaw",count+" prior disruptions",postSnow?recovery.status:null,surface?.littleWarming?"low solar input and frozen ground model":null].filter(Boolean).join(" · ")};
}
