import { paginate, nextSlide } from "./crawl.mjs";
import { renderRoadMap, roadConditionColor } from "./road-map.mjs";
import { radarPlayer, roadReport, ruralMap, snowAmount, snowComparison } from "./conditions.mjs";
import { currentWeather, landscape, skyMode, weatherSymbol } from "./sky.mjs";
const web = new URLSearchParams(location.search).has("tv");
document.body.classList.toggle("web", web);
let district = { name: "Francis Howell", zone: "America/Chicago" };
const $ = (id) => document.getElementById(id);
const put = (id, val) => ($(id).textContent = val);
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: district.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Date.now());
const savedDecision = () => {
  try {
    return JSON.parse(localStorage.getItem("snowday:last-decision") || "null");
  } catch {
    return null;
  }
};
function showDecision(decision) {
  const box = $("decisionBanner");
  const d = decision && decision.targetDate >= today() ? decision : null;
  if (!d) {
    try { localStorage.removeItem("snowday:last-decision"); } catch {}
    box.hidden = true;
    box.textContent = "";
    return;
  }
  const verified = d.verified === true;
  const status =
    d.outcome === "AMI"
      ? (verified ? "AMI DAY" : "REPORTED AMI DAY") + " · STUDENTS LEARN REMOTELY"
      : d.outcome === "Closed"
        ? (verified ? "SCHOOLS CLOSED" : "REPORTED SCHOOL CLOSURE") + " TO IN-PERSON INSTRUCTION"
        : d.outcome === "Delayed"
          ? "SCHOOL DAY DELAYED"
          : d.outcome === "Early release"
            ? "EARLY RELEASE"
            : d.outcome === "Open" ? "SCHOOLS OPEN" : "STATUS UNDER REVIEW";
  box.hidden = false;
  box.classList.toggle("reported", !verified);
  const label = verified ? "Official FHSD decision" : d.provider === "Operator entry" ? "Operator entry · unverified" : "Reported · verify with FHSD";
  box.textContent = label + "  /  " + schoolDayLabel(d.targetDate) + "  /  " + status;
  try {
    localStorage.setItem("snowday:last-decision", JSON.stringify(d));
  } catch {}
}
const time = (t) =>
  new Date(t).toLocaleString("en-US", {
    timeZone: district.zone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const schoolDayLabel = (day) =>
  day
    ? new Date(day + "T12:00:00Z").toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : "the next school day";
function rows(id, list, empty) {
  const root = $(id);
  root.textContent = list.length ? "" : empty;
  for (const pair of list) {
    const row = document.createElement("div");
    row.className = "row";
    for (const value of pair) {
      const cell = document.createElement("span");
      cell.textContent = value;
      row.appendChild(cell);
    }
    root.appendChild(row);
  }
}
function districtWatch(data) {
  const f = data.forecast;
  const m = data.monitor;
  const feeds = (m?.sources || []).filter(
    (source) => !source.manual && source.state !== "not configured",
  );
  const responding = feeds.filter(
    (source) =>
      source.checked === m?.checked && source.lastSuccess === source.checked,
  ).length;
  const unavailable =
    !m?.checked ||
    m.error ||
    !(Date.now() - Date.parse(m.checked) >= -60000 && Date.now() - Date.parse(m.checked) <= 600000) ||
    responding === 0;
  const targetDay = schoolDayLabel(f.targetDate);
  const reports = feeds.flatMap((source) =>
    (source.reports || []).map((report) => ({
      ...report,
      provider: report.provider || source.name,
    })),
  );
  const targetReports = reports.filter((report) => report.date === f.targetDate);
  const undatedReports = reports.filter((report) => !report.date);
  const otherDateReports = reports.filter(
    (report) => report.date && report.date !== f.targetDate,
  );
  const priorDecision =
    data.todayDecision?.targetDate && data.todayDecision.targetDate < f.targetDate
      ? data.todayDecision
      : null;
  let status;
  if (data.outcome?.outcome) {
    status = {
      tone: "outcome",
      label: "OUTCOME RECORDED",
      title: "Recorded: " + data.outcome.outcome,
      detail: data.outcome.source || "Saved in the local decision log.",
    };
  } else if (unavailable) {
    status = {
      tone: "unavailable",
      label: "LIVE CHECK UNAVAILABLE",
      title: "No current closure confirmation",
      detail:
        "The alert feeds could not be checked. That does not mean school is open.",
    };
  } else if (targetReports.length) {
    status = {
      tone: "report",
      label: "UNCONFIRMED REPORT",
      title: "Possible notice for " + targetDay,
      detail:
        targetReports
          .map((report) =>
            [report.provider, report.status, report.text]
              .filter(Boolean)
              .join(" · "),
          )
          .join(" / ")
          .replace(/\s+/g, " ")
          .slice(0, 135) + " Verify with FHSD before treating it as official.",
    };
  } else if (undatedReports.length) {
    status = {
      tone: "report",
      label: "DATE NOT VERIFIED",
      title: "A closure report has no school date",
      detail:
        undatedReports
          .map((report) =>
            [report.provider, report.status, report.text]
              .filter(Boolean)
              .join(" · "),
          )
          .join(" / ")
          .replace(/\s+/g, " ")
          .slice(0, 100) +
        " It may not apply to " +
        targetDay +
        (priorDecision
          ? ". The previous school day's decision is above."
          : ". Verify the date with FHSD."),
    };
  } else if (priorDecision) {
    const outcome =
      priorDecision.outcome === "AMI"
        ? "AMI day"
        : priorDecision.outcome === "Closed"
          ? "school closure"
          : priorDecision.outcome;
    status = {
      tone: responding < feeds.length ? "partial" : "checked",
      label:
        responding < feeds.length
          ? "PARTIAL FEED CHECK"
          : "WATCHING " + targetDay.toUpperCase(),
      title: "No notice found for " + targetDay,
      detail:
        (priorDecision.verified === false ? "A report about " : "The official ") +
        outcome +
        " for " +
        schoolDayLabel(priorDecision.targetDate) +
        " is above. No notice for " +
        targetDay +
        " was found; this does not confirm school is open.",
    };
  } else if (otherDateReports.length) {
    status = {
      tone: "report",
      label: "OTHER-DATE REPORT",
      title: "No notice matches " + targetDay,
      detail:
        "The latest dated report is for " +
        schoolDayLabel(otherDateReports[0].date) +
        ". It does not confirm a closure for " +
        targetDay +
        ". Verify with FHSD.",
    };
  } else if (responding < feeds.length) {
    status = {
      tone: "partial",
      label: "PARTIAL FEED CHECK",
      title: "No notice found for " + targetDay,
      detail:
        "No notice for " +
        targetDay +
        " appeared in feeds that replied. This does not confirm FHSD is open.",
    };
  } else {
    status = {
      tone: "checked",
      label: "FEEDS CHECKED",
      title: "No notice found for " + targetDay,
      detail:
        "No district-wide notice was found. A missing listing does not confirm FHSD is open.",
    };
  }
  return {
    ...status,
    checked: m?.checked ? time(m.checked) : null,
    coverage: data.outcome?.outcome
      ? "Decision saved on this PC"
      : feeds.length
        ? responding + " of " + feeds.length + " automated feeds replied"
        : "No automated feed configured",
  };
}
function showDecisionBrief(brief) {
  if (!brief) {
    put("decisionBriefDate", "Decision briefing · home PC unavailable");
    put("decisionClock", "Connect the home PC for a district-specific review timeline.");
    rows("decisionCoverage", [], "Live source coverage unavailable");
    renderReviewItems([], "Connect the home PC to load red-team checks.");
    return;
  }
  const zone = brief.timeZone || district.zone || "America/Chicago";
  put(
    "decisionBriefDate",
    "School day · " +
      (brief.schoolDay || brief.targetDate || "target date unavailable") +
      " · " +
      (brief.calendar?.status || "calendar status unknown"),
  );
  put(
    "decisionClock",
    ((brief.timing?.label || "Decision timeline unavailable") +
      " · " +
      (brief.timing?.detail || "Check district procedures."))
      .replace(/(\d+) min(?:utes?)?\b/g, (label, n) =>
        n >= 60 ? Math.floor(n / 60) + "h " + (n % 60) + "m" : label),
  );
  const sites = brief.windows?.[0]?.sites || [];
  const windows = brief.windows || [];
  const expectedValues = sites.length * windows.length;
  const availableValues = windows.reduce(
    (total, window) =>
      total +
      (window.sites || []).filter((site) => Number.isFinite(site.snowInches)).length,
    0,
  );
  const guidance = brief.guidance?.models || [];
  const reports = brief.roads?.reports || [];
  const newestRoad = reports
    .filter((road) => Number.isFinite(Date.parse(road.observedAt)))
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
  const checked = (stamp) =>
    Number.isFinite(Date.parse(stamp))
      ? new Date(stamp).toLocaleTimeString("en-US", {
          timeZone: zone,
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "short",
        })
      : null;
  const winter = brief.roads?.winter;
  const workZones = brief.roads?.workZones;
  const winterReady = !winter?.stale && (winter?.areas || []).length > 0;
  const workReady = workZones?.stale === false;
  const roadStatus = reports.length
    ? reports.length + " fresh segment reports" + (checked(newestRoad?.observedAt) ? " · latest " + checked(newestRoad.observedAt) : "")
    : "No fresh timestamped reports";
  rows(
    "decisionCoverage",
    [
      ["Rural NWS", sites.length ? sites.length + " points · " + availableValues + " / " + expectedValues + " forecast windows available" : "Rural points unavailable"],
      ["Snow forecasts", guidance.length ? guidance.length + " forecasts for this school day" : "Unavailable or stale for this date"],
      ["MoDOT reports", roadStatus],
      ["Mapped winter layer", winterReady ? "Available · " + winter.areas.length + " rural area summaries · no observation time per feature" : "Unavailable or stale"],
      ["Work-zone lookup", workReady ? (workZones.partial ? "Partial coverage · " : "All queried layers responded · ") + (workZones.events?.length || 0) + " target-date records" : "Unavailable or stale for this date"],
    ],
    "Live source coverage unavailable",
  );
  const review = [...(brief.review || [])]
    .filter((item) => item.tone === "watch" || item.tone === "warning")
    .sort((a, b) => {
      const rank = { watch: 0, warning: 1 };
      return (rank[a.tone] ?? 2) - (rank[b.tone] ?? 2);
    });
  renderReviewItems(
    review,
    "No automated warning flags. Verify bus routes and pavement treatment with district staff.",
  );

}
function renderReviewItems(items, empty) {
  chunks.brief = paginate(items, items.some((item) => item.text?.length > 155) ? 2 : 3);
  reviewEmpty = empty;
  drawReview();
}
function drawReview() {
  const items = activePage("brief");
  const empty = reviewEmpty;
  const root = $("decisionReview");
  root.replaceChildren();
  if (!items.length) {
    root.textContent = empty;
    return;
  }
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "review-item " + (item.tone || "info");
    const label = document.createElement("span");
    label.className = "review-label";
    label.textContent = item.tone === "watch" ? "WATCH" : "CHECK";
    const copy = document.createElement("span");
    copy.className = "review-copy";
    copy.textContent = item.text || "Review note unavailable.";
    row.append(label, copy);
    root.appendChild(row);
  }
}
function showResearch(data) {
  const finite = Number.isFinite;
  const amount = (x) => (finite(x) ? x.toFixed(1) + "″" : "—");
  rows(
    "checkpoints",
    [
      ["Time", "Air", "Snow", "Risk", "Flag"],
      ...data.checkpoints
        .slice(0, 9)
        .map((c) => [
          (c.label || c.time) + (c.archived ? "*" : ""),
          finite(c.low) ? Math.round(c.low) + "°F" : "—",
          amount(c.snow),
          c.risk || "Unknown",
          c.ice ? "Ice" : c.refreeze ? "Refreeze" : "—",
        ]),
    ],
    "Awaiting morning forecasts",
  );
  for (const row of $("checkpoints").children) {
    const risk = row.children[3];
    if (!risk) continue;
    risk.className = /high|severe/i.test(risk.textContent) ? "high" : /moderate|elevated/i.test(risk.textContent) ? "medium" : /^low$/i.test(risk.textContent) ? "low" : "";
  }
}

function showComparison(data, forecast) {
  const {list, summary, range, count} = snowComparison(data.models);
  put("snowDate", schoolDayLabel(forecast.targetDate) + " · Midnight to 9 AM CT");
  rows("models", list.slice(0, 4).map(m => [
    m.label,
    m.usable ? snowAmount(m.snow) : "No recent forecast",
  ]), "No snow forecasts available");
  const max = Math.max(1, ...list.filter(m => m.usable).map(m => m.snow));
  [...$("models").children].forEach((row, i) => {
    if (list[i].usable) row.style.setProperty("--snow", (100 * list[i].snow / max) + "%");
  });
  put("snowRange", range);
  put("snowSummary", summary);
  const comparable = list.filter(m => m.usable && Number.isFinite(m.delta6h));
  const changes = comparable.map(m => m.delta6h);
  let trend = "These computer forecasts use different methods to predict snow.";
  if (count && comparable.length === count) {
    const rising = changes.filter(d => d > 0).length;
    const falling = changes.filter(d => d < 0).length;
    trend = !rising && !falling ? "No change since six hours ago."
      : rising && falling ? "Some forecasts have risen and others have fallen over six hours."
      : (rising || falling) + " of " + count + " now predict " + (rising ? "more" : "less") + " snow than six hours ago.";
  }
  put("snowNote", count ? trend : "No recent totals for this school day. Missing forecasts stay out of the range.");
}

const views = {
  overview: "Today", radarView: "Radar", districtMap: "Map", outlook: "Outlook",
  trials: "Trials", corridors: "Roads", transport: "Travel", guidance: "Snow", brief: "Briefing", districts: "Districts",
};
const chunks = {corridors:[[]], brief:[[]], districts:[[]]};
let selected = "overview", page = 0, available = [], reviewEmpty = "";
let timer, paused = false, polling = false, pc = false, lastMap = 0, lastLocal = 0, generation = 0;
const activePage = key => chunks[key][key === selected ? Math.min(page,chunks[key].length-1) : 0];
const shortHour = t => new Date(t).toLocaleTimeString("en-US",{timeZone:district.zone,hour:"numeric"});
const degree = value => Number.isFinite(value) ? Math.round(value) + "°" : "—";
const inch = value => Number.isFinite(value) ? value.toFixed(1) + "″" : "—";
const pct = value => Number.isFinite(value) ? value + "%" : "—";
function node(tag, text, cls) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  element.textContent = text;
  return element;
}
function drawClock() {
  put("clock", new Date().toLocaleTimeString("en-US",{timeZone:district.zone,hour:"numeric",minute:"2-digit",timeZoneName:"short"}));
}
function restart() {
  clearTimeout(timer);
  const bar = $("progress");
  bar.style.animation = "none";
  void bar.offsetWidth;
  bar.style.animation = "";
  bar.style.animationPlayState = paused || document.hidden ? "paused" : "running";
  if (!paused && !document.hidden) timer = setTimeout(() => rotate(1),25000);
}
function display() {
  const count = chunks[selected]?.length || 1;
  page = Math.min(page, count - 1);
  for (const key of Object.keys(views)) $(key).hidden = key !== selected;
  for (const tab of $("tabs").children) {
    tab.hidden = !available.includes(tab.dataset.key);
    tab.setAttribute("aria-current",String(tab.dataset.key === selected));
  }
  if (selected === "corridors") drawRoads();
  if (selected === "brief") drawReview();
  if (selected === "districts") drawDistricts();
  put("page", (count > 1 ? "Page " + (page+1) + " of " + count : (available.indexOf(selected)+1) + " / " + available.length));
}
function select(key, direction = 1) {
  selected = key;
  page = direction < 0 ? (chunks[key]?.length || 1)-1 : 0;
  display();
  restart();
}
function rotate(direction) {
  const n = page + direction;
  if (n >= 0 && n < (chunks[selected]?.length || 1)) {
    page = n;
    display();
    restart();
  } else select(nextSlide(selected, available, direction), direction);
}
function syncViews(research) {
  available = Object.keys(views).filter(key => {
    if (key === "districts") return chunks.districts[0].length > 0;
    if (key === "brief" || key === "districtMap") return pc;
    if (key === "trials") return pc && research?.trials?.expires>Date.now();
    if (key === "transport") return !!research?.checkpoints?.length;
    if (key === "guidance") return !!research?.models?.length;
    return true;
  });
  if (!available.includes(selected)) select("overview");
  else display();
}
function showForecast(f) {
  const date = schoolDayLabel(f.targetDate);
  put("date", date);
  put("outlookDate", date + " · NWS forecast");
  put("prob", pct(f.probability));
  const status = f.status || "Waiting";
  const warning = ["Live", "Partial", "Standalone"].includes(status) && f.review?.windowWarning;
  put("state", status + " · " + (warning || "Experimental estimate"));
  $("state").classList.toggle("stale", status !== "Live" || !!warning);
  rows("drivers", (f.areas || []).map(a => [a.name + (a.rural ? "  ·  rural" : ""), degree(a.low) + " low   /   " + inch(a.amounts?.[2]) + (a.ice ? " · Ice" : "")]), f.reason || "Forecast pending");
  rows("stress", [
    ["Weaker storm", pct(f.challenge)],
    ["Evening + morning", pct(f.stormTotalTrial)],
    ["Through 4 PM", pct(f.schoolDayTrial)],
    ["Stress range", f.review ? f.review.min + "–" + f.review.max + "%" : "—"],
  ]);
  const extended = f.featureAudit?.extendedWeather;
  const missing = extended && ((!extended.evening && Number.isFinite(f.stormTotalTrial)) ||
    (!extended.dismissal && Number.isFinite(f.schoolDayTrial)));
  const note = missing ? "Some trials extend snow totals only." : "All scenarios are experimental.";
  $("stress").append(node("p", f.reason || (note + " Snow at left covers midnight to 9 AM.")));
}
function showWeather(hours, briefing, checkedAt, issuedAt = checkedAt, observation) {
  const now = Date.now();
  const { current, hours: available, observed, description, temperature } =
    currentWeather({ hours, retrievedAt: checkedAt, issuedAt, observation }, now);
  const list = available.slice(0,6);
  const hour = Number(new Intl.DateTimeFormat("en-US",{timeZone:district.zone,hourCycle:"h23",hour:"2-digit"}).format(now));
  const day = current?.isDaytime ?? (hour >= 7 && hour < 17);
  const mode = skyMode(description);
  const scene = mode + String(day);
  if ($("landscape").dataset.scene !== scene) {
    $("landscape").innerHTML = landscape(day, mode);
    $("landscape").dataset.scene = scene;
  }
  put("nowLabel",(district.comparator || "St. Charles") + (observed ? "  /  Station reading" : "  /  Hourly forecast"));
  put("temp",degree(temperature));
  put("condition",description || "Hourly forecast unavailable");
  $("symbol").innerHTML = weatherSymbol(description, day);
  put("observation", observed ? observed.station + " · Observed " + time(observed.observedAt) + " CT" : current ? "NWS  ·  Checked " + time(checkedAt) + " CT" : "Waiting for updated NWS data");
  put("briefing", briefing || "Check the latest district and road reports.");
  const root = $("hourly");
  root.replaceChildren();
  if (!list.length) root.append(node("p","Forecast unavailable"));
  for (const h of list) {
    const box = node("div","","hour");
    box.append(node("span",h === current && !observed ? "Now" : shortHour(h.startTime)));
    box.insertAdjacentHTML("beforeend",weatherSymbol(h.shortForecast,h.isDaytime ?? day));
    box.append(node("b",degree(h.temperature)),node("em",h.shortForecast || "Unavailable"));
    root.append(box);
  }
}
function renderWatch({tone,label,title,detail,checked,coverage}) {
  const root = $("watch");
  root.className = "watch-" + tone;
  const top = node("div","","watch-top");
  top.append(node("span",label,"watch-badge"),node("span",checked ? checked + " CT" : "Awaiting check","watch-checked"));
  root.replaceChildren(top,node("div",title,"watch-title"),node("div",tone === "report" ? detail : coverage + " · Verify with FHSD","watch-coverage"));
}
function showRoads(roads) {
  const now = Date.now();
  const segments = (roads?.segments || []).map(road => ({
    ...road, report: roadReport(road, now),
  })).sort((a,b) => Number(b.report.current) - Number(a.report.current));
  const fresh = segments.filter(road => road.report.current).length;
  chunks.corridors = paginate(segments, 4);
  put("roadCount", fresh ? fresh + " of " + segments.length + " updated within 2h" :
    segments.some(r => r.report.age) ? "Last reports only" : "No reports");
  const checked = Number.isFinite(Date.parse(roads?.checked)) ? "MoDOT checked " + time(roads.checked) + " CT. " : "";
  put("roads", roads?.error ? "MoDOT report check failed. Verify conditions locally." :
    checked + (fresh === segments.length && fresh ? "State routes only. Check local bus routes separately."
      : "Reports over two hours old stay out of the road estimate."));
  const mapped = ruralMap(roads?.arcgis?.winter, now);
  rows("ruralMap", mapped.map(a => [a.name, a.worstCondition]), "No recent map data");
  put("mapStamp", mapped.length
    ? "Worst condition shown nearby · Map checked " + time(roads.arcgis.winter.checkedAt) + " CT"
    : "Waiting for the next MoDOT map update.");
  if (selected === "corridors") display();
}

