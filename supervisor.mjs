import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
const lanes = {
  weather:["point","observe","discussion"], roads:["roads"], notices:["monitor"],
  regional:["guidance","radar","snowpack","surface"], analyst:["review"], research:["research"]
};
const budgets = {point:60000, discussion:60000, review:51000, roads:55000, monitor:90000};
export function supervisor(ops, create = (lane,allowed) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>
    ["DISTRICT","NWS_USER_AGENT","SystemRoot","SYSTEMROOT","TEMP","TMP"].includes(k) ||
    (lane === "notices" && k.startsWith("SNOW_X_"))));
  return new Worker(new URL("./service-worker.mjs",import.meta.url),{
    env, workerData:{allowed,file:process.env.SNOW_TEST==="1" ? ":memory:" :
      fileURLToPath(new URL("./data/history.sqlite",import.meta.url))}
  });
}) {
  const pool = new Map();
  let seq=0;
  function start(lane) {
    const worker=create(lane,lanes[lane]);
    const pending=new Map();
    const slot={worker,pending,stop};
    pool.set(lane,slot);
    function stop(reason) {
      if(pool.get(lane)!==slot) return;
      pool.delete(lane);
      for(const job of pending.values()) job.finish({error:reason});
      void worker.terminate();
    }
    worker.on("message",m=>pending.get(m.id)?.finish(m));
    worker.on("error",()=>stop("Worker crashed"));
    worker.on("exit",()=>stop("Worker stopped"));
    worker.unref();
    return slot;
  }
  async function call(key,input) {
    const lane=Object.keys(lanes).find(k=>lanes[k].includes(key));
    if(!lane) throw Error("Unknown task");
    const name=key==="point" ? key+"-"+input : key;
    const id=++seq;
    ops.begin(name);
    let slot;
    try { slot=pool.get(lane) || start(lane); }
    catch(e){ops.end(name,"Worker startup failed");throw e;}
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>slot.stop("Worker deadline exceeded"),budgets[key] || 30000);
      function finish({error,value}) {
        clearTimeout(timer);
        slot.pending.delete(id);
        ops.end(name,error || value?.error, value);
        if(error) reject(Error(error));
        else resolve(value);
      }
      slot.pending.set(id,{finish});
      try {slot.worker.postMessage({id,key,input});}
      catch {finish({error:"Invalid task input"});}
    });
  }
  return {call, close(){for(const slot of pool.values()) slot.stop("Shutdown");}};
}
