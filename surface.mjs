import { district } from "./districts.mjs";
const H=3600000;
const rural=district.locations.filter(x=>x[3]);
export function parseSurface(payload,now){
  if(!Array.isArray(payload)||payload.length!==rural.length)throw Error("Missing rural weather grids");
  const sites=payload.map((p,i)=>{
    const [name,lat,lon]=rural[i], u=p.hourly_units,h=p.hourly;
    if(!(Math.abs(p.latitude-lat)<0.15&&Math.abs(p.longitude-lon)<0.15)||
      u?.time!=="unixtime"||u.shortwave_radiation!=="W/m²"||u.soil_temperature_0cm!=="°F"||
      !Array.isArray(h?.time)||h.time.length>240)throw Error("Invalid surface grid");
    const rows=h.time.map((s,j)=>({at:s*1000,solar:h.shortwave_radiation[j],ground:h.soil_temperature_0cm[j]}))
      .filter(r=>Number.isFinite(r.solar)&&r.solar>=0&&r.solar<=1500&&Number.isFinite(r.ground)&&r.ground>=-80&&r.ground<=180);
    if(!rows.some(r=>r.at<=now&&now-r.at<H))throw Error("No current model hour");
    return {name,rows};
  });
  return {checked:new Date(now).toISOString(),sites};
}
export async function collectSurface(){
  const query=new URLSearchParams({latitude:rural.map(x=>x[1]).join(","),longitude:rural.map(x=>x[2]).join(","),
    hourly:"shortwave_radiation,soil_temperature_0cm",temperature_unit:"fahrenheit",timeformat:"unixtime",past_days:"3",forecast_days:"2"});
  const response=await fetch("https://api.open-meteo.com/v1/forecast?"+query,{signal:AbortSignal.timeout(14000)});
  if(!response.ok)throw Error("Open-Meteo HTTP "+response.status);
  return parseSurface(await response.json(),Date.now());
}
export function summarizeSurface(feed,now,end){
  const checked=Date.parse(feed?.checked);
  if(!(checked<=now&&now-checked<2*H)||!feed?.sites?.length)return null;
  const start=Math.max(Date.parse(end)||0,Math.floor(now/H)*H-6*H);
  const sites=feed.sites.map(({name,rows})=>{
    const past=rows.filter(r=>r.at<=now&&r.at-H>=start);
    const latest=rows.find(r=>r.at<=now&&now-r.at<H);
    const future=rows.filter(r=>r.at>now&&r.at<=now+6*H);
    const complete=latest&&future.length===6&&future.every((r,i)=>r.at===latest.at+(i+1)*H);
    const temps=complete?[latest.ground,...future.map(r=>r.ground)]:[];
    const refreeze=complete?temps.some((t,i)=>t<=32&&temps.slice(0,i).some(v=>v>32)):null;
    return {name,ground:latest?.ground??null,at:latest?.at??null,
      hours:past.length,solar:past.length?Math.round(past.reduce((s,r)=>s+r.solar,0)):null,
      nextSolar:complete?Math.round(future.reduce((s,r)=>s+r.solar,0)):null,
      cold:complete?temps.every(t=>t<=32):null,refreeze};
  });
  return {checked:feed.checked,sites,expires:Math.min(checked+2*H,(Math.floor(now/H)+1)*H),
    refreeze:sites.some(s=>s.refreeze===true),
    littleWarming:sites.some(s=>s.cold===true&&s.nextSolar<300)};
}
