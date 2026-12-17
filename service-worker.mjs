import { parentPort, workerData } from "node:worker_threads";
import { district } from "./districts.mjs";
import { DatabaseSync } from "node:sqlite";
import { tracker } from "./radar-motion.mjs";
import { recentMail } from "./district-mail.mjs";
import { collectSurface } from "./surface.mjs";
import { collectSnow } from "./winter.mjs";
import { point, afd } from "./nws.mjs";
import { observePoints } from "./continuity.mjs";
import { regional } from "./regional.mjs";
import { guidance } from "./guidance.mjs";
import { fetchRoads } from "./roads.mjs";
import { checkSources } from "./social.mjs";
import { reviewPanel } from "./panel.mjs";
import { fetchRadarFrame } from "./operations-map.mjs";
import { research } from "./research.mjs";
let db;
const track=tracker();
const jobs = {
  point: index => point(district.locations[index]),
  observe: points => observePoints(points),
  discussion: afd,
  snowpack: collectSnow, surface: collectSurface,

  guidance, roads: fetchRoads,
  radar: async () => {
    const frame=await fetchRadarFrame(district.decisionSupport.roadMapEnvelope);
    try {frame.motion=track(frame);}catch{frame.motion=null;}
    return frame;
  },
  review: data => reviewPanel(data),
  monitor: async ({force}) => {
    db ??= new DatabaseSync(workerData.file, { timeout: 3000 });
    // Share the exact KSDK response, including empty listings and upstream backoff.
    let shared;
    const checked=Date.now();
    const monitor=await checkSources(db,checked,{force,fetchFn:async (url,options)=>{
      const response=await fetch(url,options);
      if(url===district.listings && response.ok)shared=response.clone();
      return response;
    }});
    const email=recentMail(db,checked);
    if(email.length){
      monitor.sources.push({key:"district-mail",name:"District email",manual:true,official:false,
        url:district.official,state:"review",reports:email,checked:monitor.polled});
      const all=monitor.sources.flatMap(s=>s.reports||[]);
      for(const date of new Set(email.map(x=>x.date))){
        const statuses=[...new Set(all.filter(x=>x.date===date&&x.status!=="Review").map(x=>x.status))];
        if(statuses.length>1&&!monitor.conflicts.some(x=>x.date===date))monitor.conflicts.push({date,statuses});
      }
      monitor.report=[monitor.report,...email.map(r=>"District email · "+r.date+" · "+r.status)].filter(Boolean).join(" / ");
    }
    const source=monitor.sources.find(s=>s.key==="ksdk");
    const area=shared && source?.state!=="unavailable" ? await regional(async()=>shared) : null;
    monitor.area=area ? {...area,checked:source.checked} : source?.state==="unavailable" ?
      {checked:source.checked,error:source.error,districts:[],listings:[]} : null;
    return monitor;
  },
  research: state => {
    db ??= new DatabaseSync(workerData.file,{readOnly:true,timeout:2000});
    return research(db,state);
  }
};
parentPort.on("message",async ({id,key,input})=>{
  try {
    if (!workerData.allowed.includes(key)) throw Error("Unexpected task");
    const value = await jobs[key](input);
    parentPort.postMessage({id,value});
  } catch(e) {
    const message = String(e.message).replace(/https?:\/\/\S+/g,"provider").slice(0,140);
    parentPort.postMessage({id,error:message || "Worker failure"});
  }
});
