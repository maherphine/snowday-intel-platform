import { district } from "./districts.mjs";
const H=3600000;
const conditions=["clear","mostly clear","partly covered","covered","closed"];
const key=s=>[s.corridorId,s.name,s.location].join("|");
const iso=t=>new Date(t).toISOString();
const cache=new WeakMap();
const round=n=>Math.round(n*10)/10;

// Retain compact observations only. Repeated polling cannot create extra reports.
export function history(db,now){
  const start=now-72*H;
  let c=cache.get(db);
  if(!c||now<c.now)c={wx:new Map(),roads:new Map(),weather:0,road:0};
  for(const [type,column] of [["weather","points"],["road","payload"]]){
    const rows=db.prepare("SELECT id,time,"+column+" AS body FROM "+type+"_snapshots WHERE district=? AND id>? AND time BETWEEN ? AND ? ORDER BY id");
    for(const r of rows.iterate(district.name,c[type],iso(start),iso(now))){
      c[type]=r.id;
      const data=JSON.parse(r.body);
      for(const x of type==="weather"?data:(data.segments||[])){
        const item=type==="weather"?x.observation:x;
        const t=Date.parse(item?.observedAt);
        if(!(t>=start&&t<=Date.parse(r.time)))continue;
        if(type==="weather"&&item.station)c.wx.set(item.station+"|"+t,item);
        if(type==="road"&&item.corridorCategory==="rural connector"){
          const condition=item.reportedCondition||item.condition;
          if(conditions.includes(condition))c.roads.set(key(item)+"|"+t,{...item,condition});
        }
      }
    }
  }
  for(const m of [c.wx,c.roads])for(const [k,v] of m)if(Date.parse(v.observedAt)<start)m.delete(k);
  c.now=now;
  cache.set(db,c);
  return {observations:[...c.wx.values()],segments:[...c.roads.values()]};
}
function station(rows,now){
  const snow=rows.findLastIndex(r=>/snow|sleet|ice pellets|freezing rain|freezing drizzle/i.test(r.description));
  if(snow<0)return null;
  const last=rows[snow];
  const dry=rows.slice(snow+1).find(r=>/^(?:mostly |partly )?(?:clear|cloudy|fair|sunny|overcast)$/i.test(r.description));
  const start=dry?.at;
  const recent=rows.at(-1);
  const fresh=now-recent.at<=1.5*H;
  let thaw=0,frozen=0,refreeze=false;
  if(dry){
    for(let i=snow+1;i<rows.length-1;i++){
      const a=rows[i],b=rows[i+1],hours=(b.at-a.at)/H;
      if(a.at<start||hours>1.5||![a.temperatureF,b.temperatureF].every(Number.isFinite))continue;
      if(Math.min(a.temperatureF,b.temperatureF)>32)thaw+=hours;
      if(Math.max(a.temperatureF,b.temperatureF)<=32)frozen+=hours;
      if(a.temperatureF>32&&b.temperatureF<=32&&now-b.at<=6*H)refreeze=true;
    }
  }
  return {station:last.station,lastSnow:iso(last.at),firstDry:dry?iso(start):null,
    gap:dry?(start-last.at)>2*H:null,elapsed:dry?round((now-start)/H):null,
    thaw:dry?round(thaw):null,frozen:dry?round(frozen):null,refreeze:refreeze&&fresh,
    fresh,latest:iso(recent.at),temperature:fresh?recent.temperatureF:null};
}
export function estimateRecovery({observations,segments},now,feedError=false){
  const sorted=items=>items.map(r=>({...r,at:Date.parse(r.observedAt)})).filter(r=>r.at<=now&&r.at>=now-72*H).sort((a,b)=>a.at-b.at);
  const stations=[...Map.groupBy(sorted(observations),r=>r.station).values()].map(rows=>station(rows,now)).filter(Boolean);
  if(!stations.length)return null;
  const latest=Math.max(...stations.map(s=>Date.parse(s.lastSnow)));
  const active=stations.filter(s=>latest-Date.parse(s.lastSnow)<=6*H);
  const latestDry=Math.max(...active.map(s=>Date.parse(s.firstDry)));
  // An earlier wide interval does not widen the final bound if another station
  // still observed snow after that earlier interval ended.
  const end=active.every(s=>s.firstDry&&(!s.gap||Date.parse(s.firstDry)<=latest))?latestDry:null;
  const roads=[];
  for(const group of Map.groupBy(sorted(segments).filter(r=>r.corridorCategory==="rural connector"&&conditions.includes(r.condition)),key).values()){
    const samples=[...new Map(group.map(r=>[r.at,r])).values()].filter(r=>r.at>=latest);
    const last=samples.at(-1);
    if(!last)continue;
    const live=!feedError&&now-last.at<2*H&&Date.parse(last.expiresAt)>now;
    const after=end?samples.filter(r=>r.at>=end):[];
    const better=after.find(r=>conditions.indexOf(r.condition)<=1);
    const earlier=samples.at(-2);
    const delta=earlier?conditions.indexOf(last.condition)-conditions.indexOf(earlier.condition):null;
    const trend=delta==null?"One report":delta<0?"Improving":delta>0?"Worsening":"Unchanged";
    roads.push({name:last.name,observedAt:iso(last.at),condition:last.condition,live,trend,
      firstClearHours:better?round((better.at-end)/H):null,
      sustained:live&&after.length>=2&&after.slice(-2).every(r=>conditions.indexOf(r.condition)<=1)&&
        last.at-after.at(-2).at>=H/2&&last.at-after.at(-2).at<=3*H});
  }
  const fresh=roads.filter(r=>r.live);
  const limited=active.some(s=>s.fresh&&Number.isFinite(s.temperature)&&s.temperature<=32&&
    (s.refreeze||(s.frozen>=2&&s.thaw<2)));
  const blocked=fresh.some(r=>conditions.indexOf(r.condition)>=2);
  const improving=new Set(fresh.filter(r=>r.sustained).map(r=>r.name)).size>=2&&!blocked;
  const status=!end?"Snow end uncertain":!fresh.length?"Current rural reports missing":blocked?"Coverage remains on rural roads":
    improving?"Repeated clear or mostly clear reports":"Awaiting repeat rural reports";
  return {stations,roads,status,end:end?iso(end):null,elapsed:end?round((now-end)/H):null,
    limited,blocked,improving,checked:iso(now)};
}
export function roadRecovery(db,state,now){
  return estimateRecovery(history(db,now),now,!!state.roads?.error);
}
