import { currentWeather, landscape, skyMode, weatherSymbol } from "./sky.mjs";
import { modelName, radarPlayer, roadReport, ruralMap, snowComparison } from "./conditions.mjs";
import { renderRoadMap } from "./road-map.mjs";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const fmt = (s) =>
  s
    ? new Date(s).toLocaleString("en-US", {
        timeZone: "America/Chicago",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "Unknown";
const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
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
const names = [
  "Limited accumulation / wet roads",
  "Localized accumulating snow",
  "Widespread hazardous roads",
];
$("date").value = dateFmt.format(new Date(Date.now() + 86400000));
$("scenarios").innerHTML = names
  .map(
    (n, i) =>
      `<tr><td>${n}</td><td><input aria-label="${n} weight" id="w${i}" type="number" min="0" max="100" placeholder="%"></td><td><input aria-label="${n} closure" id="c${i}" type="number" min="0" max="100" placeholder="%"></td></tr>`,
  )
  .join("");
const refreshRadar = radarPlayer($("radar"), $("radarTime"), {
  sources: () => ["/api/radar-loop"], format: fmt,
});
let roadMapSnapshot = null;
let roadMapBusy = false;
let roadMapNextRefresh = 0;
async function refreshRoadMap() {
  if (roadMapBusy || document.hidden || Date.now() < roadMapNextRefresh) return;
  roadMapBusy = true;
  try {
    const response = await fetch("/api/roads/map", { cache: "no-store" });
    if (!response.ok) throw Error("Regional road map unavailable");
    roadMapSnapshot = await response.json();
    renderRoadMap($("road-map"), roadMapSnapshot);
    roadMapNextRefresh = Date.now() + (roadMapSnapshot.mapFeatures?.length ? 5 : 1) * 60000;
  } catch {
    renderRoadMap(
      $("road-map"),
      roadMapSnapshot ? { ...roadMapSnapshot, stale: true } : null,
    );
    roadMapNextRefresh = Date.now() + 60000;
  } finally {
    roadMapBusy = false;
  }
}
function decisionBanner(decision) {
  const box = $("decisionBanner");
  if (
    !decision?.targetDate ||
    !decision.outcome ||
    decision.targetDate < dateFmt.format(new Date())
  ) {
    try { localStorage.removeItem("snowday:last-decision"); } catch {}
    box.hidden = true;
    box.textContent = "";
    return;
  }
  const verified = decision.verified === true;
  const operatorEntry = decision.provider === "Operator entry";
  const detail =
    decision.outcome === "AMI"
      ? "AMI DAY · STUDENTS LEARN REMOTELY"
      : decision.outcome === "Closed"
        ? "SCHOOLS CLOSED TO IN-PERSON INSTRUCTION"
        : decision.outcome === "Delayed"
          ? "SCHOOL DAY DELAYED"
          : decision.outcome === "Early release"
            ? "EARLY RELEASE"
            : decision.outcome === "Open" ? "SCHOOLS OPEN" : "STATUS UNDER REVIEW";
  const status = verified
    ? detail
    : (operatorEntry ? "RECORDED BY OPERATOR · " : "REPORTED · ") + detail;
  box.hidden = false;
  box.classList.toggle("reported", !verified);
  box.innerHTML =
    "<small>" +
    (verified
      ? "OFFICIAL DISTRICT DECISION"
      : operatorEntry
        ? "OPERATOR ENTRY · NOT INDEPENDENTLY VERIFIED"
        : "LOCAL NEWS REPORT · VERIFY WITH FHSD") +
    " · " +
    esc(decision.targetDate) +
    "</small>" +
    esc(status) +
    (decision.source && /^https:\/\//i.test(decision.source)
      ? '<a href="' +
        safe(decision.source) +
        '" target="_blank" rel="noopener">Open source ↗</a>'
      : decision.source
        ? "<small>" + esc(decision.source) + "</small>"
      : "");
  try {
    localStorage.setItem("snowday:last-decision", JSON.stringify(decision));
  } catch {}
}
function briefFromSnapshot(state) {
  const forecast = state?.forecast || {};
  const district = state?.district || {};
  if (!forecast.targetDate) return null;
  const rules = district.decisionSupport ||
    (district.name === "Francis Howell"
      ? { roadCheckStart: "03:30", decisionTarget: "05:00", timeLabel: "CT" }
      : {});
  const timeZone = district.zone || "America/Chicago";
  const localInstant = (clock) => {
    if (!/^\d{2}:\d{2}$/.test(clock || "")) return null;
    const [year, month, day] = forecast.targetDate.split("-").map(Number);
    const [hour, minute] = clock.split(":").map(Number);
    const desired = Date.UTC(year, month - 1, day, hour, minute);
    let guess = desired;
    for (let i = 0; i < 3; i++) {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).formatToParts(guess).reduce((out, part) => {
        if (part.type !== "literal") out[part.type] = part.value;
        return out;
      }, {});
      guess += desired - Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    }
    return new Date(guess).toISOString();
  };
  const displayClock = (clock) => {
    const [hour, minute] = clock.split(":").map(Number);
    return (hour % 12 || 12) + ":" + String(minute).padStart(2, "0") + " " + (hour < 12 ? "AM" : "PM") + " " + (rules.timeLabel || "local");
  };
  const rural = (forecast.areas || []).filter((area) => area.rural);
  const windows = ["3:30 AM", "5:00 AM", "9:00 AM", "4:00 PM"].map((label, index) => ({
    label,
    sites: rural.map((area) => ({
      name: area.name,
      snowInches: Number.isFinite(area.amounts?.[index]) ? area.amounts[index] : null,
      lowF: Number.isFinite(area.low) ? area.low : null,
      icePossible: Boolean(area.ice),
    })),
  }));
  const target = state.calendar?.target;
  const models = state.guidance?.day === forecast.targetDate
    ? (state.guidance.rows || []).filter((row) => !row.error && Number.isFinite(row.mean)).map(({ name, mean }) => ({ name, mean }))
    : [];
  const rank = new Map([["clear", 0], ["mostly clear", 1], ["partly covered", 2], ["covered", 3], ["closed", 4]]);
  const roads = (state.roads?.segments || []).filter((road) =>
    !road.stale && rank.has(road.condition) && Date.parse(road.observedAt) <= Date.now() && Date.parse(road.expiresAt) > Date.now()
  ).sort((a, b) => rank.get(b.condition) - rank.get(a.condition)).map((road) => ({
    name: road.name, condition: road.condition, location: road.location,
    observedLabel: Number.isFinite(Date.parse(road.observedAt))
      ? new Date(road.observedAt).toLocaleString("en-US", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" })
      : null,
  }));
  const review = [];
  if (!state.calendar?.verified || !target?.scheduled)
    review.push({ tone: "warning", text: "Confirm the target date against the current district instructional calendar." });
  if (!roads.length)
    review.push({ tone: "warning", text: "No fresh roadway segment reports are available; pavement and bus-route conditions are unverified." });
  else
    review.push({ tone: "info", text: `Latest usable report: ${roads[0].name} is ${roads[0].condition}. This segment does not represent a school bus route.` });
  if (!models.length)
    review.push({ tone: "warning", text: "Multi-model details for this school date are not present in the current feed." });
  const nineAm = rural.map((area) => area.amounts?.[2]).filter(Number.isFinite);
  if (nineAm.length && nineAm.every((value) => value === 0) && roads.length && rank.get(roads[0].condition) >= 2)
    review.unshift({ tone: "watch", text: "Evidence differs: NWS rural points show no snow by 9 AM, while a MoDOT segment is partly covered or worse. These sources describe different locations." });
  if (windows.some((window) => window.sites.some((site) => !Number.isFinite(site.snowInches))))
    review.push({ tone: "warning", text: "Some rural snowfall windows are missing; missing data is not zero." });
  if (!review.length) review.push({ tone: "info", text: "This summary does not verify every bus route or establish that travel conditions are safe." });
  const targetAt = rules.decisionTarget ? localInstant(rules.decisionTarget) : null;
  const roadAt = rules.roadCheckStart ? localInstant(rules.roadCheckStart) : null;
  return {
    targetDate: forecast.targetDate,
    districtName: district.name || "School district",
    timeZone,
    schoolDay: new Date(forecast.targetDate + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }),
    calendar: { status: state.calendar?.verified && target?.scheduled ? "Instructional day verified" : "School date needs confirmation" },
    timing: {
      roadCheckAt: roadAt,
      targetAt,
      roadCheckLabel: rules.roadCheckStart ? "around " + displayClock(rules.roadCheckStart) : "road review",
      decisionTargetLabel: rules.decisionTarget ? displayClock(rules.decisionTarget) : "decision target",
    },
    windows,
    roads: {
      reports: roads,
      scope: district.decisionSupport?.roadScope || "MoDOT segments do not verify school bus routes, neighborhood streets, or pavement treatment.",
      winter: {
        checkedAt: state.roads?.arcgis?.winter?.checkedAt || null,
        stale: state.roads?.arcgis?.winter?.stale !== false || Boolean(state.roads?.arcgis?.winter?.error),
        error: state.roads?.arcgis?.winter?.error || null,
        areas: state.roads?.arcgis?.winter?.areas || [],
        source: district.decisionSupport?.winterRoadSource || null,
      },
      workZones: {
        checkedAt: state.roads?.arcgis?.workZones?.checkedAt || null,
        targetDate: state.roads?.arcgis?.workZones?.targetDate || null,
        stale: state.roads?.arcgis?.workZones?.stale !== false || state.roads?.arcgis?.workZones?.targetDate !== forecast.targetDate,
        complete: state.roads?.arcgis?.workZones?.complete === true,
        partial: state.roads?.arcgis?.workZones?.complete !== true || state.roads?.arcgis?.workZones?.partial === true,
        events: state.roads?.arcgis?.workZones?.events || [],
        source: district.decisionSupport?.workZoneSource || null,
      },
    },
    transportation: {
      url: district.decisionSupport?.transportationUrl || null,
      accessNote: district.decisionSupport?.transportationAccessNote || null,
    },
    guidance: { models, min: models.length ? Math.min(...models.map((row) => row.mean)) : null, max: models.length ? Math.max(...models.map((row) => row.mean)) : null },
    review,
    source:
      district.decisionSupport?.guidanceUrl ||
      (district.name === "Francis Howell"
        ? "https://www.fhsdschools.org/programsservices/facilities-operations/weather-guidelines"
        : district.official || null),
    roadSource: district.decisionSupport?.roadSource || "https://traveler.modot.org/tisreport",
  };
}
function renderDecisionBrief(brief) {
  const clock = $("brief-clock");
  const content = $("brief-content");
  if (!brief) {
    clock.textContent = "Waiting for the home PC briefing";
    content.textContent = "Live decision-support inputs are unavailable.";
    return;
  }
  clock.dataset.roadCheckAt = brief.timing?.roadCheckAt || "";
  clock.dataset.targetAt = brief.timing?.targetAt || "";
  clock.dataset.timeZone = brief.timeZone || "America/Chicago";
  clock.dataset.roadCheckLabel = brief.timing?.roadCheckLabel || "road review";
  clock.dataset.targetLabel = brief.timing?.decisionTargetLabel || "decision target";
  clock.dataset.districtName = brief.districtName || "The district";
  const sites = brief.windows?.[0]?.sites || [];
  const amount = (value) =>
    Number.isFinite(value) ? esc(value) + '"' : "Missing";
  const weatherTable = sites.length
    ? '<div class="brief-table-wrap"><table class="brief-table"><thead><tr><th>Window</th>' +
      sites.map((site) => "<th>" + esc(site.name) + "</th>").join("") +
      "</tr></thead><tbody>" +
      (brief.windows || [])
        .map(
          (window) =>
            "<tr><th>" +
            esc(window.label) +
            "</th>" +
            sites
              .map((site) => {
                const value = window.sites.find((row) => row.name === site.name);
                return "<td>" + amount(value?.snowInches) + "</td>";
              })
              .join("") +
            "</tr>",
        )
        .join("") +
      "</tbody></table></div><p class=\"muted\">Lowest forecast air temperature: " +
      sites
        .map(
          (site) =>
            esc(site.name) +
            " " +
            (Number.isFinite(site.lowF) ? esc(site.lowF) + "°F" : "unknown") +
            (site.icePossible ? " · ice wording" : ""),
        )
        .join(" · ") +
      "</p>"
    : "<p>Rural NWS forecast windows are unavailable.</p>";
  const roadRows = brief.roads?.reports?.length
    ? brief.roads.reports
        .map(
          (road) =>
            '<div class="brief-road"><b>' +
            esc(road.name) +
            " · " +
            esc(road.condition) +
            "</b><span>" +
            esc(road.observedLabel || "Observation time unknown") +
            "</span><small>" +
            esc(road.location || "Location not provided") +
            "</small></div>",
        )
        .join("")
    : '<p class="brief-warning">No fresh MoDOT road-segment reports. Pavement and bus-route conditions are unverified.</p>';
  const mappedRoadRows = !brief.roads?.winter?.stale && brief.roads?.winter?.areas?.length
    ? brief.roads.winter.areas.map((area) => {
        const counts = Object.entries(area.counts || {})
          .filter(([, count]) => count)
          .map(([condition, count]) => count + " " + condition)
          .join(" · ") || "No road segments in range";
        const nearest = area.nearest
          ? " · nearest " + area.nearest.condition + " at " + area.nearest.distanceMiles + " mi"
          : "";
        return '<div class="brief-road"><b>' + esc(area.name) + " · " + esc(area.segmentCount) + " mapped segments</b><span>" + esc(counts + nearest) + "</span></div>";
      }).join("") +
      '<p class="muted">MoDOT check time: ' + esc(fmt(brief.roads.winter.checkedAt)) + '. Per-segment observation time is not supplied.</p>'
    : '<p class="brief-warning">Mapped rural winter-road conditions are unavailable or stale.</p>';
  const workZoneRows = !brief.roads?.workZones?.stale && brief.roads?.workZones?.events?.length
    ? brief.roads.workZones.events.map((event) =>
        '<div class="brief-road"><b>' + esc(event.kind + " · " + event.route) + '</b><span>' +
        esc(event.workType + " · " + event.impact + (Number.isFinite(event.lanesClosed) ? " · " + event.lanesClosed + " lane(s) closed" : "")) +
        '</span><small>' + esc(event.startDate + " through " + event.endDate + (event.location ? " · " + event.location : "") + (event.lastChanged ? " · updated " + event.lastChanged : "")) + '</small></div>'
      ).join("")
    : !brief.roads?.workZones?.stale && !brief.roads?.workZones?.partial
      ? '<p>No active St. Charles County work-zone records matched this school date in the queried MoDOT layers.</p>'
      : !brief.roads?.workZones?.stale
        ? '<p class="brief-warning">No matching record appeared in the responding layers; the layer set is incomplete.</p>'
        : '<p class="brief-warning">MoDOT construction and closure layers are unavailable or stale.</p>';
  const workZonePartialNote = brief.roads?.workZones?.partial && brief.roads?.workZones?.events?.length
    ? '<p class="brief-warning">Some MoDOT layers did not respond; additional work zones may be missing.</p>'
    : "";
  const guidance = brief.guidance?.models?.length
    ? "<p><b>Other snowfall forecasts by 9 AM</b> " +
      brief.guidance.models
        .map((model) => esc(model.name) + " " + esc(model.mean) + '"')
        .join(" · ") +
      "</p><p class=\"muted\">Range " +
      esc(brief.guidance.min) +
      "–" +
      esc(brief.guidance.max) +
      '" across ' +
      brief.guidance.models.length +
      " models. Context only; not a calibrated probability.</p>"
    : '<p class="brief-warning">No recent snow forecasts to compare for this school date.</p>';
  const roadLink = brief.roadSource
    ? '<a href="' +
      safe(brief.roadSource) +
      '" target="_blank" rel="noopener">Reported road source ↗</a>'
    : "";
  const winterLink = brief.roads?.winter?.source
    ? '<a href="' + safe(brief.roads.winter.source) + '" target="_blank" rel="noopener">Mapped winter-road layer ↗</a>'
    : "";
  const workZoneLink = brief.roads?.workZones?.source
    ? '<a href="' + safe(brief.roads.workZones.source) + '" target="_blank" rel="noopener">Work-zone layers ↗</a>'
    : "";
  const transportationLink = brief.transportation?.url
    ? '<a href="' + safe(brief.transportation.url) + '" target="_blank" rel="noopener">FHSD transportation and Parent Portal ↗</a>'
    : "";
  const policyLink = brief.source
    ? '<a href="' +
      safe(brief.source) +
      '" target="_blank" rel="noopener">' +
      esc(brief.districtName || "District") +
      ' weather procedures ↗</a>'
    : "";
  content.innerHTML =
    '<div class="brief-grid"><section><h3>Rural snowfall outlook · inches since midnight</h3>' +
    weatherTable +
    '</section><section><h3>Reported roadway segments</h3>' +
    roadRows +
    '<p class="muted">' +
    esc(brief.roads?.scope || "Road coverage is district-specific.") +
    "</p><h4>MoDOT winter conditions near rural points</h4>" +
    mappedRoadRows +
    '<h4>Target-date work zones and closures</h4>' +
    workZoneRows +
    workZonePartialNote +
    roadLink +
    " " + winterLink + " " + workZoneLink + " " + transportationLink +
    (brief.transportation?.accessNote ? '<p class="muted">' + esc(brief.transportation.accessNote) + "</p>" : "") +
    '</section><section><h3>Evidence to review</h3><p><b>' +
    esc(brief.calendar?.status || "School calendar status unknown") +
    "</b> · " +
    esc(brief.schoolDay || brief.targetDate || "Target date unavailable") +
    "</p>" +
    guidance +
    policyLink +
    '<ul class="brief-review">' +
    (brief.review || [])
      .map(
        (row) =>
          '<li class="brief-' +
          esc(row.tone) +
          '">' +
          esc(row.text) +
          "</li>",
      )
      .join("") +
    '</ul></section></div><p class="brief-disclaimer">This briefing summarizes forecast and road evidence. The experimental closure percentage is a separate estimate. Neither makes the district decision or verifies every school-bus route.</p>';
  updateBriefClock();
}
function updateBriefClock() {
  const clock = $("brief-clock");
  if (!clock) return;
  const roadAt = Date.parse(clock.dataset.roadCheckAt || "");
  const targetAt = Date.parse(clock.dataset.targetAt || "");
  if (!Number.isFinite(roadAt) || !Number.isFinite(targetAt)) {
    clock.textContent = "Decision timetable not configured";
    return;
  }
  const zone = clock.dataset.timeZone || "America/Chicago";
  const roadLabel = clock.dataset.roadCheckLabel || "road review";
  const targetLabel = clock.dataset.targetLabel || "decision target";
  const districtName = clock.dataset.districtName || "The district";
  const remaining = (stamp) => {
    const minutes = Math.max(0, Math.ceil((stamp - Date.now()) / 60000));
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours ? hours + "h " + rest + "m" : rest + "m";
  };
  const label =
    Date.now() < roadAt
      ? "Planning window"
      : Date.now() < targetAt
        ? "Early-morning review window"
        : targetLabel + " target time passed";
  const detail =
    Date.now() < roadAt
      ? "Road review begins in " +
        remaining(roadAt) +
        " (" + roadLabel + "). " + districtName + " guidance describes a " + targetLabel + " decision aim."
      : Date.now() < targetAt
        ? remaining(targetAt) + " until the published " + targetLabel + " decision aim."
        : "This is an aim, not a deadline. Continue checking conditions and official updates.";
  clock.innerHTML =
    "<b>" +
    esc(label) +
    "</b><span>" +
    esc(detail) +
    "</span><small>" +
    esc(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(Date.now()),
    ) +
    "</small>";
}
function displayWeather(point) {
  const { current: h, observed, temperature, description, hours: available } = currentWeather(point);
  const hours = available.slice(0, 5);
  if (point) $("local-station").textContent = point.name + (observed
    ? " · " + observed.station + " observed " + fmt(observed.observedAt) + " CT"
    : " · NWS hourly forecast" + (h ? " · checked " + fmt(point.retrievedAt) + " CT" : ""));
  const daylight = h?.isDaytime !== false;
  const mode = skyMode(description);
  const scene = mode + String(daylight);
  if ($("sky").dataset.scene !== scene) {
    $("sky").innerHTML = landscape(daylight, mode);
    $("sky").dataset.scene = scene;
  }
  $("local-now").innerHTML = Number.isFinite(temperature) ? Math.round(temperature) + "°" + weatherSymbol(description, daylight) : "—";
  $("local-description").textContent = description || "Hourly forecast unavailable";
  $("local-hours").innerHTML = hours.map(x => "<div><span>" +
    (x === h && !observed ? "Now" : new Date(x.startTime).toLocaleTimeString("en-US",{hour:"numeric",timeZone:"America/Chicago"})) +
    "</span>" + weatherSymbol(x.shortForecast,x.isDaytime) + "<b>" + Math.round(x.temperature) + "°</b></div>").join("");
}
function render(s) {
  const f = s.forecast,
    m = s.monitor,
    d = s.district;
  $("district").textContent = d.name + " School District";
  const comparator = d.locations[0][0];
  $("local-station").textContent = comparator + " · NWS hourly forecast";
  displayWeather(s.points.find((point) => point.name === comparator));
  decisionBanner(s.todayDecision);
  renderDecisionBrief(s.decisionBrief || briefFromSnapshot(s));
  $("target").textContent =
    "NEXT SCHOOL DAY · " +
    new Date(f.targetDate + "T12:00:00Z").toLocaleDateString("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  headline(f, s.outcome);
  $("prediction").dataset.revision = !s.outcome && f.status === "Live" ? String(s.revision) : "";
  showHistoryNote();
  $("signals").innerHTML = (s.signals || [])
    .map(
      (x) =>
        '<div class="hour"><b>' +
        esc(x.name) +
        "</b><span>" +
        esc(x.station) +
        " · wet bulb " +
        esc(x.wetBulb) +
        "°F · visibility " +
        esc(x.visibility) +
        " mi · wind " +
        esc(x.wind) +
        " mph</span><span>Peak " +
        esc(x.peak) +
        " in/h" +
        (x.refreeze ? " · Possible refreeze " + fmt(x.refreeze) : "") +
        "</span></div>",
    )
    .join("");
  $("briefing").textContent = s.briefing || "Awaiting evidence";
  $("analysis").textContent = s.analysis?.text
    ? s.analysis.model + " · " + fmt(s.analysis.stamp) + " · " + s.analysis.text
    : s.analysis?.status || "Awaiting model guidance";
  const g = s.guidance;
  $("roles").innerHTML =
    Object.entries(s.localAI?.roles || {})
      .map(
        ([role, summary]) =>
          "<p><b>" + esc(role) + "</b> · " + esc(summary) + "</p>",
      )
      .join("") ||
    "Awaiting local review. The desktop skips generation when resources or weather evidence are insufficient.";
  if (s.localAI?.evidence) {
    const e = s.localAI.evidence;
    $("roles").innerHTML += "<p>Evidence · NWS run " + esc(e.run) +
      " · model guidance " + esc(fmt(e.guidance)) + " · road check " + esc(fmt(e.roads)) +
      " · research " + esc(fmt(e.research)) + "</p>";
  }
  if (s.localAI?.text)
    $("analysis").textContent +=
      "\n\nLocal AI · " +
      s.localAI.model +
      " · " +
      fmt(s.localAI.stamp) +
      " · " +
      s.localAI.text;
  const comparison = snowComparison((g?.rows || []).map(r => ({
    ...r, snow: r.mean, checked: g.checked,
  })));
  $("guidance").innerHTML = !g?.rows
    ? esc(g?.error || "Waiting for forecasts")
    : "<p>" +
      esc(g.day) +
      " · Checked " +
      fmt(g.checked) +
      " CT · " +
      esc(comparison.summary) + (comparison.count ? " · " + esc(comparison.range) : "") +
      '</p><div style="overflow:auto"><table><thead><tr><th>Model</th>' +
      d.locations.map((l) => "<th>" + esc(l[0]) + "</th>").join("") +
      "<th>Mean</th></tr></thead><tbody>" +
      g.rows
        .map(
          (r) =>
            "<tr><td>" +
            esc(modelName(r.name)) +
            "</td>" +
            (r.error
              ? '<td colspan="5">' + esc(r.error) + "</td>"
              : r.sites
                  .map(
                    (v) =>
                      "<td>" + esc(v.snow) + "″ · " + esc(v.low) + "°</td>",
                  )
                  .join("") +
                "<td><b>" +
                esc(r.mean) +
                "″</b></td>") +
            "</tr>",
        )
        .join("") +
      "</tbody></table></div>";
  $("regional").innerHTML =
    (s.regional?.districts || [])
      .map(
        (x) =>
          '<div class="hour"><b>' +
          esc(x.name) +
          "</b>" +
          esc(x.report || x.status) +
          "</div>",
      )
      .join("") || "Awaiting reports";
  updateAlerts(s);
  const feeds = (m?.sources || []).filter(
    (source) => !source.manual && source.state !== "not configured",
  );
  const responding = feeds.filter(
    (source) =>
      source.checked === m?.checked && source.lastSuccess === source.checked,
  ).length;
  const checkedLabel = m?.checked
    ? "Last checked " + fmt(m.checked) + " CT"
    : "No recent feed check";
  const coverageLabel = feeds.length
    ? responding + " of " + feeds.length + " automated feeds responded"
    : "No automated feed configured";
  const unavailable =
    !m?.checked ||
    m.error ||
    Date.now() - Date.parse(m.checked) > 600000 ||
    responding === 0;
  const targetDay = schoolDayLabel(f?.targetDate);
  const reports = (m?.sources || []).filter(source=>feeds.includes(source)||source.key==="district-mail").flatMap((source) =>
    (source.reports || []).map((report) => ({
      ...report,
      provider: report.provider || source.name,
    })),
  );
  const targetReports = reports.filter((report) => report.date === f?.targetDate);
  const undatedReports = reports.filter((report) => !report.date);
  const otherDateReports = reports.filter(
    (report) => report.date && report.date !== f?.targetDate,
  );
  const priorDecision =
    s.todayDecision?.targetDate && s.todayDecision.targetDate < f?.targetDate
      ? s.todayDecision
      : null;
  let watchTone = "checked";
  let watchLabel = "FEEDS CHECKED";
  let watchTitle = "No notice found for " + targetDay;
  let watchDetail =
    "No district-wide notice was found in the feeds that responded. This does not confirm that FHSD is open.";
  if (s.outcome) {
    watchTone = "outcome";
    watchLabel = "OUTCOME RECORDED";
    watchTitle = "Recorded: " + s.outcome.outcome;
    watchDetail = String(
      s.outcome.source || "Saved in the local decision log.",
    ).slice(0, 220);
  } else if (unavailable && !targetReports.length) {
    watchTone = "unavailable";
    watchLabel = "LIVE CHECK UNAVAILABLE";
    watchTitle = "No current closure confirmation";
    watchDetail =
      "The alert feeds could not be checked. That does not mean school is open.";
  } else if (targetReports.length) {
    watchTone = "report";
    watchLabel = "UNCONFIRMED REPORT";
    watchTitle = "Possible notice for " + targetDay;
    const reportText = targetReports
      .map((report) =>
        [report.provider, report.status, report.text].filter(Boolean).join(" · "),
      )
      .join(" / ")
      .replace(/\s+/g, " ");
    watchDetail =
      reportText.slice(0, 190) +
      (reportText.length > 190 ? "…" : "") +
      " Verify with FHSD before treating it as official.";
  } else if (undatedReports.length) {
    watchTone = "report";
    watchLabel = "DATE NOT VERIFIED";
    watchTitle = "A closure report has no school date";
    const reportText = undatedReports
      .map((report) =>
        [report.provider, report.status, report.text].filter(Boolean).join(" · "),
      )
      .join(" / ")
      .replace(/\s+/g, " ");
    watchDetail =
      reportText.slice(0, 145) +
      (reportText.length > 145 ? "…" : "") +
      " It may not apply to " +
      targetDay +
      (priorDecision
        ? ". The previous school day's decision is shown above."
        : ". Verify the school date with FHSD.");
  } else if (priorDecision) {
    const previousOutcome =
      priorDecision.outcome === "AMI"
        ? "AMI day"
        : priorDecision.outcome === "Closed"
          ? "school closure"
          : priorDecision.outcome;
    const previousPrefix =
      priorDecision.verified === false ? "A report about " : "The official ";
    watchTone = responding < feeds.length ? "partial" : "checked";
    watchLabel =
      responding < feeds.length
        ? "PARTIAL FEED CHECK"
        : "WATCHING " + targetDay.toUpperCase();
    watchTitle = "No notice found for " + targetDay;
    watchDetail =
      previousPrefix +
      previousOutcome +
      " for " +
      schoolDayLabel(priorDecision.targetDate) +
      " is shown above. No notice for " +
      targetDay +
      " was found; that does not confirm school is open.";
  } else if (otherDateReports.length) {
    watchTone = "report";
    watchLabel = "OTHER-DATE REPORT";
    watchTitle = "No notice matches " + targetDay;
    watchDetail =
      "The latest dated report is for " +
      schoolDayLabel(otherDateReports[0].date) +
      ". It does not confirm a closure for " +
      targetDay +
      ". Verify with FHSD.";
  } else if (responding < feeds.length) {
    watchTone = "partial";
    watchLabel = "PARTIAL FEED CHECK";
    watchDetail =
      "No notice for " +
      targetDay +
      " appeared in the feeds that replied. A missing listing does not confirm that FHSD is open.";
  }
  const monitor = $("monitor");
  monitor.className = "district-watch watch-" + watchTone;
  monitor.innerHTML =
    '<div class="watch-top"><span class="watch-badge">' +
    esc(watchLabel) +
    '</span><span class="watch-checked">' +
    esc(checkedLabel) +
    '</span></div><h3 class="watch-title">' +
    esc(watchTitle) +
    '</h3><p class="watch-detail">' +
    esc(watchDetail) +
    '</p><div class="watch-bottom"><span class="watch-coverage">' +
    esc(coverageLabel) +
    '</span><a class="watch-link" target="_blank" rel="noopener" href="' +
    safe(d.official) +
    '">Official FHSD updates ↗</a></div>';
  $("sources").innerHTML =
    (m?.sources || [])
      .map(
        (x) =>
          '<div class="hour"><a href="' +
          safe(x.url) +
          '" target="_blank">' +
          esc(x.name) +
          "</a><span>" +
          esc(x.error || x.state || "Checked") +
          "</span></div>" +
          (x.reports || [])
            .map(
              (v) =>
                '<p><a href="' +
                safe(v.url) +
                '" target="_blank">' +
                esc(v.date) +
                " · " +
                esc(v.status) +
                "</a> " +
                esc(v.text) +
                "</p>",
            )
            .join(""),
      )
      .join("") || "Checking sources…";
  const roads = s.roads;
  const mapped = ruralMap(roads?.arcgis?.winter);
  const mapNotice = mapped.length ? "MoDOT map checked " + fmt(roads.arcgis.winter.checkedAt) +
    " CT · Worst nearby condition within 5 miles · " +
    mapped.map(a => a.name + " " + a.worstCondition).join(" · ") +
    ". The map has no observation time for each road." : "";
  $("roadDetail").innerHTML =
    "<p>" + esc(roads?.checked ? "MoDOT checked " + fmt(roads.checked) + " CT. " : "") +
    "Reports older than two hours stay out of the road estimate.</p>" +
    (roads?.segments || []).map(x => {
      const report = roadReport(x);
      return '<div class="hour"><b>' + esc(x.name) + '</b><span>' +
        esc(report.label) + (report.age ? " · " + esc(fmt(x.observedAt)) + " CT · " + esc(report.age) : "") +
        '</span></div><span class="muted">' + esc(x.corridorCategory || "MoDOT corridor") +
        " · " + esc(x.location) + "</span>";
    }).join("") +
    "<p>" +
    esc(
      roads?.error ||
        (f.shadow
          ? "Road scenario " + f.shadow.probability + "% · shadow only"
          : "Awaiting current reports. Weather-only headline."),
    ) +
    '</p><a target="_blank" href="https://traveler.modot.org/tisreport">MoDOT report ↗</a>';
  $("calendar").textContent =
    (s.calendar?.verified
      ? "District calendar"
      : "Weekday fallback • calendar unverified") +
    " · " +
    (s.calendar?.warning || s.calendar?.target?.reason || "Central time") +
    (f.leadership
      ? " · Superintendent " +
        f.leadership.superintendent +
        " since " +
        f.leadership.start +
        " · historical analysis only"
      : "");
  $("routes").innerHTML =
    (f.areas || [])
      .filter((a) => a.rural)
      .map(
        (a) =>
          `<div class="hour"><b>${esc(a.name)}</b> ${a.low}°F low · ${a.amounts[2]}" by 9 AM <b>${a.risk >= 65 ? "High" : a.risk >= 25 ? "Elevated" : "Low"}</b></div>`,
      )
      .join("") +
    `<p>${esc(d.routes)} · weather proxies</p><p>MoDOT · ${roads?.freshCount ? esc(roads.worst) + " (" + roads.freshCount + " current)" : "no observations in the last two hours"}</p>${mapNotice ? "<p>" + esc(mapNotice) + "</p>" : ""}<a href="https://traveler.modot.org/map/" target="_blank">MoDOT roads ↗</a> <a href="https://sccmo.org/SnowRouteMap" target="_blank">County plows ↗</a>`;
  $("review").innerHTML = !f.scenarios
    ? "Withheld · " + esc(f.reason)
    : `<p>${esc(f.counter)} Reducing non-rural risk by 35% and excluding rural points gives <b>${f.challenge}%</b>. Road treatment is unverified.</p>${f.scenarios.map((r) => `<div class="hour">${r.name}<b>${r.weight}% weight × ${r.closure}% conditional</b></div>`).join("")}<p>Estimated snow since midnight, inches · prorated NWS intervals</p><table><tr><th>Point</th><th>3:30 AM</th><th>5 AM</th><th>9 AM</th><th>4 PM</th></tr>${f.areas.map((a) => `<tr><td><a href="${esc(a.grid)}" target="_blank">${esc(a.name)}</a>${a.ice ? " · ice signal" : ""}</td>${a.amounts.map((v) => "<td>" + esc(v) + "</td>").join("")}</tr>`).join("")}</table>`;
  if (f.review)
    $("review").innerHTML +=
      "<details><summary>Stress tests · " +
      f.review.min +
      "–" +
      f.review.max +
      "%" +
      (f.review.sensitive ? " · sensitive" : "") +
      "</summary>" +
      Object.entries(f.review.trials)
        .map(
          ([name, v]) =>
            '<div class="hour">' + esc(name) + "<b>" + esc(v) + "%</b></div>",
        )
        .join("") +
      "</details>";
  if (!$("day").value) $("date").value = f.targetDate;
  if (!$("day").value) $("day").value = f.targetDate;
  void refreshRadar();
}
function safe(url) {
  return /^https:\/\//.test(url) ? esc(url) : "#";
}
let last,
  request = 0;
const cacheKey = "snowday:3.3:" + location.host + ":fhsd";
function headline(f, outcome) {
  const valid = Number.isFinite(f.probability);
  const label = f.status || "Waiting";
  const delta = Number.isFinite(f.delta)
    ? f.delta === 0
      ? "Unchanged"
      : (f.delta > 0 ? "+" : "") + f.delta + " pts"
    : "Baseline";
  const badge =
    '<span class="badge ' +
    (label === "Live" ? "good" : "") +
    '">' +
    esc(label) +
    "</span>";
  $("prediction").innerHTML = valid
    ? '<div class="score"><strong>' +
      f.probability +
      "%</strong><div>" +
      badge +
      " " +
      esc(delta) +
      "<br>No in-person instruction (AMI or full closure) · experimental<br>Scenario sensitivity " +
      (f.review
        ? esc(f.review.min) + "–" + esc(f.review.max) + "%"
        : "unavailable") +
      " · weather rules<br>Weaker storm " +
      esc(f.challenge) +
      '%</div></div><div class="stamp">' +
      (outcome ? "Pre-decision" : "Forecast") +
      " · " +
      fmt(f.runAt) +
      ' CT · <span id="age"></span></div>'
    : badge;
  if (valid) {
    const trial = (v) => Number.isFinite(v) ? esc(v) + "%" : "unavailable";
    const warning = ["Live", "Partial"].includes(label) && f.review?.windowWarning;
    $("prediction").innerHTML +=
      '<div class="' + (warning ? "alert" : "muted") + '">Trials · Evening + morning ' +
      trial(f.stormTotalTrial) + " · Through 4 PM " + trial(f.schoolDayTrial) + "</div>";
  }
  if (valid && f.featureAudit) {
    const a = f.featureAudit;
    const pointRows = (a.areaInputs || [])
      .map(
        (point) =>
          "<tr><td>" +
          esc(point.name) +
          (point.rural ? " · rural proxy" : "") +
          "</td><td>" +
          esc(point.snowBy9Am) +
          '″</td><td>' +
          esc(point.lowF) +
          "°F</td><td>" +
          (point.ice ? "Ice wording" : "—") +
          "</td><td>" +
          esc(point.exposureRisk) +
          "%</td><td>" +
          fmt(point.retrievedAt) +
          "</td></tr>",
      )
      .join("");
    $("prediction").innerHTML +=
      '<div class="driver-summary"><b>What drives this estimate</b><span>NWS through 9 AM · ' +
      esc(a.snowfallBy9AmMean) +
      '″ average snow · ' +
      esc(a.ruralSnowfallBy9AmMax) +
      '″ max rural-point snow · ' +
      esc(a.lowestForecastTemperatureF) +
      "°F lowest point temperature · " +
      (a.iceSignalPoints?.length || 0) +
      " ice signals</span><details><summary>Open the input and source trace</summary><p>Rule: " +
      esc(a.algorithm) +
      ". Rural adjustment changes the risk score by " +
      esc(a.ruralRuleEffect?.scorePoints) +
      " points; estimated probability without that rule is " +
      esc(a.ruralRuleEffect?.probabilityWithoutRuralRule) +
      '%.</p><div class="scroll"><table><thead><tr><th>Forecast point</th><th>Snow by 9 AM</th><th>Lowest forecast temperature</th><th>Ice flag</th><th>Point risk</th><th>Retrieved</th></tr></thead><tbody>' +
      pointRows +
      "</tbody></table></div><p>Context only; these inputs do not change this percentage: " +
      (a.contextOnly || []).map(esc).join(" · ") +
      ".</p></details></div>";
  }
  if (label === "Live" && !outcome && f.provisional) {
    const p = f.provisional;
    const names = { evening:"Evening snow", dismissal:"Snow through dismissal",
      cold:"Low of 0°F or below", recovery:"Prior disruption and freezing temperatures", roads:"Snow-covered or closed road" };
    const drivers = Object.entries(p.effects).filter(([,v]) => v > 0).map(([k]) => names[k]);
    const gaps = ["evening","dismissal"].filter(k => p.effects[k] == null).map(k => names[k]);
    if (!p.road.count) gaps.push("Fresh road reports");
    $("prediction").innerHTML += '<div class="driver-summary" id="provisional"><b>Provisional model · ' +
      esc(p.probability) + '% · testing only</b><span>' +
      esc(drivers.join(" · ") || "No added risk from available signals") +
      '</span><span>4°F warmer without road or recovery effects · ' + esc(p.challenge) + '%' +
      (gaps.length ? '<br>Unavailable · ' + esc(gaps.join(", ")) : "") + '</span></div>';
  }
  if (f.shadow)
    $("prediction").innerHTML +=
      '<div class="muted">Road-adjusted trial · ' +
      esc(f.shadow.probability) +
      "% · unvalidated</div>";
  updateAge(f.runAt);
  if (f.reason)
    $("prediction").innerHTML +=
      '<div class="alert">' + esc(f.reason) + "</div>";
  if (f.changes?.length)
    $("prediction").innerHTML +=
      '<div class="muted">' + f.changes.map(esc).join(" · ") + "</div>";
  const series = f.trend || [];
  $("trend").innerHTML = series.length
    ? '<div class="bars">' +
      series
        .map(
          (v) =>
            '<div title="' +
            esc(fmt(v.time)) +
            '"><span>' +
            esc(v.probability) +
            '%</span><i style="height:' +
            Math.min(100, Math.max(1, Number(v.probability))) +
            'px"></i></div>',
        )
        .join("") +
      "</div><p>" +
      fmt(series[0].time) +
      " — " +
      fmt(series.at(-1).time) +
      " · last " +
      series.length +
      " publications for " +
      esc(f.targetDate) +
      "</p>"
    : "No accepted forecasts yet.";
}
function updateAge(t) {
  if (!$("age") || !t) return;
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(t)) / 60000));
  $("age").textContent =
    min === 0 ? "just published" : min + " min since publication";
}
setInterval(() => updateAge(last?.forecast?.runAt), 15000);
setInterval(updateBriefClock, 60000);
let researchReport;
function showHistoryNote(report = researchReport) {
  researchReport = report;
  const box = $("history-note");
  const match = report?.matches?.[0];
  const visible = match && String(report.revision) === $("prediction").dataset.revision;
  box.hidden = !visible;
  if (visible) {
    box.textContent = "Compare past storms → " + match.day + " · " + match.status +
      " · weather similarity " + match.score + "/100";
  }
}
$("history-note").onclick = () => {
  document.querySelector('[data-panel="patterns"]').click();
  $("lab").scrollIntoView();
};
function offline(message) {
  $("prediction").dataset.revision = "";
  showHistoryNote(null);
  displayWeather(null);
  $("local-station").textContent = "Weather offline";
  let savedDecision = last?.todayDecision;
  try {
    if (!savedDecision)
      savedDecision = JSON.parse(localStorage.getItem("snowday:last-decision"));
  } catch {}
  decisionBanner(savedDecision);
  let f = last?.forecast;
  try {
    if (!last) f = JSON.parse(localStorage.getItem(cacheKey));
  } catch {}
  if (f && Number.isFinite(f.probability)) {
    $("target").textContent = "Last saved forecast • " + f.targetDate;
    headline(
      {
        ...f,
        status: "Offline",
        reason: "Last saved estimate • no live updates",
        shadow: null,
      },
      last?.outcome,
    );
  }
  for (const id of [
    "monitor",
    "signals",
    "regional",
    "briefing",
    "analysis",
    "roles",
    "guidance",
    "brief-content",
    "routes",
    "weather",
    "review",
    "roadDetail",
    "sources",
    "afd",
  ])
    $(id).textContent = "Offline • updates paused";
  $("brief-clock").textContent = "Offline · decision timing is not live";
  delete $("brief-clock").dataset.roadCheckAt;
  delete $("brief-clock").dataset.targetAt;
  $("status").textContent = message;
}
async function weather() {
  const seq = ++request;
  let s;
  try {
    const response = await fetch("/api/weather", {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    s = await response.json();
  } catch (e) {
    if (seq === request) offline("Connection interrupted • retrying");
    return;
  }
  if (seq !== request) return;
  last = s;
  try {
    if (
      s.district.name === "Francis Howell" &&
      Number.isFinite(s.forecast.probability)
    )
      localStorage.setItem(cacheKey, JSON.stringify(s.forecast));
    else localStorage.removeItem(cacheKey);
  } catch {}
  try {
    render(s);
  } catch (e) {
    console.error(e);
    $("status").textContent = "One dashboard panel could not load";
    return;
  }
  try {
    $("status").textContent =
      [
        ...new Set(
          s.points.flatMap((p) =>
            (p.alerts || [])
              .filter((a) => Date.parse(a.expires) > Date.now())
              .map((a) => a.event),
          ),
        ),
      ].join(" · ") +
      "  " +
      (s.refreshing ? "Refreshing… " : "") +
      (s.checkedAt
        ? "Weather checked " + fmt(s.checkedAt)
        : "Awaiting first check") +
      (s.errors.length
        ? " | Source errors: " +
          s.errors.map((x) => x.source + " " + x.error).join("; ")
        : "") +
      (s.storageError ? " · Storage error" : "");
    $("weather").innerHTML = s.district.locations
      .map((l) => l[0])
      .map((n) => {
        const p = s.points.find((x) => x.name === n);
        if (!p)
          return `<article><h2>${n}</h2><p>Feed unavailable</p></article>`;
        const { current, hours } = currentWeather(p);
        const stale =
          !current ||
          s.errors.some((e) => e.source === n);
        return `<article><h2>${esc(n)}</h2><small>${n === "St. Charles" ? "REGIONAL COMPARATOR · " : ""}${stale ? "STALE / LAST SUCCESS" : "NWS FORECAST"}</small><h2>${esc(current?.temperature)}°${esc(current?.temperatureUnit)}</h2><p>${esc(current?.shortForecast)}</p>${p.alerts === null ? '<p class="alert">Alerts unavailable</p>' : p.alerts.map((a) => `<p class="alert">${esc(a.event)} · ${fmt(a.sent)}</p>`).join("") || '<p class="muted">No active point alerts returned</p>'}${hours
          .slice(0, 8)
          .map(
            (h) =>
              `<div class="hour"><span>${fmt(h.startTime)}</span><span>${esc(h.temperature)}° · ${esc(h.probabilityOfPrecipitation?.value)}%</span></div>`,
          )
          .join(
            "",
          )}<p class="muted">${p.observation?.station ? esc(p.observation.station) + " · " + esc(p.observation.temperatureF) + "°F observed " + fmt(p.observation.observedAt) : "Station unavailable"}</p><p class="muted">${p.continuity?.retainedHours ? "Includes earlier snow forecast intervals" : ""}</p><p class="muted">Issued ${fmt(p.issuedAt)} · Retrieved ${fmt(p.retrievedAt)}</p><a href="${esc(p.source)}" target="_blank" rel="noopener">Source data ↗</a></article>`;
      })
      .join("");
    $("afd").innerHTML = s.discussion
      ? `<p class="muted">Product issued ${fmt(s.discussion.issuedAt)} · Retrieved ${fmt(s.discussion.retrievedAt)}${s.discussionError ? " · STALE" : ""}. Check individual section issue times.</p><pre>${esc(s.discussion.text)}</pre><a href="${esc(s.discussion.source)}" target="_blank" rel="noopener">Source ↗</a>`
      : "Discussion unavailable";
  } catch (e) {
    console.error(e);
    $("weather").textContent = "Weather details unavailable";
  }
}
async function ledger() {
  try {
    const a = await (await fetch("/api/ledger")).json();
    $("ledger").innerHTML =
      a
        .slice()
        .reverse()
        .map(
          (r) =>
            `<p>${esc(r.targetDate)} · ${fmt(r.runAt)} · <strong>${r.probabilityNoInPerson}% no in-person</strong> · ${esc(r.version)} · mild/local stress test ${esc(r.challenge)}%</p>`,
        )
        .join("") || "No saved forecasts.";
  } catch (e) {
    $("ledger").textContent = "Ledger unavailable";
  }
}
$("save").onclick = async () => {
  try {
    const rows = names.map((name, i) => ({
      name,
      weight: $("w" + i).value === "" ? null : Number($("w" + i).value),
      closure: $("c" + i).value === "" ? null : Number($("c" + i).value),
    }));
    const r = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: $("date").value,
        rows,
        rationale: $("rationale").value,
      }),
    });
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    $("message").textContent = "Saved forecast to local ledger.";
    await ledger();
  } catch (e) {
    $("message").textContent = e.message;
  }
};
$("refresh").onclick = async () => {
  try {
    await fetch("/api/refresh", { method: "POST" });
    await weather();
  } catch (e) {
    $("status").textContent = e.message;
  }
};
$("full").onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
async function checkServiceHealth() {
  const line = $("service-health");
  if (!line) return;
  try {
    const response = await fetch("/api/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    const health = await response.json();
    const warnings = [];
    if (health.storage?.writable === false) warnings.push("database write error");
    if (health.storage?.lowDisk) warnings.push("less than 5 GB disk space");
    const repairing = health.workflow?.jobs?.filter(x=>x.state==="retry").map(x=>x.task);
    if (repairing?.length) warnings.push("retry scheduled · "+repairing.join(", "));
    if (health.workflow?.problem) warnings.push("workflow log unavailable");
    const feeds = health.closureFeeds;
    if (feeds?.automatic && feeds.responding < feeds.automatic)
      warnings.push("closure feeds incomplete " + feeds.responding + "/" + feeds.automatic);
    if (feeds?.automatic && !feeds.officialWebsiteEverSucceeded)
      warnings.push("official website feed has never succeeded");
    if (health.forecast === "Stale") warnings.push("NWS forecast stale");
    else if (health.forecast === "Partial")
      warnings.push("partial NWS refresh; last-good grids retained");
    else if (health.weatherAgeMinutes === null) warnings.push("NWS forecast unavailable");
    if (health.weatherAgeMinutes !== null && health.weatherAgeMinutes >= 720)
      warnings.push("oldest NWS issue exceeds the 12-hour input limit");
    else if (health.weatherAgeMinutes !== null && health.weatherAgeMinutes >= 360)
      warnings.push("oldest NWS issue is over six hours old");
    if (health.tvListener?.configured && !health.tvListener.ready)
      warnings.push("TV home feed unavailable");
    const details = [
      "Backend running",
      health.storage?.journal ? "SQLite "+health.storage.journal.toUpperCase()+" · log "+(health.storage.walBytes/1048576).toFixed(1)+" MB" : "",
      ...["backup","archive"].map(task=>{
        const job=health.workflow?.jobs?.find(j=>j.task===task);
        return task+" · "+(job?.state||"waiting")+(job?.finished?" "+fmt(job.finished):"");
      }),
      "database " + (health.storage?.databaseBytes == null ? "local" : (health.storage.databaseBytes / 1048576).toFixed(0) + " MB"),
      health.weatherAgeMinutes == null
        ? "NWS waiting"
        : "NWS " + health.weatherAgeMinutes + "m old" + (health.forecast ? " · " + health.forecast : ""),
      health.tvListener?.configured
        ? "TV link " + (health.tvListener.ready ? "ready" : "waiting")
        : "TV link not configured",
      health.storage?.diskFreeBytes == null
        ? "disk space unknown"
        : "disk " + (health.storage.diskFreeBytes / 1073741824).toFixed(0) + " GB free",
    ];
    line.classList.toggle("degraded", warnings.length > 0);
    document.querySelector(".diagnostics summary").textContent = warnings.length ? "System status · " + warnings.length + " alerts" : "System status · Healthy";
    line.textContent = warnings.length
      ? details.join(" · ") + " · CHECK: " + warnings.join("; ")
      : details.join(" · ") + " · System healthy";
  } catch {
    document.querySelector(".diagnostics summary").textContent = "System status · Unavailable";
    line.classList.add("degraded");
    line.textContent = "Backend health check unavailable; live updates may be interrupted.";
  }
}
weather();
refreshRoadMap();
checkServiceHealth();
setInterval(checkServiceHealth, 60000);
setInterval(refreshRoadMap, 60000);
ledger();
let connected = false;
const stream = new EventSource("/api/events");
import("./lab.mjs")
    .then(({ mountResearch }) => mountResearch(stream, showHistoryNote))
    .catch(() => ($("lab-health").textContent = "Research offline"));
stream.onmessage = () => {
  connected = true;
  weather();
};
stream.onerror = () => {
  connected = false;
  if (!last) void weather();
};
setInterval(() => {
  if (!connected) weather();
}, 10000);
setInterval(weather, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    weather();
    refreshRoadMap();
  }
});
window.addEventListener("online", weather);
window.addEventListener("offline", () => offline("Network offline"));
function loadArchive() {
  fetch("/api/archive")
    .then((r) => r.json())
    .then((a) => {
      $("calibration").innerHTML =
        '<p>The live estimate uses NWS weather. See <a href="#lab" id="case-link">Past storms</a> for local comparisons. Only forecasts made before a verified first notice qualify for accuracy testing.</p><details><summary>Forecast testing by time and source</summary>' +
        (a.calibration || [])
          .map(
            (c) =>
              '<div class="hour"><b>' +
              esc(c.horizon) +
              " CT · " +
              (c.mode === "live-v2" ? "Recorded" : "Reconstructed") +
              "</b><span>" +
              c.matched +
              " matched · " +
              c.eligible +
              " eligible · " +
              c.tested +
              " held out</span><span>" +
              (c.tested
                ? "Brier " +
                  c.baseline.toFixed(3) +
                  " → " +
                  c.adjusted.toFixed(3)
                : c.eligible ? "Awaiting a later winter for testing" : c.matched ? "First notice time needs review" : "No paired forecasts") +
              "</span></div>",
          )
          .join("") +
        '</details><p>Target: weather-related AMI or full closure versus confirmed open, delayed start, or early release. Repeated cutoffs from one storm are grouped as one event. Missing or unverified earliest-notice times are excluded.</p>' +
        (a.featureCoverage
          ? '<div class="hour"><b>As-of features at 3 PM / 9 PM / 4:30 AM</b><span>' +
            [
              ["NWS weather", a.featureCoverage.weather],
              ["Evening + morning", a.featureCoverage.stormWindow],
              ["Through dismissal", a.featureCoverage.throughDismissal],
              ["Multi-model", a.featureCoverage.multipleModels],
              ["Station", a.featureCoverage.stationObservations],
              ["Road", a.featureCoverage.roads],
              ["Official neighbors", a.featureCoverage.officialNeighbors],
            ]
              .map(
                ([name, row]) =>
                  esc(name) +
                  " " +
                  (row?.targetDates || 0) +
                  " dates / " +
                  (row?.independentEvents || 0) +
                  " events",
              )
              .join(" · ") +
            "</span></div><p>Strict training set: " +
            (a.featureCoverage.strictEligible?.independentEvents || 0) +
            " independent events with cross-channel verified timing. Promotion gate: " +
            (a.promotionGate?.minimumIndependentEvents || 30) +
            " events, at least " +
            (a.promotionGate?.minimumEventsPerClass || 10) +
            " per class and two improving held-out winters. Automatic promotion is disabled.</p>"
          : "") +
        "<p>MoDOT, other snow forecasts, station observations, social notices and neighboring listings are shadow or context inputs. The live percentage uses the NWS-only rule score.</p><details><summary>9 PM evidence audit</summary>" +
        (a.audit || [])
          .map(
            (r) =>
              '<div class="hour">' +
              esc(r.day) +
              " · " +
              (Number.isFinite(r.v2)
                ? Math.round(r.v2 * 100) + "% replay"
                : "No replay") +
              " · " +
              esc(r.reason || "Eligible") +
              "</div>",
          )
          .join("") +
        "</details>";
      $("case-link").onclick = () => document.querySelector('[data-panel="patterns"]').click();
      $("archive").textContent =
        "Archive · " +
        a.schoolDays +
        " school days · " +
        a.verified +
        " verified (" + (a.openDays ?? 0) + " open) · " +
        a.eligible +
        " eligible replays · " +
        a.forecasts +
        " forecast records · " +
        a.observations +
        " station reports · " +
        a.reason;
      if (a.horizonEligibility)
        $("archive").textContent +=
          " · Eligible cutoffs: " +
          ["15:00", "21:00", "04:30"]
            .map((horizon) => {
              const row = a.horizonEligibility[horizon];
              return horizon + " " + (row?.eligibleCutoffs || 0) + "/" + (row?.scheduledCutoffs || 0);
            })
            .join(", ");
      $("archiveDays").innerHTML = (a.outcomes || [])
        .map(
          (r) =>
            `<div class="hour"><b>${esc(r.day)} · ${esc(r.status)}</b> <span>${esc(r.leadership?.superintendent || "Unknown leadership")}</span> <span>${r.announcedAt ? fmt(r.announcedAt) : "Announcement time unknown"}</span> ${/^https:\/\//.test(r.source) ? '<a target="_blank" href="' + safe(r.source) + '">Evidence ↗</a>' : esc(r.source)}</div>${r.scope ? '<p class="muted">' + esc(r.scope) + "</p>" : ""}`,
        )
        .join("");
    })
    .catch(() => ($("archive").textContent = "Archive unavailable"));
}
loadArchive();
$("archive")
  .closest("details")
  .addEventListener("toggle", (e) => {
    if (e.target.open) loadArchive();
  });

