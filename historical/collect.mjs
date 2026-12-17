import {
  openArchive,
  local,
  dayCheck,
  schoolYear,
  horizons,
  ingest,
} from "./archive.mjs";
import { seed } from "./seed.mjs";
import { grid, observations } from "./noaa.mjs";

export async function collect(
  db,
  days,
  slots = ["21:00"],
  includeObservations = true,
) {
  if (
    !days.length ||
    !slots.length ||
    slots.some((s) => !Object.hasOwn(horizons, s))
  )
    throw Error("Specify dates and valid cutoffs");
  days.forEach(dayCheck);
  const report = [];
  if (includeObservations) {
    for (const year of new Set(
      days.flatMap((day) => [
        day.slice(0, 4),
        new Date(local(day, -12)).getUTCFullYear().toString(),
      ]),
    )) {
      const spans = days.map((d) => [local(d, -12), local(d, 18)]);
      const rows = (await observations(year)).filter((r) =>
        spans.some(([a, b]) => Date.parse(r.at) >= a && Date.parse(r.at) < b),
      );
      report.push({ year, ...ingest(db, rows, "GHCNh " + year) });
    }
  }
  for (const day of days)
    for (const slot of slots) {
      const cutoff = local(day, horizons[slot]);
      const results = await Promise.allSettled(
        ["temp", "snow", "iceaccum"].map((field) =>
          grid(field, cutoff, local(day)),
        ),
      );
      const problems = results
        .filter((r) => r.status === "rejected")
        .map((r) => r.reason.message);
      report.push({
        day,
        slot,
        problems,
        ...ingest(
          db,
          results.flatMap((r) => r.value || []),
          "NDFD " + day + " " + slot,
        ),
      });
      if (problems.length) process.exitCode = 1;
    }
  return report;
}
export async function pilot(db) {
  const calendar = ingest(db, seed(), "FHSD 2024–26");
  return {
    calendar,
    weather: await collect(db, [
      "2025-01-06",
      "2025-02-12",
      "2025-02-18",
      "2025-12-01",
      "2026-01-26",
      "2026-02-05",
    ]),
  };
}
