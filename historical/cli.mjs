import { readFile } from "node:fs/promises";
import {
  archiveStats,
  openArchive,
  ingest,
  syncLive,
  latest,
  horizons,
  replayRows,
} from "./archive.mjs";
import { district } from "../districts.mjs";
import { redecode } from "./noaa.mjs";
import { seed } from "./seed.mjs";
import { collect, pilot } from "./collect.mjs";
import { replay } from "./replay.mjs";
import { benchmark } from "./benchmark.mjs";

const [action = "status", ...args] = process.argv.slice(2);
const print = (value) => console.log(JSON.stringify(value, null, 2));
const db = openArchive();
try {
  switch (action) {
    case "redecode": {
      const records = db.prepare(
        `SELECT payload FROM evidence WHERE district=? AND kind='forecast'
          AND json_extract(payload,'$.digest') IS NOT NULL
          AND json_extract(payload,'$.decoder') IS NULL`,
      ).all(district.name).map(({payload}) => JSON.parse(payload));
      const corrected = await redecode(records);
      const changed = corrected.filter((r, i) =>
        r.values.some((value, k) => value !== records[i].values[k]));
      const counts = ingest(db, corrected, "Coordinate-checked NDFD cache replay");
      print({ ...counts, compared: records.length, changed: changed.length });
      if (counts.rejected) throw Error("Corrected forecast validation failed");
      break;
    }
    case "seed":
      print(ingest(db, seed(), "public district evidence"));
      break;
    case "pilot":
      print(await pilot(db));
      break;
    case "collect": {
      const slots = args[0] === "all" ? Object.keys(horizons) : [args[0]];
      print(await collect(db, args.slice(1), slots));
      break;
    }
    case "import": {
      const records = (await readFile(args[0], "utf8"))
        .trim()
        .split(/\r?\n/)
        .map(JSON.parse);
      const counts = ingest(db, records, "reviewed JSONL");
      print(counts);
      if (counts.rejected) process.exitCode = 1;
      break;
    }
    case "live":
      print(syncLive(db));
      break;
    case "backfill": {
      const outcomes = latest(db, "outcome").filter(
        (r) =>
          ["Open", "Delayed", "Early release", "AMI", "Closed"].includes(
            r.status,
          ) &&
          r.reviewer,
      );
      const knownCalendar = new Set(latest(db, "calendar").map((r) => r.day));
      const calendarRows = outcomes
        .filter(
          (r) =>
            !knownCalendar.has(r.day) &&
            /FHSD|Francis Howell|fhsdschools\.org|SchoolMessenger/i.test(
              r.source || "",
            ),
        )
        .map((r) => ({
          kind: "calendar",
          day: r.day,
          scheduled: true,
          source: r.source,
          version: "official-outcome-confirmed",
          policy: "instruction date established by recorded district outcome",
        }));
      const calendar = calendarRows.length
        ? ingest(db, calendarRows, "official outcome date verification")
        : { accepted: 0, duplicates: 0, rejected: 0, errors: [] };
      const live = syncLive(db);
      replay(db);
      const current = replayRows(db);
      const cutoffSlots = ["12:00", "21:00", "04:30"];
      const missing = Object.fromEntries(
        cutoffSlots.map((slot) => [
          slot,
          outcomes
            .map((r) => r.day)
            .filter((day) =>
              !current.some(
                (row) =>
                  row.day === day && row.horizon === slot &&
                  ["ndfd-proxy", "live-v2"].includes(row.mode),
              ),
            ),
        ]),
      );
      const weather = [];
      for (const slot of cutoffSlots) {
        if (!missing[slot].length) continue;
        weather.push({
          slot,
          dates: missing[slot],
          results: await collect(db, missing[slot], [slot], false),
        });
      }
      print({
        outcomes: outcomes.length,
        calendar,
        live,
        backfillCutoffs: weather,
        note:
          "Historical NDFD forecasts are reconstructed as-of the selected cutoffs. Outcomes without confirmed earliest public notice remain excluded from training.",
      });
      break;
    }
    case "benchmark":
    case "replay":
    case "status":
      break;
    default:
      throw Error(
        "Use seed, pilot, collect, redecode, import, live, backfill, replay, benchmark, or status",
      );
  }
  print(replay(db));
  if (action === "benchmark") print(benchmark(db));
  if (action === "replay") print(replayRows(db).filter((r) => r.mode));
  print(archiveStats());
} finally {
  db.close();
}