async function history() {
  fetch("/api/reports")
    .then((r) => r.json())
    .then((rows) => {
      $("reports").innerHTML =
        rows
          .map((r) => "<p>" + esc(r.day) + " · " + esc(r.summary) + "</p>")
          .join("") || "No recorded decisions yet.";
    })
    .catch(() => ($("reports").textContent = "Reports unavailable"));
  try {
    const rows = await (await fetch("/api/history")).json();
    $("history").innerHTML =
      rows
        .map(
          (r) =>
            `<p>${fmt(r.time)} · ${esc(r.day || "Listing")} · ${esc(r.outcome || r.report || r.probability + "% closure or AMI")} ${esc(r.source || "")}</p>`,
        )
        .join("") || "No records yet.";
  } catch {
    $("history").textContent = "History unavailable";
  }
}
$("decision").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await fetch("/api/outcome", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetDate: $("day").value,
        outcome: $("outcome").value,
        attendanceConfirmed: $("attendanceConfirmed").checked,
        source: $("source").value,
        announcedAt: $("announced").value
          ? new Date($("announced").value).toISOString()
          : null,
        announcementTimeVerified: $("announcementTimeVerified").checked,
        announcementChannels: [
          ...document.querySelectorAll('input[name="announcementChannel"]:checked'),
        ].map((input) => input.value),
        weather: $("cause").value ? $("cause").value === "yes" : null,
      }),
    });
    if (!r.ok) throw Error((await r.json()).error);
    const saved = await r.json();
    $("attendanceConfirmed").checked = false;
    $("result").textContent = saved.verified
      ? "Official decision saved with verified announcement timing."
      : saved.attendanceConfirmed ? "Past attendance saved for review. Unknown timing remains excluded from forecast scoring."
      : "Recorded by operator. This entry is excluded from verified model outcomes and will not trigger a school-date handoff.";
    await Promise.all([weather(), history()]);
  } catch (e) {
    $("result").textContent = e.message;
  }
};
history();
setInterval(history, 60000);
fetch("/api/coverage")
    .then((r) => r.json())
    .then(({ features }) => {
      const [district, ...sites] = features;
      const coords = ([x, y]) => [(x + 91) * 980, 350 - (y - 38.59) * 1250];
      const boundary = district.geometry.coordinates[0]
        .map((p) => coords(p).join(","))
        .join(" ");
      $("coverage").innerHTML =
        '<svg role="img" aria-label="Generalized FHSD outline and forecast points" viewBox="0 0 580 370" width="100%"><polygon points="' +
        boundary +
        '" fill="#194658" stroke="#6fd4d4" stroke-width="2"/>' +
        sites
          .map((site) => {
            const [x, y] = coords(site.geometry.coordinates);
            const label = site.properties.name;
            const color = site.properties.inGeneralizedDistrict
              ? "#8ee4e3"
              : "#ffce80";
            return (
              '<circle cx="' +
              x +
              '" cy="' +
              y +
              '" r="6" fill="' +
              color +
              '"/><text x="' +
              x +
              '" y="' +
              (y - 14) +
              '" text-anchor="middle" font-size="16" fill="white">' +
              esc(label) +
              "</text>"
            );
          })
          .join("") +
        "</svg>";
    })
    .catch(() => ($("coverage").textContent = "Coverage unavailable"));
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/worker.js").catch(() => {});

