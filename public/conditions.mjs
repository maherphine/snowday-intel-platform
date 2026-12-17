// Shared wording and freshness checks for desktop and TV.
const minute = 60000;
const models = {
  "GFS": "US global",
  "HRRR": "US short-range",
  "ECMWF IFS": "European",
  "ICON": "German",
};
export function modelName(name) {
  return Object.hasOwn(models, name) ? models[name] + " · " + name : name;
}

export function snowAmount(n) {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n === 0) return "0″";
  if (n < 0.1) return "<0.1″";
  return Number(n.toFixed(2)) + "″";
}

export function snowComparison(rows, now = Date.now()) {
  const list = (rows || []).map((row) => {
    const age = now - Date.parse(row.checked);
    const usable = !row.stale && !row.error && age >= -minute && age < 60 * minute &&
      Number.isFinite(row.snow) && row.snow >= 0;
    return { ...row, usable, label: modelName(row.name) };
  });
  const values = list.filter((m) => m.usable).map((m) => m.snow);
  const count = values.length, lo = Math.min(...values), hi = Math.max(...values);
  const range = !count ? "—" : snowAmount(lo) === snowAmount(hi) ? snowAmount(hi)
    : snowAmount(lo) + " – " + snowAmount(hi);
  const summary = !count ? "Waiting for updated forecasts"
    : count === 1 ? "One forecast available"
    : hi === 0 ? count + " forecasts show no snow"
    : hi === lo ? count + " forecasts agree"
    : lo === 0 ? "Forecasts disagree on whether it will snow"
    : "Snow expected in all " + count + " forecasts";
  return { list, count, range, summary };
}

export function reportAge(ms) {
  const mins = Math.floor(ms / minute);
  return mins < 1 ? "just now" : mins < 60 ? mins + " min ago"
    : mins < 1440 ? Math.floor(mins / 60) + "h " + (mins % 60) + "m ago"
    : Math.floor(mins / 1440) + "d ago";
}

export function roadReport(road, now = Date.now()) {
  const age = now - Date.parse(road.observedAt);
  const value = road.reportedCondition || road.condition;
  const known = ["clear","mostly clear","partly covered","covered","closed"].includes(value);
  if (!(age >= 0) || !known) return { current: false, label: "No report", age: null };
  const current = !road.stale && age < 120 * minute &&
    (!road.expiresAt || Date.parse(road.expiresAt) > now);
  return {
    current,
    label: (current ? "" : "Last reported ") + value,
    age: reportAge(age),
  };
}

export function ruralMap(winter, now = Date.now()) {
  const age = now - Date.parse(winter?.checkedAt);
  if (winter?.stale || winter?.error || !(age >= 0 && age < 30 * minute)) return [];
  return (winter.areas || []).filter((a) => a.segmentCount > 0 && a.worstCondition);
}

export function radarPlayer(image, status, { sources, message, format }) {
  let nextCheck = 0, url, pending = false, expires = 0;
  function clear() {
    image.hidden = true;
    image.removeAttribute("src");
    if (url) URL.revokeObjectURL(url);
    url = null;
    status.textContent = "Radar unavailable · retrying";
    if (message) {
      message.hidden = false;
      message.textContent = "Waiting for a recent NWS radar loop";
    }
  }
  return async function refresh() {
    if (url && Date.now() >= expires) { clear(); nextCheck = 0; }
    if (pending || Date.now() < nextCheck) return;
    pending = true;
    try {
      for (const source of sources()) {
        let candidate;
        try {
          const res = await fetch(source, { cache: "no-store", signal: AbortSignal.timeout(15000) });
          if (!res.ok || !res.headers.get("content-type")?.startsWith("image/gif")) continue;
          const updated = Date.parse(res.headers.get("last-modified"));
          const age = Date.now() - updated;
          if (Number.isFinite(age) && (age > 20 * minute || age < -120000)) continue;
          const blob = await res.blob();
          if (blob.size > 8000000) continue;
          candidate = URL.createObjectURL(blob);
          const test = new Image();
          test.src = candidate;
          await test.decode();
          const previous = url;
          image.src = url = candidate;
          if (previous) URL.revokeObjectURL(previous);
          image.hidden = false;
          if (message) message.hidden = true;
          const now = Date.now();
          status.textContent = (Number.isFinite(updated)
            ? "Loop updated " + format(updated) + " CT"
            : "Loaded " + format(now) + " CT") + " · See frame times";
          expires = (Number.isFinite(updated) ? updated : now) + 20 * minute;
          nextCheck = Math.min(expires, now + 5 * minute);
          return;
        } catch {
          if (candidate) URL.revokeObjectURL(candidate);
        }
      }
      nextCheck = Date.now() + minute;
      if (!url || Date.now() >= expires) clear();
      else status.textContent = "Last available loop · refresh failed · see frame times";
    } finally {
      pending = false;
    }
  };
}