function drawRoads() {
  const root = $("segments");
  root.replaceChildren();
  const roads = activePage("corridors");
  if (!roads.length) root.textContent = "Awaiting MoDOT updates";
  for (const road of roads) {
    const card = node("div", "", "corridor-card");
    const title = node("div", "", "heading");
    const report = road.report;
    card.style.setProperty("--tone", report.current ? roadConditionColor(road.condition) : "#ffcf73");
    title.append(node("b", road.name), node("em", report.age || "Time unknown"));
    card.append(title, node("span", road.location || "Endpoints unavailable"),
      node("p", report.label + (report.age ? " · " + time(road.observedAt) + " CT" : "")));
    root.append(card);
  }
}
function showDistricts(rows, note) {
  chunks.districts = paginate(rows, rows.some((r) => (r.report || r.status || "").length > 36) ? 4 : 8);
  put("notes",note);
  if (selected === "districts") display();
}
function drawDistricts() {
  const root = $("regional");
  root.replaceChildren();
  for (const item of activePage("districts")) {
    const row = node("div","",item.report ? "row report" : "row");
    row.append(node("span",item.name),node("span",item.report || item.status || "Unavailable"));
    root.append(row);
  }
  if (!root.children.length) root.append(node("div","No current listings available","empty"));
}
function drawMap(map) {
  const root = $("operationsMap");
  renderRoadMap(root, map, { zone: district.zone, showRadar: false });
  root.querySelectorAll(".road-map-caveat,.road-map-weather,.road-map-windows").forEach(node=>node.remove());
  const svg = root.querySelector("svg");
  if (svg) svg.setAttribute("viewBox","175 0 650 520");
  const sites = $("sites");
  sites.replaceChildren();
  for (const point of map?.weatherPoints || []) {
    const row = node("div","","site"), text = node("div","");
    const observed = Number.isFinite(point.temperatureF);
    const temp = observed ? point.temperatureF : point.forecastTemperatureF;
    text.append(node("b",point.name),node("span",(observed ? "Observed" : "Forecast") + " · " + (point.possibleRefreezeAt ? "Refreeze " + shortHour(point.possibleRefreezeAt) : "Icing risk " + (point.surfaceRisk?.level || "unknown").toLowerCase())));
    row.append(text,node("strong",degree(temp)));
    sites.append(row);
  }
  if (!sites.children.length) sites.textContent = "Local readings unavailable";
}
async function read(path) {
  const response = await fetch(path, {cache:"no-store",signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw Error("Feed unavailable");
  return response.json();
}
async function refreshMap(force) {
  if (Date.now()-lastMap < (force ? 60000 : 300000)) return;
  lastMap = Date.now();
  try {
    const data = await read(web ? "/api/roads/map" : "/roads-map");
    if (pc) drawMap(data);
    if (!data.mapFeatures?.length || !data.weatherPoints?.length) lastMap = Date.now()-240000;
  } catch { drawMap(null); lastMap = Date.now()-240000; }
}
function renderBackend(data, force) {
  if (!data.forecast?.targetDate) throw Error("No PC snapshot");
  pc = true;
  generation++;
  if (data.district) district = data.district;
  put("district",district.name + " School District");
  put("source", "Home PC");
  $("source").dataset.online = "true";
  showDecision(data.todayDecision);
  showForecast(data.forecast);
  renderWatch(districtWatch(data));
  showWeather(data.hours, data.briefing,
    "weatherRetrievedAt" in data ? data.weatherRetrievedAt : data.checkedAt, data.weatherIssuedAt, data.observation);
  showRoads(data.roads);
  showDecisionBrief(data.decisionBrief);
  const trial=data.research?.trials;
  if(trial && trial.day===data.forecast.targetDate && trial.expires>Date.now()){
    put("trialDate",schoolDayLabel(trial.day)+" · Model comparison");
    put("trialPublished",pct(data.forecast.probability));
    put("trialRange",trial.trained+" historical forecasts");
    rows("trialRows",[
      ["Weather alone",pct(trial.weather)],
      ["Rural snow + prior closures",pct(trial.rural)],
      ["Road stress test",trial.stress==null?"Waiting":pct(trial.stress)]
    ]);
    put("trialNote",trial.stress==null?"Waiting for fresh rural road or snow depth data.":"Road stress reflects rural travel conditions. Trial scores do not change the published estimate.");
  }
  if (data.research?.checkpoints?.length) showResearch(data.research);
  if (data.research?.models?.length) showComparison(data.research, data.forecast);
  const regional = data.regional;
  const age = Date.now()-Date.parse(regional?.checked);
  const fresh = !regional?.error && age >= -60000 && age < 600000;
  const items = fresh ? [...(regional?.districts || [])] : [];
  showDistricts(items.sort((a,b)=>Number(!!b.report)-Number(!!a.report)),fresh ?
    "Checked " + time(regional.checked) + " CT · An empty listing does not confirm an open day." : "KSDK unavailable or stale. Verify with each district.");
  syncViews(data.research);
  void refreshMap(force);
}
async function fallback(force) {
  const now = Date.now();
  const switching = pc || !lastLocal;
  pc = false;
  lastMap = 0;
  if (!switching && now-lastLocal < (force ? 60000 : 300000)) return;
  lastLocal = now;
  const run = ++generation;
  const current = () => !pc && run === generation;
  put("source",web ? "PC offline" : "Standalone");
  $("source").dataset.online = "false";
  showDecision(savedDecision());
  showWeather([],null,null);
  showRoads(null);
  drawMap(null);
  showDistricts([],"Waiting for area reports.");
  renderWatch({tone:"unavailable",label:"Feed unavailable",title:"District notice check unavailable",coverage:"Check district announcements"});
  showForecast({status:"Offline"});
  syncViews(null);
  if (web) return;
  const local = await import("./standalone.mjs");
  if (!current()) return;
  district = local.district;
  const base = local.schoolTarget();
  const saved = savedDecision();
  const target = saved?.verified === true && saved.targetDate === base ? local.schoolTarget(now,true) : base;
  let old;
  try { old = JSON.parse(localStorage.getItem("last")); } catch {}
  showForecast({...((old?.targetDate === target && old) || {targetDate:target}),status:"Stale"});
  void local.localRoads().then(data=>{if(current())showRoads(data)}).catch(()=>{});
  void local.localClosings().then(({report,listings})=>{
    if (!current()) return;
    showDistricts(listings,listings.length ? "KSDK listings · Verify with each district." : "KSDK reported no active listings.");
    syncViews(null);
    renderWatch({tone:report ? "report" : "checked",label:"KSDK only",title:report ? "Possible FHSD notice" : "No FHSD listing found",detail:report,checked:time(now),coverage:"An empty listing does not confirm an open day"});
  }).catch(()=>{});
  const {forecast,hours,issuedAt} = await local.localWeather(target);
  if (!current()) return;
  showWeather(hours,forecast.reason,now,issuedAt);
  if (forecast.reason) return;
  forecast.runAt = new Date().toISOString();
  try { localStorage.setItem("last",JSON.stringify(forecast)); } catch {}
  showForecast({...forecast,status:"Standalone"});
}
const refreshRadar = radarPlayer($("radar"), $("stamp"), {
  format: time,
  message: $("radarMessage"),
  sources: () => web ? ["/api/radar-loop"] : pc ? ["/radar-loop", "/radar"] : ["/radar"],
});
async function refresh(force=true) {
  if (polling) return;
  polling = true;
  try { renderBackend(await read(web ? "/api/tv" : "/backend"),force); }
  catch (error) {
    console.warn("Home snapshot unavailable",error.message);
    void fallback(force).catch(e=>console.warn("Standalone unavailable",e.message));
  } finally { polling = false; void refreshRadar(); }
}
for (const [key,name] of Object.entries(views)) {
  const tab = node("button",name);
  tab.dataset.key = key;
  tab.onclick = () => select(key);
  $("tabs").append(tab);
}
window.rotate = rotate;
window.refresh = refresh;
$("previous").onclick = () => rotate(-1);
$("next").onclick = () => rotate(1);
$("pause").onclick = () => {
  paused = !paused;
  put("pause",paused ? "Resume" : "Pause");
  restart();
};
$("full").onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
document.addEventListener("keydown",event=>{
  const key = event.key;
  if (!["ArrowLeft","ArrowUp","ArrowRight","ArrowDown","Enter"," "].includes(key) || event.repeat) return;
  if (event.target.closest("button,a") && (key === "Enter" || key === " ")) return;
  event.preventDefault();
  if (key === "Enter") refresh();
  else if (key === " ") $("pause").click();
  else rotate(["ArrowLeft","ArrowUp"].includes(key) ? -1 : 1);
});
document.addEventListener("visibilitychange",()=>{restart();if(!document.hidden)refresh(false)});
drawClock();
syncViews(null);
restart();
refresh();
setInterval(()=>{drawClock();if(!document.hidden)refresh(false)},15000);
