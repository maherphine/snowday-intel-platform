import { pathToFileURL } from "node:url";
import { ingest,latest,openArchive } from "./archive.mjs";
import { district } from "../districts.mjs";

// Original K-12 schedule only. A shortened day can be grade-specific.
const schedules=[
  [2020,"https://cdnsm5-ss2.sharpschool.com/UserFiles/Servers/Server_995699/File/2020-21/Communications/2020-21%20Academic%20Year%20Calendar_rev091720.pdf#page=1",
    "1102 1103 1125-1127 1223-0101 0118 0122 0212 0215 0322-0326",
    "1111 1118 1202 1209 1216 0106 0120 0121 0127 0203 0217 0224 0303 0310 0312 0317 0331"],
  [2021,"https://cdnsm5-ss2.sharpschool.com/UserFiles/Servers/Server_995699/File/2021-22/Calendar/21-0716-Academic%20Calendar%202021-22.pdf#page=1",
    "1101 1102 1124-1126 1222-1231 0114 0117 0218 0221 0321-0325",
    "1110 1117 1201 1208 1215 0105 0112 0113 0126 0202 0209 0223 0302 0309 0311 0316 0330"],
  [2022,"https://resources.finalsite.net/images/v1668805292/fhsdschoolsorg/d44untnqq715zoj19hue/2022-23-AcademicCalendar.pdf#page=1",
    "1108 1123-1125 1222-0102 0113 0116 0217 0220 0320-0324",
    "1109 1116 1130 1207 1214 0104 0111 0112 0125 0201 0208 0222 0301 0308 0310 0315 0329"],
  [2023,"https://resources.finalsite.net/images/v1706883719/fhsdschoolsorg/jhsketkgnkohb5lyvj2f/Food-Service-Management-Company-FSMC-Request-for-Proposal-and-Contract.pdf#page=53",
    "1107 1122-1124 1222-0102 0115 0116 0216 0219 0325-0331",
    "1101 1108 1115 1129 1206 1213 0103 0111 0112 0124 0131 0207 0221 0228 0306 0308 0313 0320"]
];

export function winterCalendars(){
  if(district.name!=="Francis Howell")throw Error("FHSD only");
  return schedules.flatMap(([year,source,off,short])=>{
    const dates=[];
    const date=md=>Date.UTC(year+Number(+md<1101),+md.slice(0,2)-1,+md.slice(2));
    const breaks=off.split(" ").map(range=>{
      const [a,b=a]=range.split("-");
      return [date(a),date(b)];
    });
    const shortened=short.split(" ").map(date);
    for(let t=date("1101");t<=date("0331");t+=86400000){
      const day=new Date(t).toISOString().slice(0,10);
      const scheduled=![0,6].includes(new Date(t).getUTCDay())&&!breaks.some(([a,b])=>a<=t&&t<=b);
      dates.push({kind:"calendar",day,scheduled,source,version:"FHSD-winter-"+year,policy:year+"-"+String(year+1).slice(2),partial:shortened.includes(t)});
    }
    return dates;
  });
}

export function extend(db){
  const current=new Map(latest(db,"calendar").map(c=>[c.day,c]));
  const rows=winterCalendars().filter(c=>{
    const old=current.get(c.day);
    if(!old)return true;
    if(old.version!=="official-outcome-confirmed")return false;
    if(!c.scheduled)throw Error("Calendar conflict "+c.day);
    return true;
  });
  const outcomes=new Set(latest(db,"outcome").map(o=>o.day));
  if(!outcomes.has("2022-02-02"))rows.push({kind:"outcome",day:"2022-02-02",status:"Closed",
    weather:true,source:"https://myemail.constantcontact.com/FHSD-District-Digest---March-10--2022.html?aid=as8o2o9JQNU&soid=1134825494886",
    confirmedAt:new Date().toISOString(),announcedAt:null,reviewer:"FHSD District Digest March 10, 2022",
    scope:"District snow day replacing a scheduled collaboration Wednesday"});
  for(const day of ["2024-02-20","2024-02-21"]){
    if(!outcomes.has(day))rows.push({kind:"outcome",day,status:"Non-weather",weather:false,
      source:"https://www.govtech.com/education/k-12/cyber-attack-takes-francis-howell-schools-mo-offline",
      confirmedAt:new Date().toISOString(),announcedAt:null,reviewer:"Public report",
      scope:"District remote instruction due to network outage"});
  }
  return rows.length?ingest(db,rows,"FHSD published winter schedules 2020–24"):{accepted:0};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const db=openArchive();
  try{console.log(extend(db))}finally{db.close()}
}
