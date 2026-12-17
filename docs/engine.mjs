export function estimate(rows) {
  if (!Array.isArray(rows) || rows.length !== 3)
    throw Error("Three scenarios required");
  let w = 0,
    p = 0;
  for (const r of rows) {
    if (
      !Number.isFinite(r.weight) ||
      !Number.isFinite(r.closure) ||
      r.weight < 0 ||
      r.weight > 100 ||
      r.closure < 0 ||
      r.closure > 100
    )
      throw Error("Values must be 0–100");
    w += r.weight;
    p += (r.weight * r.closure) / 100;
  }
  if (Math.abs(w - 100) > 0.001) throw Error("Scenario weights must total 100");
  return Math.round(p);
}
