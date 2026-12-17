// Offline inventory only. Observed weather is reserved for evidence review.
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { latest } from "./archive.mjs";
import { district } from "../districts.mjs";

export function audit(calendar, outcomes, daily, today, start=2020) {
  const schedule=new Map(calendar.map(c=>[c.day,c]));
  const facts=new Map(outcomes.map(o=>[o.day,o]));
  const observations=Map.groupBy(daily,r=>r.day);
  const rows=[], seasons=[];
  for(let year=start;year<=Number(today.slice(0,4));year++){
    const s={year,missingWeekdays:0,eventOnly:0,scheduled:0,weather:0,open:0,closedOrAMI:0,other:0,excluded:0,unknown:0,priority:0};
    for(let t=Date.UTC(year,10,1);t<Date.UTC(year+1,3,1);t+=86400000){
      const day=new Date(t).toISOString().slice(0,10);
      if(day>=today)break;
      const c=schedule.get(day), o=facts.get(day);
      const weekday=![0,6].includes(new Date(t).getUTCDay());
      const eventOnly=c?.version==="official-outcome-confirmed";
      const reports=observations.get(day)||[];
      const signals=new Set();
      for(const r of reports){
        if(r.SNOW>=0.2)signals.add("snow");
        if(r.SNWD>=1)signals.add("snowpack");
        if(Number.isFinite(r.TMIN)&&r.TMIN<=10)signals.add("cold");
        if(Number.isFinite(r.TMIN)&&r.TMIN<=32&&r.PRCP>0)signals.add("wet and freezing range");
      }
      const status=o?.status||"Unknown";
      const row={day,scheduled:c?.scheduled??null,version:c?.version??null,partial:c?.partial??null,eventOnly,status,
        outcomeId:o?.id??null,calendarId:c?.id??null,signals:[...signals],reports};
      rows.push(row);
      if(weekday&&row.scheduled===null)s.missingWeekdays++;
      if(eventOnly)s.eventOnly++;
      if(!row.scheduled||eventOnly)continue;
      s.scheduled++;
      if(reports.length)s.weather++;
      if(status==="Open")s.open++;
      else if(["AMI","Closed"].includes(status)&&o.weather===true)s.closedOrAMI++;
      else if(status==="Non-weather"||(["Closed","AMI"].includes(status)&&o.weather===false))s.excluded++;
      else if(["Delayed","Early release"].includes(status))s.other++;
      else {
        s.unknown++;
        if(signals.size)s.priority++;
      }
    }
    if(year+"-11-01"<today)seasons.push(s);
  }
  return {district:district.name,throughExclusive:today,seasons,rows};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:district.zone}).format(Date.now());
  const open=name=>new DatabaseSync(new URL("../data/"+name+".sqlite",import.meta.url),{readOnly:true});
  const db=open("replay"), climate=open("climate");
  try{
    const report=audit(latest(db,"calendar"),latest(db,"outcome"),
      climate.prepare("SELECT body FROM daily WHERE day>=? AND day<? ORDER BY day,station").all("2020-11-01",today).map(r=>JSON.parse(r.body)),today);
    writeFileSync(new URL("../data/winter-review.json",import.meta.url),JSON.stringify(report,null,2));
    console.table(report.seasons);
  }finally{db.close();climate.close()}
}
