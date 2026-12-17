import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { district } from "../districts.mjs";
export const sites={MO032:"I-64 Boone Bridge",MO018:"I-70 Wentzville",MO325:"Blanchette Bridge"};
const file=new URL("../data/climate.sqlite",import.meta.url);
export function parse(text){
  const [header,...lines]=text.trim().split(/\r?\n/);
  if(header!=="station,obtime,tfs0,tfs1,tfs2,tfs3,tfs0_text,tfs1_text")throw Error("Missing RWIS fields");
  return lines.flatMap(line=>{
    const [id,time,...cells]=line.split(",");
    if(!Object.hasOwn(sites,id)||cells.length!==6||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time))return [];
    const at=Date.parse(time.replace(" ","T")+"Z");
    if(!Number.isFinite(at))return [];
    return cells.slice(0,4).flatMap((v,sensor)=>{
      if(!v.trim()||!(+v>=-50&&+v<=150))return [];
      const condition=sensor<2?cells[4+sensor].trim():"";
      return [{id,at,sensor,temp:Math.round(+v*10)/10,condition}];
    });
  });
}
export function save(db,rows,source){
  db.exec("CREATE TABLE IF NOT EXISTS pavement(station,sensor,at INTEGER,temp REAL,condition,source,PRIMARY KEY(station,sensor,at))");
  const add=db.prepare("INSERT OR IGNORE INTO pavement VALUES(?,?,?,?,?,?)");
  let n=0;
  db.exec("BEGIN IMMEDIATE");
  try{
    for(const r of rows)n+=add.run(r.id,r.sensor,r.at,r.temp,r.condition,source).changes;
    db.exec("COMMIT");return n;
  }catch(e){db.exec("ROLLBACK");throw e}
}
export function summarize(db,now){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='pavement'").get())return [];
  const trends=db.prepare(`WITH series AS (
    SELECT station,sensor,at,temp,lower(condition) AS state,
      lag(at) OVER seq AS previous,lag(lower(condition)) OVER seq AS prior
    FROM pavement WHERE at<=? WINDOW seq AS (PARTITION BY station,sensor ORDER BY at)
  ) SELECT station,COUNT(*) AS paired,
    SUM(CASE WHEN state IN ('dry','moist','wet') THEN 1 ELSE 0 END) AS noChemical,
    SUM(CASE WHEN state IN ('snow/ice warning','ice warning','frost') THEN 1 ELSE 0 END) AS warning
    FROM series WHERE prior IN ('chemical wet','wet and chemically treated') AND
    state NOT IN ('chemical wet','wet and chemically treated','') AND at-previous BETWEEN 1 AND 1800000
    GROUP BY station`).all(now);
  return db.prepare(`SELECT station,MAX(at) latest,COUNT(DISTINCT at) samples,
    COUNT(DISTINCT CASE WHEN lower(condition) IN ('chemical wet','wet and chemically treated') THEN at END) chemical,
    COUNT(DISTINCT CASE WHEN lower(condition) IN ('chemical wet','wet and chemically treated') AND temp<=32 THEN at END) coldChemical,
    COUNT(DISTINCT CASE WHEN lower(condition) IN ('snow/ice warning','ice warning','frost') THEN at END) icy
    FROM pavement WHERE at<=? GROUP BY station`).all(now).map(x=>({...x,name:sites[x.station],changes:trends.find(t=>t.station===x.station)||null}));
}
let cached;
export function archive(now){
  if(district.name!=="Francis Howell")return [];
  if(cached&&now>=cached.at&&now-cached.at<3600000)return cached.rows;
  const db=new DatabaseSync(file,{readOnly:true,timeout:1500});
  try{cached={at:now,rows:summarize(db,now)};return cached.rows}finally{db.close()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const db=new DatabaseSync(file,{timeout:5000});
  try{
    for(const [year,month,start,end] of [[2022,2,1,6],[2022,1,13,20],[2022,2,16,20],[2022,2,22,27],[2021,2,8,20],[2023,1,24,27],[2024,1,18,24]]){
      const url=new URL("https://mesonet.agron.iastate.edu/cgi-bin/request/rwis.py");
      url.search=new URLSearchParams({network:"MO_RWIS",year1:year,year2:year,month1:month,month2:month,day1:start,day2:end,tz:"UTC",delim:"comma",what:"download"});
      for(const id of Object.keys(sites))url.searchParams.append("stations",id);
      for(const col of ["tfs0","tfs1","tfs2","tfs3","tfs0_text","tfs1_text"])url.searchParams.append("vars",col);
      for(let attempt=1;attempt<=2;attempt++){
        try{
          const res=await fetch(url,{signal:AbortSignal.timeout(18000)});
          if(!res.ok)throw Error("HTTP "+res.status);
          const body=await res.text();
          if(body.includes("no results found")){console.log(year,month,start,"No reports");break}
          console.log(year,month,start,save(db,parse(body),url.href));break;
        }catch(e){if(attempt===2)console.log(year,month,start,e.message)}
      }
    }
    console.table(summarize(db,Date.now()));
  }finally{db.close()}
}
