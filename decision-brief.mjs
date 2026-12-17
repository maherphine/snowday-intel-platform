const instantAt = (date, clock, timeZone) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(date || "") || !/^\d\d:\d\d$/.test(clock || ""))
    return NaN;
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = clock.split(":").map(Number);
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let guess = desired;
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(guess)
      .reduce((out, part) => {
        if (part.type !== "literal") out[part.type] = part.value;
        return out;
      }, {});
    const represented = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
    );
    guess += desired - represented;
  }
  return guess;
};

const conditionRank = new Map([
  ["clear", 0],
  ["mostly clear", 1],
  ["partly covered", 2],
  ["covered", 3],
  ["closed", 4],
]);

const localTime = (stamp, timeZone) =>
  Number.isFinite(Date.parse(stamp))
    ? new Date(stamp).toLocaleString("en-US", {
        timeZone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : null;

const clockLabel = (clock) => {
  const [hour, minute] = clock.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};

function timing(targetDate, district, now) {
  const rules = district.decisionSupport;
  if (!rules?.roadCheckStart || !rules?.decisionTarget)
    return {
      phase: "not-configured",
      label: "Decision timetable not configured",
      detail: "Use this district’s published decision procedures.",
      roadCheckAt: null,
      targetAt: null,
      minutesToTarget: null,
    };
  const timeLabel = rules.timeLabel || "local";
  const roadCheckLabel = "around " + clockLabel(rules.roadCheckStart) + " " + timeLabel;
  const decisionTargetLabel = clockLabel(rules.decisionTarget) + " " + timeLabel;
  const roadCheckAt = instantAt(targetDate, rules.roadCheckStart, district.zone);
  const targetAt = instantAt(targetDate, rules.decisionTarget, district.zone);
  const minutesToTarget = Number.isFinite(targetAt)
    ? Math.ceil((targetAt - now) / 60000)
    : null;
  if (now < roadCheckAt)
    return {
      phase: "planning",
      label: "Planning window",
      detail: `${Math.max(0, Math.ceil((roadCheckAt - now) / 60000))} min until the road-review time (${roadCheckLabel}); published decision target ${decisionTargetLabel}.`,
      roadCheckAt: new Date(roadCheckAt).toISOString(),
      targetAt: new Date(targetAt).toISOString(),
      minutesToTarget,
      roadCheckLabel,
      decisionTargetLabel,
      timeLabel,
    };
  if (now < targetAt)
    return {
      phase: "review",
      label: "Early-morning review window",
      detail: `${Math.max(0, minutesToTarget)} min until the ${decisionTargetLabel} decision target. Changing conditions can delay a decision.`,
      roadCheckAt: new Date(roadCheckAt).toISOString(),
      targetAt: new Date(targetAt).toISOString(),
      minutesToTarget,
      roadCheckLabel,
      decisionTargetLabel,
      timeLabel,
    };
  return {
    phase: "target-passed",
    label: `${decisionTargetLabel} target time passed`,
    detail:
      "The target is an aim, not a deadline. Continue checking current conditions and official district updates.",
    roadCheckAt: new Date(roadCheckAt).toISOString(),
    targetAt: new Date(targetAt).toISOString(),
    minutesToTarget,
    roadCheckLabel,
    decisionTargetLabel,
    timeLabel,
  };
}

export function decisionBrief(state, now = Date.now()) {
  const forecast = state?.forecast || {};
  const district = state?.district || {};
  const timeZone = district.zone || "America/Chicago";
  const targetDate = forecast.targetDate || null;
  const areas = Array.isArray(forecast.areas) ? forecast.areas : [];
  const weatherIssueTimes = (state.points || [])
    .flatMap((point) => [point.issuedAt, point.gridAt])
    .map(Date.parse)
    .filter(Number.isFinite);
  const oldestWeatherIssueAt = weatherIssueTimes.length
    ? new Date(Math.min(...weatherIssueTimes)).toISOString()
    : null;
  const oldestWeatherAgeMinutes = oldestWeatherIssueAt
    ? Math.max(0, Math.round((now - Date.parse(oldestWeatherIssueAt)) / 60000))
    : null;
  const ruralAreas = areas.filter((area) => area.rural);
  const windows = [
    { label: "3:30 AM", index: 0 },
    { label: "5:00 AM", index: 1 },
    { label: "9:00 AM", index: 2 },
    { label: "4:00 PM", index: 3 },
  ].map(({ label, index }) => ({
    label,
    sites: ruralAreas.map((area) => ({
      name: area.name,
      snowInches: Number.isFinite(area.amounts?.[index])
        ? area.amounts[index]
        : null,
      lowF: Number.isFinite(area.low) ? area.low : null,
      icePossible: Boolean(area.ice || (index === 3 && area.dismissal?.ice)),
    })),
  }));
  const districtCalendar = state.calendar?.target;
  const guidance =
    state.guidance?.day === targetDate && Array.isArray(state.guidance.rows)
      ? state.guidance.rows
          .filter((row) => !row.error && Number.isFinite(row.mean))
          .map(({ name, mean }) => ({ name, mean }))
      : [];
  const means = guidance.map((row) => row.mean);
  const roadReports = (state.roads?.segments || [])
    .filter(
      (road) =>
        !road.stale &&
        conditionRank.has(road.condition) &&
        Date.parse(road.observedAt) <= now &&
        Date.parse(road.expiresAt) > now,
    )
    .sort(
      (a, b) => conditionRank.get(b.condition) - conditionRank.get(a.condition),
    )
    .map((road) => ({
      name: road.name,
      condition: road.condition,
      location: road.location,
      observedAt: road.observedAt,
      observedLabel: localTime(road.observedAt, timeZone),
    }));
  const arcgis = state.roads?.arcgis || {};
  const winter = arcgis.winter || null;
  const winterAreas = !winter?.stale && !winter?.error
    ? (winter?.areas || []).map((area) => ({
        name: area.name,
        radiusMiles: area.radiusMiles,
        segmentCount: area.segmentCount,
        counts: area.counts,
        nearest: area.nearest,
        worstCondition: area.worstCondition,
      }))
    : [];
  const workZones = arcgis.workZones || null;
  const activeWorkZones =
    !workZones?.stale && workZones?.targetDate === targetDate
      ? workZones.events || []
      : [];
  const review = [];

  const monitorSources = Array.isArray(state.monitor?.sources)
    ? state.monitor.sources
    : [];
  const automaticSources = monitorSources.filter((source) => !source.manual);
  const respondingFeeds = automaticSources.filter(
    (source) => !["unavailable", "not configured", "manual"].includes(source.state),
  );
  const officialWebsite = monitorSources.find((source) => source.key === "district");
  if (
    automaticSources.length &&
    respondingFeeds.length < Math.ceil(automaticSources.length / 2)
  )
    review.push({
      tone: "warning",
      text: `Closure monitoring is degraded: ${respondingFeeds.length} of ${automaticSources.length} automatic feeds responded. Feed failure does not mean school is open.`,
    });
  if (officialWebsite && !officialWebsite.lastSuccess)
    review.push({
      tone: "warning",
      text: "The official district website feed has never returned a successful check; confirm any closure directly with FHSD.",
    });

  if (!districtCalendar?.scheduled || !state.calendar?.verified)
    review.push({
      tone: "warning",
      text: "Confirm that the target date is an instructional day on the current district calendar.",
    });
  if (!forecast.areas?.length || forecast.status !== "Live")
    review.push({
      tone: "warning",
      text: forecast.reason
        ? `Forecast status: ${forecast.reason}`
        : `Forecast status: ${forecast.status || "waiting for evidence"}.`,
    });
  if (oldestWeatherAgeMinutes !== null && oldestWeatherAgeMinutes >= 12 * 60)
    review.push({
      tone: "warning",
      text: `The oldest NWS forecast/grid issue time is ${Math.round(oldestWeatherAgeMinutes / 60)} hours old; this exceeds the model's 12-hour input freshness limit.`,
    });
  else if (oldestWeatherAgeMinutes !== null && oldestWeatherAgeMinutes >= 6 * 60)
    review.push({
      tone: "info",
      text: `The oldest NWS forecast/grid issue time is ${Math.round(oldestWeatherAgeMinutes / 60)} hours old. Check the displayed issue times when comparing updates.`,
    });
  if (roadReports.length)
    review.push({
      tone: "info",
      text: `Latest usable roadway report: ${roadReports[0].name} is ${roadReports[0].condition} (${roadReports[0].observedLabel}). This is a reported road segment, not a school bus-route observation.`,
    });
  else
    review.push({
      tone: "warning",
      text: state.roads?.error
        ? `Road feed unavailable: ${state.roads.error}. Pavement and bus-route conditions are unverified.`
        : "No fresh timestamped reports are available for the named FHSD-area MoDOT corridors. Pavement and bus-route conditions are unverified.",
    });
  if (winterAreas.length) {
    const mappedSegments = winterAreas.reduce(
      (sum, area) => sum + (area.segmentCount || 0),
      0,
    );
    review.push({
      tone: "info",
      text: `MoDOT's winter layer shows ${mappedSegments} roadway segment${mappedSegments === 1 ? "" : "s"} within ${arcgis.radiusMiles || winterAreas[0].radiusMiles} miles of the rural forecast points. It supplies no per-segment observation time; the check time is not the observation time.`,
    });
  } else {
    review.push({
      tone: "warning",
      text: winter?.error
        ? `MoDOT mapped winter-road layer unavailable: ${winter.error}.`
        : "MoDOT mapped winter-road conditions are unavailable or stale for the rural-area buffers.",
    });
  }
  if (activeWorkZones.length) {
    const closures = activeWorkZones.filter((event) => event.kind === "Road closure").length;
    review.push({
      tone: closures || workZones?.partial ? "watch" : "info",
      text: `${activeWorkZones.length} active MoDOT work-zone/closure ${activeWorkZones.length === 1 ? "notice" : "notices"} overlap ${targetDate}${closures ? `, including ${closures} reported closure${closures === 1 ? "" : "s"}` : ""}.${workZones?.partial ? " Some layers did not respond, so this list may be incomplete." : ""} Review the listed highway work separately from weather conditions.`,
    });
  } else if (!workZones?.stale && workZones?.targetDate === targetDate) {
    review.push({
      tone: workZones?.partial ? "warning" : "info",
      text: workZones?.partial
        ? "No work-zone or closure record matched in the MoDOT layers that responded; one or more layers did not respond, so construction impacts remain unverified."
        : "No active St. Charles County MoDOT work-zone or closure record matched the target date in the queried layers. This does not confirm every road is clear.",
    });
  } else {
    review.push({
      tone: "warning",
      text: "MoDOT work-zone/closure layers are unavailable or stale; construction impacts for the target date are unverified.",
    });
  }
  review.push({
    tone: "info",
    text:
      district.decisionSupport?.transportationAccessNote ||
      "Public roadway feeds do not include assigned school bus stops or routes.",
  });
  if (guidance.length)
    review.push({
      tone: "info",
      text: `Independent model guidance by 9 AM spans ${Math.min(...means)}–${Math.max(...means)} inches across ${guidance.length} model${guidance.length === 1 ? "" : "s"}. It is context, not a calibrated closure probability.`,
    });
  else
    review.push({
      tone: "warning",
      text: "Multi-model guidance for this school date is unavailable or stale.",
    });

  const probability = Number.isFinite(forecast.probability)
    ? forecast.probability
    : null;
  const challengerValues = [forecast.schoolDayTrial, forecast.stormTotalTrial]
    .filter(Number.isFinite);
  const challenger = challengerValues.length ? Math.max(...challengerValues) : null;
  if (probability !== null && challenger !== null && challenger - probability >= 15)
    review.push({
      tone: "watch",
      text: `A shadow forecast covering a longer weather window is ${challenger - probability} points higher (${challenger}% versus ${probability}%). It is not historically validated and does not change the published percentage.`,
    });
  if (forecast.review?.sensitive)
    review.push({
      tone: "watch",
      text: "Red-team stress tests are sensitive to timing, location, or snowfall assumptions. Treat the live percentage as especially uncertain.",
    });

  const eveningSnow = areas
    .filter((area) => area.rural && Number.isFinite(area.eveningSnow))
    .map((area) => ({ name: area.name, inches: area.eveningSnow }));
  const observedEvening = eveningSnow.filter((area) => area.inches >= 0.5);
  if (observedEvening.length)
    review.push({
      tone: "watch",
      text: `The NWS grid includes ${Math.max(...observedEvening.map((area) => area.inches)).toFixed(1)} inches or more before midnight at ${observedEvening.map((area) => area.name).join(", ")}; overnight road exposure can be missed by a morning-only score.`,
    });
  const iceAreas = areas.filter((area) => area.ice);
  if (iceAreas.length)
    review.push({
      tone: "watch",
      text: `NWS hourly wording includes freezing precipitation at ${iceAreas.map((area) => area.name).join(", ")}; verify pavement treatment and timing.`,
    });

  const activeWinterAlerts = (state.points || []).flatMap((point) =>
    (point.alerts || [])
      .filter(
        (alert) =>
          /winter storm|winter weather|ice storm|blizzard|snow squall|freezing rain/i.test(
            `${alert.event || ""} ${alert.headline || ""}`,
          ) &&
          (!alert.sent || Date.parse(alert.sent) <= now) &&
          (!alert.expires || Date.parse(alert.expires) > now),
      )
      .map((alert) => ({ point: point.name, event: alert.event, headline: alert.headline })),
  );
  if (activeWinterAlerts.length && probability !== null && probability < 20)
    review.push({
      tone: "watch",
      text: `An active NWS winter-weather alert overlaps ${activeWinterAlerts.map((alert) => alert.point).join(", ")}, while the published score is ${probability}%. Reconcile the alert area and forecast timing before relying on the score.`,
    });

  const ruralAmounts = areas
    .filter((area) => area.rural && Number.isFinite(area.amounts?.[2]))
    .map((area) => area.amounts[2]);
  const nwsMean = ruralAmounts.length
    ? ruralAmounts.reduce((sum, amount) => sum + amount, 0) / ruralAmounts.length
    : null;
  const modelMean = means.length
    ? means.reduce((sum, amount) => sum + amount, 0) / means.length
    : null;
  if (
    modelMean !== null &&
    nwsMean !== null &&
    modelMean - nwsMean >= 1 &&
    (nwsMean === 0 ? modelMean >= 1.5 : modelMean > 2 * nwsMean)
  )
    review.push({
      tone: "watch",
      text: `Independent model guidance averages ${modelMean.toFixed(1)} inches by 9 AM versus ${nwsMean.toFixed(1)} inches from rural NWS points. The model spread is unresolved and is not a calibrated closure signal.`,
    });

  const ruralNineAm = ruralAreas
    .map((area) => area.amounts?.[2])
    .filter(Number.isFinite);
  const mappedWorst = winterAreas.some((area) =>
    conditionRank.has(area.worstCondition),
  )
    ? Math.max(
        ...winterAreas
          .map((area) => conditionRank.get(area.worstCondition))
          .filter(Number.isFinite),
      )
    : -1;
  const worstRoadRank = Math.max(
    roadReports.length ? conditionRank.get(roadReports[0].condition) : -1,
    mappedWorst,
  );
  if (
    ruralNineAm.length &&
    ruralNineAm.every((amount) => amount === 0) &&
    worstRoadRank >= conditionRank.get("partly covered")
  )
    review.unshift({
      tone: "watch",
      text: "Evidence differs: rural NWS points show no snow by 9 AM, while MoDOT reports a partly covered or worse segment. The mapped winter layer has no observation timestamp and the sources cover different places; review both before drawing conclusions.",
    });

  const prior = state.priorWeatherDecision || state.todayDecision;
  const ageDays = (Date.parse(targetDate) - Date.parse(prior?.targetDate)) / 86400000;
  if (
    prior?.verified === true && prior.weather === true &&
    ["Closed", "AMI", "Early release"].includes(prior.outcome) &&
    ageDays > 0 && ageDays <= 3 && ["Live", "Partial"].includes(forecast.status) &&
    ruralAreas.some((a) => Number.isFinite(a.low) && a.low <= 32)
  ) review.unshift({
    tone: "watch",
    text: `Weather disrupted school on ${prior.targetDate}. Rural lows reach freezing. Check shaded roads and bus turnarounds for remaining ice even with little new snow.`,
  });

  const noCompleteRuralWindow = windows.some((window) =>
    window.sites.some((site) => !Number.isFinite(site.snowInches)),
  );
  if (noCompleteRuralWindow && ruralAreas.length)
    review.push({
      tone: "warning",
      text: "One or more rural snowfall windows are incomplete; missing amounts are not zero.",
    });
  if (!review.some((row) => row.tone === "warning" || row.tone === "watch"))
    review.push({
      tone: "info",
      text: "This summary does not verify every bus route or establish that travel conditions are safe.",
    });

  return {
    targetDate,
    districtName: district.name || "School district",
    timeZone,
    schoolDay: targetDate
      ? new Date(targetDate + "T12:00:00Z").toLocaleDateString("en-US", {
          weekday: "long",
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        })
      : "Target school date unavailable",
    calendar: {
      verified: Boolean(state.calendar?.verified && districtCalendar?.scheduled),
      status:
        state.calendar?.verified && districtCalendar?.scheduled
          ? "Instructional day verified"
          : "School date needs confirmation",
    },
    timing: targetDate
      ? timing(targetDate, district, now)
      : {
          phase: "unavailable",
          label: "School date unavailable",
          detail: "Waiting for a verified target school date.",
          roadCheckAt: null,
          targetAt: null,
          minutesToTarget: null,
        },
    windows,
    priorEveningSnow: eveningSnow,
    guidance: {
      models: guidance,
      min: means.length ? Math.min(...means) : null,
      max: means.length ? Math.max(...means) : null,
      checkedAt: state.guidance?.checked || null,
    },
    roads: {
      reports: roadReports,
      checkedAt: state.roads?.checked || null,
      winter: {
        checkedAt: winter?.checkedAt || null,
        stale: winter?.stale !== false || Boolean(winter?.error),
        observationTimeAvailable: winter?.observationTimeAvailable === true,
        error: winter?.error || null,
        areas: winterAreas,
        source:
          district.decisionSupport?.winterRoadSource || winter?.source || null,
      },
      workZones: {
        checkedAt: workZones?.checkedAt || null,
        stale: workZones?.stale !== false || workZones?.targetDate !== targetDate,
        complete: workZones?.complete === true,
        partial: workZones?.complete !== true || workZones?.partial === true,
        targetDate: workZones?.targetDate || null,
        events: activeWorkZones,
        errors: workZones?.errors || [],
        source:
          district.decisionSupport?.workZoneSource || workZones?.source || null,
      },
      scope:
        district.decisionSupport?.roadScope ||
        "Road-feed coverage is district-specific and may not include school bus routes.",
    },
    review,
    source: district.decisionSupport?.guidanceUrl || district.official || null,
    roadSource: district.decisionSupport?.roadSource || null,
    transportation: {
      url: district.decisionSupport?.transportationUrl || null,
      accessNote: district.decisionSupport?.transportationAccessNote || null,
    },
    probability,
    closureMonitoring: {
      responding: respondingFeeds.length,
      automatic: automaticSources.length,
      checkedAt: state.monitor?.checked || null,
      officialWebsiteEverSucceeded: Boolean(officialWebsite?.lastSuccess),
    },
    forecastStatus: forecast.status || "Waiting",
    oldestNwsIssueAt: oldestWeatherIssueAt,
    oldestNwsAgeMinutes: oldestWeatherAgeMinutes,
  };
}
