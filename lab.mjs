// Only rerun research for inputs it consumes. Older results never replace newer evidence.
export function lab(onReady, run, delay=400) {
  let current, latest, problem, timer, busy=false, generation=0;
  function schedule() {
    clearTimeout(timer);
    timer=setTimeout(execute,delay);
    timer.unref();
  }
  async function execute() {
    if(busy || !current)return;
    busy=true;
    const task=current;
    try {
      const data=await run(task.inputs);
      if(task!==current)return;
      if(data.target!==task.inputs.forecast.targetDate || data.revision!==task.inputs.revision)
        throw Error("Research input mismatch");
      latest={...data,revision:task.revision};
      problem=null;
      onReady(latest);
    } catch(e) {
      if(task===current)problem="Research calculation unavailable";
      console.error("Research",e.message);
    } finally {
      busy=false;
      if(task!==current)schedule();
    }
  }
  function update(state,force=false) {
    const {forecast,roads,regional,points,checkedAt,guidance,outcome,revision}=state;
    const key=JSON.stringify([state.surface?.checked,state.snowpack?.checked,state.monitor?.conflicts,forecast.targetDate,forecast.status,forecast.id,forecast.digest,
      forecast.provisional?.probability,!!forecast.provisional,roads?.checked,roads?.arcgis?.checkedAt,roads?.error,
      roads?.segments?.map(r=>r.stale),regional?.checked,checkedAt,guidance?.checked,
      outcome,points.map(p=>p.observation?.observedAt),Math.floor(Date.now()/300000)]);
    if(!force && key===current?.key) {
      current.revision=revision;
      if(latest)latest={...latest,revision};
      return latest;
    }
    current={key,revision,inputs:{surface:state.surface,snowpack:state.snowpack,forecast,roads,regional,points,checkedAt,guidance,outcome,revision,conflicts:state.monitor?.conflicts,generation:++generation}};
    latest=null;
    problem=null;
    schedule();
    return null;
  }
  return {update,read(state){
    if(problem)return {error:problem};
    return latest?.revision===state.revision?latest:{pending:true};
  }};
}
