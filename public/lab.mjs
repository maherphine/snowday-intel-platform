const byId = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const number = (n, unit = "", digits = 1) =>
  Number.isFinite(n) ? Number(n.toFixed(digits)) + unit : "—";
const pct = (n) => number(n, "%");
const share = (n) => (Number.isFinite(n) ? pct(n * 100) : "—");
const snow = (n) => number(n, "″", 2);
const signed = (n) =>
  Number.isFinite(n) ? (n > 0 ? "+" : "") + number(n, "″", 2) : "—";
const time = (t) =>
  new Date(t).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
  });
function grid(columns, rows) {
  return (
    '<div class="research-scroll"><table><thead><tr>' +
    columns.map((c) => "<th>" + esc(c) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (row) =>
          "<tr>" + row.map((x) => "<td>" + esc(x) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
function stats(items) {
  return (
    '<div class="lab-numbers">' +
    items
      .map(
        ([k, v]) =>
          "<div><small>" +
          esc(k) +
          "</small><strong>" +
          esc(v) +
          "</strong></div>",
      )
      .join("") +
    "</div>"
  );
}
export function recoveryView(r){
  if(!r)return "";
  const stamp=t=>t?new Date(t).toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"—";
  return "<h2>After the snow · "+esc(r.status)+"</h2><p>"+
    (r.end?esc(number(r.elapsed," h")+" since all reporting stations first indicated dry weather · "+stamp(r.end)+" CT"):"A reliable end time is unavailable.")+
    (r.limited?" · Limited thaw or recent refreeze at a reporting station":"")+"</p>"+
    (r.roads.length?grid(["Connector","Last report CT","Last condition","Trend","First clear or mostly clear after snow"],r.roads.map(x=>[
      x.name,stamp(x.observedAt),x.condition+(x.live?"":" · expired"),x.trend,number(x.firstClearHours," h")])):"<p>No rural connector reports after snowfall.</p>")+
    "<details><summary>Station observations and gaps</summary>"+
    grid(["Station","Last snow CT","First dry CT","Above freezing","At or below freezing","Air now"],r.stations.map(s=>[
      s.station,stamp(s.lastSnow),stamp(s.firstDry)+(s.gap?" · gap":""),number(s.thaw," h"),number(s.frozen," h"),number(s.temperature,"°F")]))+
    "<p>Air temperatures are station readings. Intervals over 90 minutes and temperature crossings are omitted. The first reported improvement can lag actual road changes. Neighborhood roads may differ.</p></details>";
}
export function surfaceView(s,history=[]){
  const date=t=>new Date(t).toLocaleDateString("en-US",{timeZone:"America/Chicago"});
  return "<h2>Rural warming · modeled ground surface</h2>"+
    (s&&s.expires>Date.now()?grid(["Location","Modeled ground","Recent solar energy","Next 6 hours","Ground outlook"],
      s.sites.map(x=>[x.name,number(x.ground,"°F"),x.hours?x.solar+" Wh/m² over "+x.hours+" h":"—",number(x.nextSolar," Wh/m²"),
        x.refreeze?"Refreeze possible":x.cold?"Stays freezing":x.cold===false?"Above freezing at times":"Incomplete"])):"<p>Current surface model unavailable.</p>")+
    '<p><a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> estimates sunlight and soil surface temperature. Pavement temperature and treatment on D and DD remain unknown. <a href="https://www.sccmo.org/SnowRouteMap" target="_blank" rel="noopener">County snow service map</a></p>'+
    (history.length?"<details><summary>Archived pavement sensors · historical only</summary>"+
    grid(["Location","Last sample","Reports","Chemical signal","Chemical at ≤32°F","Ice or frost signal"],
      history.map(x=>[x.name,date(x.latest),x.samples,x.chemical,x.coldChemical,x.icy]))+
    grid(["Sensor transitions","Chemical signal ended","Then dry, moist or wet","Then ice or frost"],
      history.map(x=>[x.name,x.changes?.paired,x.changes?.noChemical,x.changes?.warning]))+
    '<p>Transitions compare the same sensor within 30 minutes of a chemical signal. They cannot establish treatment effectiveness.</p>'+
    '<p>Selected winter periods from <a href="https://mesonet.agron.iastate.edu/request/rwis/fe.phtml?network=MO_RWIS">Iowa Environmental Mesonet</a>. Counts use distinct station timestamps. Sensors may disagree. Chemical detections cannot establish how often crews applied treatment.</p></details>':"");
}
function travel({ impacts: i, recovery, surface, pavement }) {
  if (!i) return "Travel analysis unavailable.";
  const slots = i.checkpoints
    .map(
      (c) =>
        '<div class="slot ' +
        (c.archived ? "past " : "") +
        esc(c.risk) +
        '"><b>' +
        esc(c.label) +
        "</b><span>" +
        esc(c.risk) +
        "</span><strong>" +
        snow(c.snow) +
        "</strong><div>" +
        number(c.low, "°F") +
        "</div><div>" +
        esc(c.ice ? "Ice signal" : c.refreeze ? "Refreeze" : c.peak) +
        "</div><em>" +
        (c.archived ? "Archived" : "Forecast") +
        "</em></div>",
    )
    .join("");
  return (
    recoveryView(recovery) + surfaceView(surface,pavement) +
    '<h2>Route exposure · evening through dismissal</h2><div class="slots">' +
    slots +
    "</div><p>Each time shows the highest snowfall and lowest air temperature across reporting points. The first two windows cover the previous four hours. Later totals start at midnight. " +
    esc(i.caveat) +
    "</p>" +
    grid(
      [
        "Point",
        "Elevation",
        "9 AM snow",
        "Risk",
        "Road report",
        "Surface evidence",
      ],
      i.zones.map((z) => [
        z.name,
        number(z.elevationFt, " ft"),
        snow(z.snow),
        z.risk,
        z.road,
        z.pavement,
      ]),
    )
  );
}
function range({ impacts: i }) {
  if (!i) return "Model history unavailable.";
  const s = i.simulation,
    t = i.trends;
  return (
    "<h2>Storm sensitivity</h2>" +
    (s.runs
      ? stats([
          ["Simulations", s.runs.toLocaleString()],
          ["10th percentile", pct(s.p10)],
          ["Median score", pct(s.p50)],
          ["90th percentile", pct(s.p90)],
        ]) +
        "<p>Weather inputs from " +
        esc(s.models.join(", ")) +
        ". Each trial blends forecasts and reruns the rule-based score. These percentiles show sensitivity to model choice. They do not estimate historical accuracy or replace the published forecast.</p>"
      : "<p>" + esc(s.reason) + "</p>") +
    "<h2>Forecast revisions</h2><p>" +
    esc(t.summary) +
    ". Changes in four-point morning snowfall means, in inches.</p>" +
    grid(
      ["Model", "Latest", "Previous Δ", "6h Δ", "12h Δ", "24h Δ"],
      t.models.map((m) => [
        m.name,
        snow(m.snow) + (m.stale ? " (stale)" : ""),
        signed(m.delta),
        signed(m.delta6h),
        signed(m.delta12h),
        signed(m.delta24h),
      ]),
    ) +
    "<details><summary>Published probability history</summary>" +
    grid(
      ["Time CT", "Score", "Mean snow", "Low", "Version"],
      t.revisions.map((r) => [
        time(r.time),
        pct(r.probability),
        snow(r.snow),
        number(r.low, "°F"),
        r.version,
      ]),
    ) +
    "</details>"
  );
}
export function seasonTable(s) {
  if (!s?.days?.length) return "";
  return "<h2>" + esc(s.label) + " · District decisions</h2>" +
    stats([["Recorded days",s.days.length],["Storm groups",s.events],
      ["Open days",s.days.filter(d => d.status === "Open").length],
      ["Snow dates to check",s.unresolved.length]]) +
    "<p>Forecast at noon the day before school, before the first known notice. The morning rule misses snow that fell earlier. Station depth was measured separately and never enters the score.</p>" +
    grid(["School date","Outcome","Forecast source","6 PM–midnight","Midnight–9 AM","Low","Morning rule","Provisional","Station depth (later)"],
      s.days.map(d => [d.day,d.status,d.mode === "ndfd-proxy" ? "NOAA replay" : d.mode ? "Recorded" : "—",
        snow(d.evening),snow(d.morning),number(d.low,"°F"),pct(d.replay),pct(d.provisional),snow(d.depth)])) +
    "<p>The provisional rules were designed using these cases. This replay cannot establish accuracy. The first public notice may have preceded the recorded time. Depth is the highest nearby daily report.</p>" +
    (s.unresolved.length ? "<details><summary>Dates needing attendance evidence</summary><p>" +
      s.unresolved.map(esc).join(" · ") + "</p></details>" : "");
}
function patterns({ matches, archive: a, counts: c, lastSeason, seasons, notices }) {
  return (
    seasonTable(lastSeason) +
    "<details><summary>District notice timeline · "+(notices||[]).length+" dated reports</summary>"+
    grid(["School date","Channel","Status","Sent CT","First seen CT","Delay"],(notices||[]).map(r=>[r.day,r.provider,r.status,
      r.sent?time(r.sent):"—",time(r.received),r.delay>1440?"Archive":number(r.delay," min",0)]))+
    "<p>First seen records intake time. Historical imports cannot establish live delivery speed or first announcement.</p></details>"+
    "<details><summary>Ten winters · NOAA snow and school records</summary>" +
    grid(["Winter","Snow dates","Storm groups","Known outcomes","Open","To review","Calendar missing"],
      (seasons||[]).map(s=>[s.year+"–"+String(s.year+1).slice(2),s.days,s.events,s.known,s.open,s.pending,s.unscheduled]))+
    "<p>November through March. Includes weekends and breaks. Nearby stations reported at least 0.2″ of snowfall or 1″ of depth. Gaps over three days start a new group. A station date does not prove a school decision.</p></details>"+
    "<h2>Closest historical forecasts</h2>" +
    (matches.length
      ? grid(
          [
            "School date",
            "Similarity / 100",
            "Cutoff CT",
            "Evening", "By 9 AM", "By 4 PM",
            "Low",
            "Outcome",
            "Evaluation",
          ],
          matches.map((r) => [
            r.day,
            r.score,
            r.horizon,
            snow(r.eveningSnow), snow(r.snow), snow(r.schoolDaySnow),
            number(r.low, "°F"),
            r.status,
            r.reason || "Eligible",
          ]),
        )
      : "<p>Waiting for a current forecast and comparable archived windows.</p>") +
    "<p>Similarity measures snow, rural exposure, cold, ice and lead time. Scores are descriptive. One example per storm, before the earliest known notice. The two morning and afternoon totals both start at midnight. Recent dates within three days are excluded. The archive overrepresents disruptions.</p>" +
    "<h2>Regional evidence</h2>" +
    stats([
      ["Verified district-days", c.verified],
      ["Open days", c.open],
      ["Districts", c.districts],
      ["Known decision times", c.timed],
    ]) +
    "<p>" +
    number(a.summary.total, "", 0) +
    " regional records · " +
    number(a.summary.reportedOnly, "", 0) +
    " reports awaiting confirmation. Goal · 1,000 verified district-days. Multiple districts can share one storm. Timing and forecast checks further restrict training.</p>" +
    "<details><summary>Recent evidence · up to 50 records</summary>" +
    a.sample
      .map(
        (r) =>
          '<div class="hour"><span>' +
          esc(r.day) +
          " · " +
          esc(r.district) +
          "</span><b>" +
          esc(r.status) +
          "</b>" +
          (/^https:\/\//.test(r.source)
            ? '<a target="_blank" rel="noopener" href="' +
              esc(r.source) +
              '">Source ↗</a>'
            : "") +
          "</div>",
      )
      .join("") +
    "</details>" +
    "<h2>NOAA station archive</h2>" +
    grid(
      ["Station", "Dates", "Station days", "Snow readings", "Days ≥1″"],
      a.stations.map((r) => [
        r.name,
        r.first + " – " + r.last,
        r.reports,
        r.snowDays,
        r.inchDays,
      ]),
    ) +
    "<p>Daily observations are retrospective context. Snow may have fallen before the observation date. No school status is inferred.</p>" +
    "<details><summary>School days to verify · " + a.candidates.length + " dates</summary>" +
    "<p>At least one station reported 0.2″ of new snow or 1″ on the ground. Daily extremes can come from different stations. Use district evidence to confirm attendance. The forecast column uses only information available by 9 PM the night before.</p>" +
    grid(
      ["School date", "9 PM forecast by 9 AM", "Max snowfall", "Max depth", "Low"],
      a.candidates.map((r) => [
        r.day,
        snow(r.forecastSnow),
        snow(r.snow),
        snow(r.depth),
        number(r.low, "°F"),
      ]),
    ) +
    "</details>"
  );
}
function behavior({ leadership: d }) {
  if (!d) return "Decision analysis unavailable.";
  return (
    "<h2>District and superintendent model</h2>" +
    stats([
      ["Eligible days", d.days],
      ["Disruptions", d.events],
      ["Research estimate", pct(d.probability)],
      ["Tenure effect", number(d.leadership.effect, " pts")],
    ]) +
    "<p>" +
    esc(
      d.reason ||
        "Research only. Differences may reflect policy and transportation changes.",
    ) +
    " · " +
    esc(d.leadership.superintendent || "Unknown tenure") +
    " · " +
    esc(d.leadership.reason || "Adjustment estimated from prior seasons") +
    "</p>" +
    "<h2>Remaining announcement windows</h2>" +
    grid(
      ["Central time", "Days at risk", "Events", "Window probability"],
      d.timing.windows.map((w) => [
        w.label,
        w.expired ? "Elapsed" : w.atRisk,
        w.expired ? "—" : w.events,
        w.expired ? "—" : pct(w.probability),
      ]),
    ) +
    "<p>" +
    esc(
      d.timing.reason ||
        "Conditional on the decision still being pending. Other announcements reduce the remaining probability.",
    ) +
    "</p>" +
    "<details><summary>District comparisons · documented sample</summary>" +
    grid(
      [
        "District",
        "Known outcomes",
        "Disruptions",
        "Timed",
        "Weather matches",
        "Trial",
      ],
      d.comparisons.map((r) => [
        r.district,
        r.days,
        r.events,
        r.timedDays,
        r.matchedDays,
        pct(r.probability),
      ]),
    ) +
    "</details>"
  );
}
function competitionView(c,e,h) {
  const summary = e?.scores?.find(x=>x.lead===h);
  const current = c && c.validUntil>Date.now();
  const rows = summary?.models.map(m=>{
    const model=current?c.results[m.name]:null;
    return [m.name,pct(model?.probability),model?.reason || "Waiting for current evidence",
      m.n,number(m.brier,"",4),number(m.baseline,"",4),m.n ? m.missed+" / "+m.falseAlarms : "—"];
  });
  if(!rows)return "";
  return "<h2>Model comparison · research only</h2>" +
    (current?"<p>Forecast travel exposure · "+esc(c.exposure)+" · "+esc(c.flags.join(" · ") || "No additional flags")+"</p>":"") +
    grid(["Model","Now","Evidence","Days","Brier","Same-day baseline","Miss / false alarm"],rows)+
    "<p>Score window · "+esc(h)+" hours before 7 AM CT. Each row compares the same days. A dash means the model withheld its estimate. Only the morning rule is published.</p>"+
    (e.reports || []).map(r=>"<details><summary>"+esc(r.day)+" · "+esc(r.status)+" · "+r.slots.length+" verified windows</summary>"+
      grid(["Lead","Morning","Recovery","Ensemble","Warnings"],r.slots.map(s=>[s.lead+"h",pct(s.predictions.Morning),pct(s.predictions.Recovery),pct(s.predictions.Ensemble),s.flags.join(" · ")]))+"</details>").join("");
}
export function winterComparison(t,c){
  if(!t)return "";
  const live=c?.day===t.day&&c.validUntil>Date.now()?c.results:null;
  const labels={forecast:"Weather",recovery:"Prior closure",rural:"Rural + streak"};
  return "<h2>Winter trials · "+esc(t.day)+"</h2>"+
    stats([["Published",pct(live?.Morning?.probability)],["Weather fit",pct(live?.["Winter fit"]?.probability)],
      ["Rural + streak",pct(live?.["Rural fit"]?.probability)],["Road stress test",pct(live?.["Access stress"]?.probability)]])+
    "<p>"+esc(t.trained)+" prior-noon forecasts · assumed open days at half weight. Current inputs can differ from noon. Only Published drives the dashboard.</p>"+
    "<p>"+esc(live?.["Access stress"]?.reason||"Waiting for current evidence")+"</p>"+
    "<details><summary>How often the trials missed a closure</summary>"+
    grid(["Trial","Winter start","Days","Missed at 50%","False alarms","Trial error","Original error"],t.folds.map(f=>
      [labels[f.name],f.year,f.n,f.missed+" of "+f.closures,f.falseAlarms,number(f.brier,"",4),number(f.baseline,"",4)]))+
    "<p>Each test uses earlier winters for training. Lower Brier error is better. Assumed open dates can hide missed closures.</p></details>"+
    "<details><summary>Superintendent comparison · district-wide model retained</summary>"+
    grid(["Superintendent","Winters","Storm clusters","Closures / AMI","Documented in person","Assumed open"],t.terms.map(x=>
      [x.name,x.seasons,x.events,x.closures,x.documentedInPerson,x.assumed]))+
    "<p>Too few documented events to separate leadership from differences in weather.</p></details>";
}
function accuracy({ scores, models, reports, competition, evaluation, trial }, h) {
  if (!scores) return "No performance ledger.";
  const checkpoints = scores.checkpoints;
  const focus = checkpoints.find((r) => r.hours === h) || checkpoints[0];
  const group = (label, list) =>
    list.length
      ? "<h2>" +
        label +
        "</h2>" +
        grid(
          ["Group", "Days", "Brier", "Missed", "False alarms"],
          list.map((r) => [
            r.label,
            r.n,
            number(r.brier, "", 4),
            r.missed,
            r.falseAlarms,
          ]),
        )
      : "";
  return (
    winterComparison(trial,competition) +
    competitionView(competition,evaluation,h) +
    "<h2>Morning rule vs. provisional model</h2>" +
    grid(["Before 7 AM", "Paired days", "Morning Brier", "Provisional Brier", "Misses · old / new", "False alarms · old / new"],
      checkpoints.map(r => {
        const a = r.paired?.baseline, b = r.paired?.provisional;
        return [r.hours + "h", a?.n ?? 0, number(a?.brier,"",4), number(b?.brier,"",4),
          a?.n ? a.missed + " / " + b.missed : "—", a?.n ? a.falseAlarms + " / " + b.falseAlarms : "—"];
      })) +
    "<p>Only live estimates recorded together before a verified announcement count. Lower Brier scores are better. Historical reconstructions stay in Past storms.</p>" +
    "<h2>Published forecasts · hours before 7 AM CT</h2>" +
    grid(
      [
        "Lead",
        "Days",
        "Brier",
        "Rule Brier",
        "Log loss",
        "Miss rate",
        "False positive rate",
        "True positive lead",
      ],
      checkpoints.map((r) => [
        r.hours + "h",
        r.n,
        number(r.brier, "", 4),
        number(r.rule, "", 4),
        number(r.logLoss, "", 4),
        share(r.missRate),
        share(r.falsePositiveRate),
        number(r.lead, "h"),
      ]),
    ) +
    "<p>Lower loss is better. A forecast of 50% or more counts as positive. The comparison rule flags at least two inches or an ice signal. Only timely checks before the first documented decision qualify.</p>" +
    '<label>Inspect horizon <select id="lead">' +
    checkpoints
      .map(
        (r) =>
          '<option value="' +
          r.hours +
          '" ' +
          (focus.hours === r.hours ? "selected" : "") +
          ">" +
          r.hours +
          " hours</option>",
      )
      .join("") +
    "</select></label>" +
    (focus.n
      ? grid(
          ["Bin", "Days", "Average estimate", "Observed"],
          focus.bins.map((r) => [
            r.band,
            r.n,
            share(r.forecast),
            share(r.actual),
          ]),
        )
      : "<p>No qualifying live predictions for this horizon. Missing evidence is never scored as a zero.</p>") +
    group("Storm type", focus.byStorm) +
    group("Superintendent", focus.byLeader) +
    group("Model version", focus.byVersion) +
    "<h2>Model checks · morning low temperature</h2>" +
    (models.length
      ? grid(
          ["Model", "Point-days", "Dates", "Mean absolute error", "Bias"],
          models.map((m) => [
            m.name,
            m.n,
            m.days,
            number(m.mae, "°F"),
            number(m.bias, "°F"),
          ]),
        )
      : "<p>Waiting for a complete morning of station observations paired with previous-evening guidance.</p>") +
    "<p>Nearby stations are proxies. Error is measured against 9 PM guidance and requires all nine reporting hours. Snowfall skill awaits matching observation windows.</p>" +
    reports
      .map((r) => "<p>" + esc(r.day) + " · " + esc(r.summary) + "</p>")
      .join("")
  );
}
export function planning({plan:p,competition:c,impacts}) {
  if(!p)return "<h2>Admin simulator</h2><p>Waiting for reviewed, current NWS forecasts for the next school day.</p>";
  const cell=(x,t)=>x ? time(x.time)+(x.archived?" (archived)":x.mixed?" (mixed)":"")+" · "+x.level+" · "+x.name+" · "+snow(x.amount)+" · "+number(x.temperature,"°F")+(x.ice?" · ice":"")+(x.refreeze?" · refreeze":""):
    ["Elapsed","Remote"].includes(t)?t:"Incomplete";
  const pack=p.pack?.expires>Date.now()?p.pack:null;
  return "<h2>Compare schedules · "+esc(p.day)+"</h2><p>Illustrative trips in Central time. The highest forecast exposure across four points uses the preceding three hours of snow, ice wording and refreeze signals. Archived trips use saved forecasts. Mixed trips use saved hours and the current forecast. Actual route conditions and bus schedules need district confirmation.</p>"+
    (p.partial?"<p>Partial forecast coverage · check latest data.</p>":"")+
    grid(["Schedule","Morning trip","Return trip","Peak exposure"],p.plans.map(r=>[r.label,cell(r.am,r.windows[0]),cell(r.pm,r.windows[1]),r.peak?.level || (r.label==="AMI"?"No regular bus trips":"Incomplete")]))+
    '<details><summary>Try custom bus times</summary><p>Choose illustrative departure hours in Central time.</p>'+
    ["Morning","Return"].map((name,i)=>'<label>'+name+' <select id="trip-'+i+'">'+
      p.trips.filter(t=>i?t.hour>=11:t.hour<=10).map(t=>'<option value="'+t.hour+'" '+(t.hour===(i?15:7)?"selected":"")+'>'+time(t.at)+'</option>').join("")+'</select></label>').join(" ")+
    '<div id="trip-result" aria-live="polite"></div></details>'+
    "<p>"+esc(c?.flags?.join(" · ")||"Review current MoDOT observations and district instructions.")+"</p>"+
    "<h2>Snow on the ground</h2>"+
    (pack?"<p>NWS St. Louis · 7 AM CT on "+esc(pack.day)+" · reports can lag a day. Totals require consecutive reports at the same station.</p>"+
      grid(["Station","Depth","24h snow","48h snow","72h snow"],pack.sites.map(s=>[s.name+(s.trace?" · trace":""),snow(s.depth),...s.totals.map(snow)])):
      "<p>No recent cooperative station report.</p>")+
    "<p>Missing data appears as a dash. Snowfall and depth are different measurements. Neither measures pavement.</p>"+
    "<h2>Next 24 hours</h2>"+
    grid(["Forecast point","First winter wording","Peak snow / h","Freezing hours","Thaw then freeze","Observed minus forecast"],
      p.stations.map(s=>[s.name,s.start?time(s.start)+" · "+s.phase:"None in available hours",snow(s.peak),s.frozen+" / "+s.hours,s.refreeze?"Possible":s.hours===24?"No":"Incomplete",number(s.delta,"°F")]))+
    "<p>Hourly snowfall is prorated from forecast intervals. Temperature differences use a forecast saved before the station observation. A temperature crossing alone cannot confirm ice.</p>"+
    grid(["Snow guidance","By 9 AM","Change in 6h"],(impacts?.trends?.models||[]).map(m=>[m.name,m.stale?"Stale":snow(m.snow),signed(m.delta6h)]));
}
export function trialScorecard(trial){
  if(!trial?.folds?.length)return "";
  const rows=["forecast","rural","recovery"].map(name=>{
    const folds=trial.folds.filter(f=>f.name===name);
    const sum=k=>folds.reduce((total,f)=>total+f[k],0);
    const positives=sum("closures"),negative=sum("n")-positives,hits=positives-sum("missed");
    return [{forecast:"Weather",rural:"Rural + streak",recovery:"Prior closure"}[name],sum("n"),hits+" / "+positives,
      positives?share(hits/positives):"—",sum("falseAlarms")+" / "+negative,negative?share(sum("falseAlarms")/negative):"—"];
  });
  return "<h2>Historical trials · prior noon</h2>"+
    grid(["Model","Days","Detected","Detection","False alarms","False alarm rate"],rows)+
    "<p>Two later winters tested against earlier winters at a 50% threshold. Assumed open days receive half weight in training and count as in-person during testing. Several days may belong to one storm.</p>";
}
export function watchView({watch:w,competition:c,trial}){
  if(!w)return "<p>Storm analysis pending.</p>";
  const s=w.scorecard,r=w.region,t=w.timing;
  const fresh=!!w.x&&c?.validUntil>Date.now();
  const delta=(n,unit)=>Number.isFinite(n)?(n>0?"+":"")+number(n,unit,2):"—";
  const stamp=v=>new Date(v).toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
  return "<h2>Storm watch · "+esc(w.day)+"</h2>"+
    stats([["Phase",w.phase],["Published",fresh?pct(w.x.base):"—"],["Peak measured depth",snow(w.depth.max)],["Change",!fresh?"Waiting":w.rapid?"Rapid":"No trigger"]])+
    "<p>Central time · "+esc(w.timeline.map(x=>x.phase+" "+stamp(x.stamp)).reverse().join(" → "))+"</p>"+
    "<h2>Saved forecasts · Central time</h2>"+
    grid(["Checkpoint","Saved at","Published","Weather fit","Rural fit","Persistent snow"],w.checkpoints.map(v=>[v.label,v.at?stamp(v.at):v.status,pct(v.base),pct(v.weather),pct(v.rural),pct(v.depth)]))+
    "<p>Each checkpoint uses the last valid comparison saved at or before that time. Missing or future estimates stay blank.</p>"+
    w.prior.map(p=>"<details><summary>"+esc(p.day+" · "+p.status)+"</summary>"+
      grid(["Checkpoint","Saved at","Published","Weather fit","Rural fit","Persistent snow"],p.slots.map(v=>[v.label,v.at?stamp(v.at):v.status,pct(v.base),pct(v.weather),pct(v.rural),pct(v.depth)]))+"</details>").join("")+
    "<h2>Forecast changes for the same school day</h2>"+
    grid(["Compared with","Saved at CT","Estimate","Evening + morning","Rural morning","Low","Ice"],w.deltas.map(x=>[x.hours+"h ago",x.at?time(x.at):"—",delta(x.base," pts"),delta(x.snow,"″"),delta(x.rural,"″"),delta(x.low,"°F"),x.ice]))+
    "<p>A dash means there was no comparable fresh forecast. Rapid changes trigger more frequent weather checks.</p>"+
    "<h2>Snow still on the ground</h2>"+
    (w.depth.list.length?grid(["Station","Report","Depth","Daily change","Age"],w.depth.list.map(d=>[d.site,d.day,snow(d.depth),delta(d.change,"″"),number(d.age," h")+(d.fresh?"":" · expired")])):"<p>Waiting for measured depth.</p>")+
    "<p>Persistent snow trial · "+esc(fresh?pct(c.results["Persistent snow"]?.probability):"—")+" · requires consecutive daily readings at the same station and freezing conditions.</p>"+
    "<p>Depth is measured separately from new snowfall. Expired readings cannot raise the trial estimate.</p>"+
    "<h2>FHSD announcement window · through "+esc(time(t.until))+" CT</h2>"+
    stats([["Closure or AMI notice",fresh?pct(t.estimate):"—"],["All recorded timings",t.hits+" of "+t.remaining],[t.leader||"Current term",t.ownHits+" of "+t.own],["Nearby dated calls",r.fresh?r.dated.length:"—"]])+
    "<p>Exploratory only. The published estimate is multiplied by the fraction of later recorded closures announced in the next three hours. At least five remaining examples are needed. Recorded times may lag the first notice. Leadership is shown for context.</p>"+
    "<details><summary>Regional districts · "+(r.fresh?"KSDK checked "+esc(time(r.checked))+" CT":"live feed unavailable")+"</summary>"+
    grid(["District","For this date","Archived days","Verified days"],r.districts.map(d=>[d.district,d.status,d.days,d.verified]))+
    "<p>An empty listing cannot confirm normal operations.</p></details>"+
    "<h2>Closest historical forecasts</h2>"+
    (w.matches.length?grid(["Date","Match","Cutoff CT","Morning snow","Low","Outcome"],w.matches.map(m=>[m.day,pct(m.score),m.horizon,snow(m.snow),number(m.low,"°F"),m.status])):"<p>No comparable forecast at this lead time.</p>")+
    "<p>Similarity compares weather at a similar lead time. A high match score can occur on quiet days. See Past storms for documented outcomes.</p>"+
    trialScorecard(trial)+"<h2>Live prediction scorecard</h2>"+
    stats([["24h weather checks",s.coverage+" / "+s.total],["Notice within 5 min",s.detected?s.fast+" / "+s.detected:"—"]])+
    grid(["Before 7 AM","Scored days","Detection","Missed","False alarm rate","Mean warning"],s.slots.map(x=>[x.hours+" h",x.n,share(x.detection),x.misses+" / "+x.positive,share(x.falseRate),number(x.lead," h")]))+
    "<p>Goals · 85% detection, under 10% false alarms, 12 hours of warning, 99% weather coverage and notice detection within five minutes.</p>"+
    "<p>Detection uses a 50% threshold. Warning time is measured before the verified announcement. Weather coverage counts 15-minute intervals with a successful check. Notice delay uses first detection of dated alerts within one day of publication. Missing evidence cannot establish accuracy.</p>";
}

const panels = { watch:watchView, planning, travel, range, patterns, behavior, accuracy };
export function mountResearch(stream, onReport = () => {}) {
  explorer();
  let report,
    active = "travel",
    lead = 12,
    seq = 0,
    timer;
  const buttons = [...document.querySelectorAll("[data-panel]")];
  const choices=[7,15];
  function draw() {
    buttons.forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.panel === active)),
    );
    if (!report) return;
    const box = byId("lab-view");
    const open = [...box.querySelectorAll("details[open]")].map(
      (d) => d.querySelector("summary").textContent,
    );
    box.innerHTML = panels[active](report, lead);
    for (const el of box.querySelectorAll("details"))
      el.open = open.includes(el.querySelector("summary").textContent);
    if(byId("trip-result")){
      const drawTrip=()=>{
        const rows=choices.map(hour=>report.plan.trips.find(t=>t.hour===hour));
        byId("trip-result").innerHTML=grid(["Trip CT","Forecast exposure","Peak point","Snow in 3h","Temperature","Source"],
          rows.map(({at,trip:t})=>[time(at),t?.level||"Incomplete",t?.name,snow(t?.amount),number(t?.temperature,"°F"),
            !t?"Unavailable":t.archived?"Archived":t.mixed?"Mixed":"Current"]));
      };
      choices.forEach((hour,i)=>{
        const select=byId("trip-"+i);
        select.value=String(hour);
        select.onchange=()=>{choices[i]=Number(select.value);drawTrip();};
      });
      drawTrip();
    }
    if (byId("lead"))
      byId("lead").onchange = (e) => {
        lead = Number(e.target.value);
        draw();
      };
  }
  async function load() {
    const id = ++seq;
    clearTimeout(timer);
    try {
      const res = await fetch("/api/research", {
        signal: AbortSignal.timeout(6500),
      });
      const data = await res.json();
      if (id !== seq) return;
      if (data.pending) {
        byId("lab-health").textContent = "Updating…";
        timer = setTimeout(load, 2500);
        return;
      }
      if (!res.ok || data.error) throw Error();
      report = data;
      onReport(data);
      byId("lab-health").textContent =
        data.target +
        " · " +
        time(data.checked) +
        " CT" +
        (data.errors.length ? " · Missing " + data.errors.join(", ") : "");
      draw();
    } catch {
      if (id === seq) {
        byId("lab-health").textContent = "Analysis unavailable";
        byId("lab-view").replaceChildren();
        report = null;
        onReport(null);
      }
    }
  }
  buttons.forEach(
    (b) =>
      (b.onclick = () => {
        active = b.dataset.panel;
        draw();
      }),
  );
  stream.addEventListener("research", load);
  setInterval(load, 60000);
  load();
}
function explorer() {
  let offset = 0,
    seq = 0;
  async function search(start) {
    const id = ++seq;
    const params = new URLSearchParams({
      offset: start,
      q: byId("query").value,
      filter: byId("tier").value,
    });
    const hits = byId("hits");
    try {
      const res = await fetch("/api/evidence?" + params);
      const data = await res.json();
      if (id !== seq) return;
      if (!res.ok) throw Error();
      offset = start;
      byId("prev").disabled = !start;
      byId("next").disabled = start + 25 >= data.total;
      if (!byId("system").options.length)
        byId("system").replaceChildren(
          new Option("Choose", ""),
          ...data.districts.map((n) => new Option(n, n)),
        );
      hits.innerHTML =
        "<p>" +
        data.total +
        " matches · page " +
        (1 + start / 25) +
        "</p>" +
        data.rows
          .map(
            (r) =>
              '<div class="hour"><span>' +
              esc(r.day) +
              " · " +
              esc(r.district) +
              "</span><b>" +
              esc(r.status) +
              " · " +
              (r.correction
                ? "Correction"
                : r.verified
                  ? "Substantiated"
                  : "Report only") +
              "</b>" +
              (/^https:\/\//.test(r.source)
                ? '<a rel="noopener noreferrer" target="_blank" href="' +
                  esc(r.source) +
                  '">Source ↗</a>'
                : "") +
              "</div>",
          )
          .join("");
    } catch {
      if (id === seq) hits.textContent = "Evidence unavailable. Retry search.";
    }
  }
  byId("explorer").ontoggle = (e) => {
    if (e.target.open) search(0);
  };
  byId("lookup").onsubmit = (e) => {
    e.preventDefault();
    search(0);
  };
  byId("prev").onclick = () => search(Math.max(0, offset - 25));
  byId("next").onclick = () => search(offset + 25);
  byId("verify").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target,
      button = form.querySelector("button");
    button.disabled = true;
    try {
      const input = {
        district: byId("system").value,
        day: byId("eventDay").value,
        status: byId("eventStatus").value,
        weather: byId("cause").value === "Yes",
        source: byId("proof").value,
        scheduled: byId("scheduled").checked,
        firstVerified: byId("firstVerified").checked,
        announcedAt: byId("firstTime").value.trim(),
        announcementChannels: [
          ...document.querySelectorAll('input[name="regionalAnnouncementChannel"]:checked'),
        ].map((input) => input.value),
      };
      const res = await fetch("/api/evidence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.error);
      byId("saved").textContent =
        "Saved locally for " + result.district + " · " + result.day;
      form.reset();
      search(0);
    } catch (err) {
      byId("saved").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
}