let priorAlert;
function updateAlerts(s) {
  const current = {
    day: s.forecast.targetDate,
    p: s.forecast.status === "Live" ? s.forecast.probability : null,
    outcome: s.outcome?.outcome,
    report: s.monitor?.report,
    road: s.roads?.worst,
    warning: s.points.some((x) =>
      x.alerts?.some((a) =>
        /winter storm warning|blizzard warning/i.test(a.event),
      ),
    ),
  };
  const old = priorAlert;
  priorAlert = current;
  if (!old || old.day !== current.day) return;
  const changes = [];
  if (current.outcome && current.outcome !== old.outcome)
    changes.push("Recorded decision · " + current.outcome);
  if (current.report && old.report !== current.report)
    changes.push("New unconfirmed listing · verify with district");
  if (current.warning && !old.warning) changes.push("Winter warning");
  if (
    current.road !== old.road &&
    ["covered", "partly covered"].includes(current.road)
  )
    changes.push("MoDOT · " + current.road);
  if (
    [current.p, old.p].every(Number.isFinite) &&
    (Math.abs(current.p - old.p) >= 10 ||
      [50, 75, 90].some((x) => old.p < x && current.p >= x))
  )
    changes.push("No-in-person estimate " + current.p + "%");
  if (
    changes.length &&
    window.Notification?.permission === "granted" &&
    localStorage.getItem("alerts") === "on"
  ) {
    const body = changes.join(" · ");
    navigator.serviceWorker.ready
      .then((r) =>
        r.showNotification("SnowDay Intel · " + current.day, {
          body,
          tag: "snowday",
        }),
      )
      .catch(() => {});
  }
}
{
  const button = $("alerts");
  const syncButton = () =>
    (button.textContent =
      localStorage.getItem("alerts") === "on"
        ? "Disable browser alerts"
        : "Enable browser alerts");
  syncButton();
  button.onclick = async () => {
    if (!window.Notification || !navigator.serviceWorker) {
      $("alertState").textContent = "Notifications unavailable in this browser";
      return;
    }
    const enabled =
      localStorage.getItem("alerts") !== "on" &&
      (await Notification.requestPermission()) === "granted";
    localStorage.setItem("alerts", enabled ? "on" : "off");
    $("alertState").textContent = enabled
      ? "Alerts enabled while this tab is open"
      : "Alerts off";
    syncButton();
  };
}
