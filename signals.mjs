// Descriptive context only. Freezing air does not imply frozen pavement.
export function signals(point, day, now = Date.now()) {
  const o = point.observation;
  const age = now - Date.parse(o?.observedAt);
  const fresh = age >= 0 && age < 90 * 60000;
  const end = point.hours.find((h) => h.startTime.startsWith(day + "T09:"));
  const stop = Date.parse(end?.startTime);
  const hours = point.hours.filter(
    (h) => Date.parse(h.startTime) < stop && Date.parse(h.endTime) > now,
  );
  let wet = false,
    refreeze = null;
  for (const h of hours) {
    if (h.temperatureUnit !== "F" || !Number.isFinite(h.temperature)) continue;
    if (wet && h.temperature <= 32) {
      refreeze = h.startTime;
      break;
    }
    if (h.temperature > 32 && /rain|drizzle|snow|sleet/i.test(h.shortForecast))
      wet = true;
  }
  const from = stop - 9 * 3600000;
  const slots = point.snow.filter((v) => {
    const t = Date.parse(v.validTime.split("/")[0]);
    return (
      v.validTime.endsWith("/PT1H") &&
      t >= from &&
      t < stop &&
      Number.isFinite(v.value)
    );
  });
  return {
    name: point.name,
    station: fresh ? o.station : null,
    wetBulb: fresh ? o.wetBulbF : null,
    visibility: fresh ? o.visibilityMi : null,
    wind: fresh ? o.windMph : null,
    fall: fresh ? point.continuity?.temperatureChangeF : null,
    peak:
      slots.length === 9
        ? Math.round((Math.max(...slots.map((v) => v.value)) / 25.4) * 100) /
          100
        : null,
    refreeze,
  };
}
