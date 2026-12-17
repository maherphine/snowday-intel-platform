export function reportText(audit,study){
  const lines=["# FHSD winter evidence review","",
    "Dates before "+audit.throughExclusive+" in Central time. Daily observations are retrospective. A day with any station report counts toward weather coverage.","",
    "| Winter starting | Scheduled | Weather | Weather closure or AMI | Open | Delayed or early | Excluded | Unknown | Flagged unknown |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|"];
  for(const s of audit.seasons)lines.push("| "+[s.year,s.scheduled,s.weather,s.closedOrAMI,s.open,s.other,s.excluded,s.unknown,s.priority].join(" | ")+" |");
  lines.push("","## Prior-noon forecast replay","",
    "The [February 19 district calendar](https://resources.finalsite.net/images/v1714658067/fhsdschoolsorg/bz40fwa5sc7tjsu3bjfz/2024-25-Academic-Calendar.pdf#page=2) lists eight snow days. Unlisted days have unknown attendance. Only available replays from November 2024 through that revision appear here. This sample prioritizes hazardous days, so the proportions cannot estimate closure probability.","",
    "The score reconstructs version 2 with NOAA grids. Each row precedes the earliest notice in the archive, which may be later than the first public notice. The recovery flag means the previous calendar day had a recorded weather closure or AMI announcement before the cutoff and the forecast low was at or below freezing. It does not measure road conditions.","",
    "| School day | Snow day register | Score | Low °F | Morning snow (in) | Recovery flag | Closest earlier forecast |",
    "|---|---|---:|---:|---:|---|---|");
  for(const r of study.rows.filter(r=>r.slot==="12:00")){
    lines.push("| "+[r.day,r.group,Math.round(100*r.v2)+"%",r.low,r.snow.toFixed(2),r.priorDisruptionAndFreeze===true?"Yes":r.priorDisruptionAndFreeze===false?"No":"Unknown",r.comparisons[0]?.day??"—"].join(" | ")+" |");
  }
  lines.push("","Comparisons use forecast low, morning and evening snow, rural snow and ice. They exclude dates within three days and can still include weak matches. No outcomes are inferred.","","## Outstanding dates","","Flagged dates come first. A dash means no usable forecast was found before the recorded notice. Noon and 9 PM refer to the previous day.","",
    "| Date | Daily weather signals | Forecast windows CT |","|---|---|---|");
  for(const r of [...study.review].sort((a,b)=>Number(!!b.signals.length)-Number(!!a.signals.length)||b.day.localeCompare(a.day))){
    lines.push("| "+[r.day,r.signals.join(", ")||"None flagged",r.available.join(", ")||"—"].join(" | ")+" |");
  }
  return lines.join("\n")+"\n";
}
