const SVG = "http://www.w3.org/2000/svg";
const COLORS = {
  clear: "#39c78a",
  "mostly clear": "#9bd65c",
  "partly covered": "#efbd56",
  covered: "#f07865",
  closed: "#d878ee",
  unknown: "#96a6b5",
};

export function roadConditionColor(value) {
  return COLORS[String(value || "unknown").toLowerCase()] || COLORS.unknown;
}

export function makeRoadProjection(extent, width = 1000, height = 520, padding = 28) {
  const values = [extent?.xmin, extent?.ymin, extent?.xmax, extent?.ymax].map(Number);
  if (!values.every(Number.isFinite) || values[0] >= values[2] || values[1] >= values[3])
    return null;
  const [xmin, ymin, xmax, ymax] = values;
  const centerLatitude = ((ymin + ymax) / 2) * Math.PI / 180;
  const longitudeScale = Math.cos(centerLatitude);
  const mapWidth = Math.max(0.0001, (xmax - xmin) * longitudeScale);
  const mapHeight = Math.max(0.0001, ymax - ymin);
  const scale = Math.min(
    (width - 2 * padding) / mapWidth,
    (height - 2 * padding) / mapHeight,
  );
  const drawnWidth = mapWidth * scale;
  const drawnHeight = mapHeight * scale;
  const offsetX = (width - drawnWidth) / 2;
  const offsetY = (height - drawnHeight) / 2;
  return ([longitude, latitude]) => {
    const lon = Number(longitude);
    const lat = Number(latitude);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    return [
      offsetX + (lon - xmin) * longitudeScale * scale,
      height - offsetY - (lat - ymin) * scale,
    ];
  };
}

function svgElement(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, String(value));
  return node;
}

