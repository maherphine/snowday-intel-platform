const hour = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const round = (n) => Math.round(n * 10) / 10;
// Ordered by the closest acceptable station from the NWS point services for
// the original FHSD locations. Keep the station ID visible on every reading.
const stations = {
  "St. Charles": ["KSTL", "KSET"],
  "New Melle": ["KFYG", "KSUS"],
  Defiance: ["KSUS", "KFYG"],
  "Weldon Spring": ["KSUS", "KSTL"],
};

export function reading(station, p, now = Date.now()) {
  const age = now - Date.parse(p.timestamp);
  if (!(age >= 0 && age <= 90 * 60_000)) throw Error("Stale observation");
  function unit(q, u, fn = (x) => x) {
    if (
      !q ||
      !Number.isFinite(q.value) ||
      ["X", "Q", "B"].includes(q.qualityControl) ||
      q.unitCode !== "wmoUnit:" + u
    )
      return null;
    return round(fn(q.value));
  }
  const temperatureF = unit(p.temperature, "degC", (n) => n * 1.8 + 32);
  if (temperatureF === null) throw Error("Missing station temperature");
  const humidity = unit(p.relativeHumidity, "percent");
  const wetBulbF =
    humidity !== null &&
    humidity >= 5 &&
    humidity <= 99 &&
    p.temperature.value >= -20 &&
    p.temperature.value <= 50 &&
    !(p.temperature.value < 0 && humidity < 20)
      ? round(1.8 * wetBulb(p.temperature.value, humidity) + 32)
      : null;
  return {
    station,
    observedAt: p.timestamp,
    temperatureF,
    humidity,
    wetBulbF,
    visibilityMi: unit(p.visibility, "m", (n) => n / 1609.344),
    windMph:
      unit(p.windSpeed, "km_h-1", (n) => n / 1.609344) ??
      unit(p.windSpeed, "m_s-1", (n) => n * 2.236936),
    description: p.textDescription || null,
    source:
      "https://api.weather.gov/stations/" + station + "/observations/latest",
  };
}
// Approximation for display only, not a pavement measurement. Stull (2011),
// https://doi.org/10.1175/JAMC-D-11-0143.1
function wetBulb(t, rh) {
  return (
    t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(t + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) -
    4.686035
  );
}

function temperatures(p, observation) {
  // Keep distinct, timestamped readings for the last three hours. The feed
  // may return the same reading repeatedly between station reports.
  const current = Date.parse(observation?.observedAt);
  const station = observation?.station;
  if (!station || !Number.isFinite(current)) return { observation };
  const prior = (p.continuity?.temperatureHistory ?? []).filter((v) => {
    const age = current - Date.parse(v.observedAt);
    return v.station === station && age > 0 && age <= 3 * hour;
  });
  const first = prior[0];
  const temperatureHistory = [
    ...prior,
    {
      observedAt: observation.observedAt,
      station,
      temperatureF: observation.temperatureF,
    },
  ];
  return {
    observation,
    continuity: {
      ...p.continuity,
      temperatureHistory,
      temperatureChangeF: first
        ? round(observation.temperatureF - first.temperatureF)
        : null,
      trendSince: first?.observedAt ?? null,
      freezeTransition:
        prior.some((v) => v.temperatureF > 32) &&
        observation.temperatureF <= 32,
    },
  };
}

export async function observePoints(points, request = fetch) {
  const reads = new Map();
  async function get(station) {
    const r = await request(
      "https://api.weather.gov/stations/" + station + "/observations/latest",
      {
        signal: AbortSignal.timeout(5000),
        headers: {
          "User-Agent":
            process.env.NWS_USER_AGENT ||
            "SnowDayIntel/2 local weather dashboard",
          Accept: "application/geo+json",
        },
      },
    );
    if (!r.ok) throw Error("NWS HTTP " + r.status);
    return reading(station, (await r.json()).properties);
  }
  return Promise.all(
    points.map(async (p) => {
      let error = "Station not configured";
      for (const station of stations[p.name] || []) {
        try {
          if (!reads.has(station)) reads.set(station, get(station));
          const observation = await reads.get(station);
          return { ...p, ...temperatures(p, observation) };
        } catch (e) {
          error = e.message;
        }
      }
      return { ...p, observation: { error } };
    }),
  );
}

// Normalize NWS accumulation periods to disjoint hourly slots for the next
// week. A duplicate slot invalidates that hour, rather than filling a gap.
function slots(p, boundary) {
  const values = new Map();
  for (const part of p?.snow ?? []) {
    const [date, duration] = String(part.validTime).split("/");
    const span = /^P(?:(\d+)D)?(?:T(\d+)H)?$/.exec(duration);
    const hours = span && +(span[1] || 0) * 24 + +(span[2] || 0);
    const ms = Date.parse(date);
    if (!hours || hours > 240 || !Number.isFinite(ms) || ms % hour) continue;
    for (let idx = 0; idx < hours; idx++) {
      const t = ms + idx * hour;
      if (t < boundary - 24 * hour || t > boundary + 168 * hour) continue;
      if (values.has(t) || !Number.isFinite(part.value) || part.value < 0) {
        values.set(t, null);
        continue;
      }
      values.set(t, {
        validTime: iso(t) + "/PT1H",
        value: part.value / hours,
        originalInterval: part.originalInterval ?? part.validTime,
        issuedAt: part.issuedAt ?? p.gridAt,
        retained: !!part.retained,
      });
    }
  }
  return values;
}

export function enrichPoints(points, previousPoints = [], nowMs = Date.now()) {
  const boundary = Math.floor(nowMs / hour) * hour;
  return points.map((p) => {
    const prior = previousPoints.find(
      (old) => old.name === p.name && old.grid === p.grid,
    );
    const grouped = slots(p, boundary);
    const earlier = slots(prior, boundary);
    // Some new grids republish already completed hours. A late revision
    // must not overwrite a forecast that was available before the hour ended.
    // Never repair a malformed interval or fill a current or future gap.
    for (const [time, item] of earlier) {
      if (time >= boundary || grouped.get(time) === null || !item) continue;
      const current = grouped.get(time);
      if (current && !(Date.parse(current.issuedAt) > time + hour)) continue;
      const stamp = Date.parse(item.issuedAt);
      if (!(stamp <= time + hour && time - stamp <= 12 * hour)) continue;
      grouped.set(time, { ...item, retained: true });
    }
    const snow = [...grouped.entries()]
      .filter(([, x]) => x)
      .sort(([a], [b]) => a - b)
      .map(([, x]) => x);
    const retainedHours = snow.filter((x) => x.retained).length;
    const priorTemperatures = (
      prior?.continuity?.temperatureHistory ?? []
    ).filter((v) => {
      const age = nowMs - Date.parse(v.observedAt);
      return age >= 0 && age <= 3 * hour;
    });
    const current = {
      ...p,
      snow,
      continuity: {
        retainedHours,
        accumulationSource: retainedHours
          ? "Includes earlier forecast intervals"
          : "NWS forecast",
        temperatureHistory: priorTemperatures,
      },
    };
    return { ...current, ...temperatures(current, p.observation) };
  });
}