function fmtLocal(value, zone) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "time unavailable";
  return date.toLocaleString("en-US", {
    timeZone: zone || "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function createLegend(features) {
  const counts = new Map();
  for (const feature of features || []) {
    const condition = String(feature.condition || "unknown").toLowerCase();
    counts.set(condition, (counts.get(condition) || 0) + 1);
  }
  const legend = document.createElement("div");
  legend.className = "road-map-legend";
  for (const condition of ["clear", "mostly clear", "partly covered", "covered", "closed", "unknown"]) {
    const count = counts.get(condition) || 0;
    if (!count) continue;
    const item = document.createElement("span");
    const swatch = document.createElement("i");
    swatch.style.backgroundColor = roadConditionColor(condition);
    const label = document.createElement("b");
    label.textContent = condition + " · " + count;
    item.append(swatch, label);
    legend.append(item);
  }
  return legend;
}

export function renderRoadMap(container, data, { zone = "America/Chicago", showRadar = true } = {}) {
  if (!container) return;
  container.replaceChildren();
  const features = Array.isArray(data?.mapFeatures) ? data.mapFeatures : [];
  const status = document.createElement("p");
  const ageMs = data?.checkedAt ? Date.now() - Date.parse(data.checkedAt) : Infinity;
  const stale = Boolean(data?.stale) || !Number.isFinite(ageMs) || ageMs > 30 * 60_000;
  status.className = "road-map-status" + (stale ? " is-stale" : "");
  const checked = data?.checkedAt ? fmtLocal(data.checkedAt, zone) : "check time unavailable";
  const ageMinutes = Number.isFinite(ageMs) && ageMs >= 0 ? Math.floor(ageMs / 60_000) : null;
  const age = ageMinutes === null
    ? "age unknown"
    : ageMinutes < 60
      ? `${ageMinutes} min ago`
      : `${Math.floor(ageMinutes / 60)}h ${ageMinutes % 60}m ago`;
  status.textContent = !features.length
    ? "MoDOT road geometry unavailable · " + checked
    : (stale ? "STALE LAYER · last checked " : "MoDOT layer retrieved ") + checked +
      ` (${age}) · ${features.length} mapped segments · per-segment observation time is not provided`;
  container.append(status);
  if (!features.length && !(showRadar && data?.radar)) return;

  const width = 1000;
  const height = 520;
  const project = makeRoadProjection(data.extent, width, height);
  if (!project) {
    status.textContent = "MoDOT map extent is invalid · geometry withheld";
    return;
  }
  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "road-map-svg",
    role: "img",
    "aria-label": "MoDOT reported winter road condition lines inside the FHSD regional map extent",
    preserveAspectRatio: "xMidYMid meet",
  });
  svg.append(svgElement("rect", { x: 0, y: 0, width, height, rx: 18, class: "road-map-bg" }));

  const radar = showRadar && data.radar;
  const radarAge = radar ? Date.now() - Date.parse(radar.validAt) : Infinity;
  const radarStale = !Number.isFinite(radarAge) || radarAge > 20 * 60000 || radarAge < -120000 || radar?.stale;
  if (radar?.image?.startsWith("data:image/png;base64,") && radar.extent) {
    const northwest = project([radar.extent.xmin, radar.extent.ymax]);
    const southeast = project([radar.extent.xmax, radar.extent.ymin]);
    if (northwest && southeast && southeast[0] > northwest[0] && southeast[1] > northwest[1])
      svg.append(svgElement("image", {
        href: radar.image, x: northwest[0], y: northwest[1],
        width: southeast[0] - northwest[0], height: southeast[1] - northwest[1],
        preserveAspectRatio: "none", class: "road-map-radar" + (radarStale ? " is-stale" : ""),
      }));
  }

  const boundary = data.boundary;
  for (const ring of boundary?.coordinates || []) {
    const projected = ring.map(project).filter(Boolean);
    if (projected.length < 4) continue;
    const d = projected.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ") + " Z";
    svg.append(svgElement("path", { d, class: "road-map-boundary" }));
  }

  for (const feature of features) {
    const color = roadConditionColor(feature.condition);
    for (const path of feature.paths || []) {
      const projected = path.map(project).filter(Boolean);
      if (projected.length < 2) continue;
      const d = projected.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const line = svgElement("path", {
        d,
        class: "road-map-line",
        stroke: color,
        "stroke-width": feature.condition === "closed" || feature.condition === "covered" ? 5 : 3,
      });
      const title = svgElement("title");
      title.textContent = `MoDOT segment ${feature.id || "unknown"} · ${feature.condition || "unknown"} · layer checked ${checked} · observation time unavailable`;
      line.append(title);
      svg.append(line);
    }
  }

  const weather = new Map((data.weatherPoints || []).map((point) => [point.name, point]));
  for (const point of data.locations || []) {
    const location = project(point.coordinates || []);
    if (!location) continue;
    const [x, y] = location;
    const group = svgElement("g", { class: "road-map-marker" });
    const circle = svgElement("circle", {
      cx: x,
      cy: y,
      r: point.rural ? 11 : 8,
      class: point.rural ? "rural-marker" : "regional-marker",
    });
    const label = svgElement("text", {
      x: x + 14,
      y: y - 10,
      class: "road-map-label",
    });
    label.textContent = point.name || "Weather point";
    const title = svgElement("title");
    const conditions = weather.get(point.name);
    title.textContent = `${point.name || "Weather point"}${point.rural ? " · rural weather proxy" : " · regional reference"}` +
      (conditions ? ` · observed ${conditions.temperatureF ?? "unavailable"}°F · forecast ${conditions.forecastTemperatureF ?? "unavailable"}°F` : "");
    group.append(circle, label, title);
    svg.append(group);
  }

  container.append(svg, createLegend(features));
  const radarStatus = document.createElement("p");
  radarStatus.className = "road-map-status" + (radarStale ? " is-stale" : "");
  radarStatus.textContent = radar
    ? `${radarStale ? "STALE RADAR · " : "NOAA radar reflectivity · "}frame ${fmtLocal(radar.validAt, zone)}`
    : "NOAA radar overlay unavailable";
  if (showRadar && radar?.motion && !radarStale) {
    const m=radar.motion;
    radarStatus.textContent += " · Echo coverage " + m.coverage + "% · " +
      (m.direction ? "Estimated movement " + m.direction + " at " + m.mph + " mph" : "Movement unresolved") +
      " · Radar echoes may not reach the ground.";
  }
  if (showRadar) container.append(radarStatus);
  if (data.weatherPoints?.length) {
    const grid = document.createElement("div");
    grid.className = "road-map-weather";
    for (const point of data.weatherPoints) {
      const item = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = point.name;
      const detail = document.createElement("span");
      const temp = Number.isFinite(point.temperatureF) ? `${point.temperatureF}°F observed` :
        Number.isFinite(point.forecastTemperatureF) ? `${point.forecastTemperatureF}°F forecast` : "Temperature unavailable";
      detail.textContent = temp + (Number.isFinite(point.wetBulbF) ? ` · wet bulb ${point.wetBulbF}°F` : "") +
        (point.possibleRefreezeAt ? ` · possible refreeze ${fmtLocal(point.possibleRefreezeAt, zone)}` : "") +
        (point.surfaceRisk ? ` · surface risk ${point.surfaceRisk.level}` : "");
      if (point.observedAt) item.title = `Station observation ${fmtLocal(point.observedAt, zone)}`;
      if (point.surfaceRisk?.reason) item.title += ` · ${point.surfaceRisk.reason}`;
      item.append(name, detail);
      grid.append(item);
    }
    container.append(grid);
  }
  if (data.forecastWindows?.length) {
    const windows = document.createElement("div");
    windows.className = "road-map-windows";
    for (const window of data.forecastWindows) {
      if (!window.samples?.length) continue;
      const item = document.createElement("span");
      const temperatures = window.samples.map((sample) => sample.temperature);
      const descriptions = [...new Set(window.samples.map((sample) => sample.text).filter(Boolean))];
      item.textContent = `${fmtLocal(window.at, zone)} · ${Math.min(...temperatures)}–${Math.max(...temperatures)}°F · ${descriptions.join(" / ")}`;
      windows.append(item);
    }
    container.append(windows);
  }
  const caveat = document.createElement("p");
  caveat.className = "road-map-caveat";
  caveat.textContent = "Surface risk uses air temperature and forecast precipitation over the next 12 hours. Pavement and treatment are unmeasured. MoDOT covers state roads and may omit county roads and bus routes. Hover a line for its segment ID.";
  container.append(caveat);
}
