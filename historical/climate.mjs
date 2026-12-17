// GHCN-Daily station reports are retrospective context only. Never substitute them for forecasts.
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
export const stations = {
  USC00238805: "Weldon Spring NWS",
  USW00013994: "St. Louis Lambert",
  USC00237397: "St. Charles Elm Point",
  USC00237475: "St. Peters",
};
const file = fileURLToPath(new URL("../data/climate.sqlite", import.meta.url));
const base = "https://www.ncei.noaa.gov/pub/data/ghcn/daily/all/";
export function parseDaily(id, raw, through) {
  const rows = new Map();
  for (const line of raw.split(/\r?\n/)) {
    if (line.slice(0, 11) !== id || line.length < 269) continue;
    const y = line.slice(11, 15),
      m = line.slice(15, 17),
      field = line.slice(17, 21);
    if (+y < 2011 || !["TMIN", "TMAX", "PRCP", "SNOW", "SNWD"].includes(field))
      continue;
    for (let n = 0; n < 31; n++) {
      const day = y + "-" + m + "-" + String(n + 1).padStart(2, "0");
      const t = Date.parse(day);
      if (
        !Number.isFinite(t) ||
        new Date(t).toISOString().slice(0, 10) !== day ||
        day >= through
      )
        continue;
      const i = 21 + 8 * n,
        rawValue = line.slice(i, i + 5).trim(),
        v = Number(rawValue);
      if (
        !rawValue ||
        !Number.isFinite(v) ||
        v === -9999 ||
        line[i + 6] !== " " ||
        (!field.startsWith("T") && v < 0)
      )
        continue;
      const record = rows.get(day) || { id, day };
      record[field] = field.startsWith("T")
        ? Math.round((32 + v * 0.18) * 10) / 10
        : Math.round((v / (field === "PRCP" ? 254 : 25.4)) * 100) / 100;
      if (line[i + 5] === "T") record[field + "Trace"] = true;
      rows.set(day, record);
    }
  }
  return [...rows.values()];
}
export function saveDaily(db, id, raw, through) {
  const rows = parseDaily(id, raw, through);
  if (!rows.length) throw Error("No valid records at " + id);
  const digest = createHash("sha256").update(raw).digest("hex");
  db.exec(
    "CREATE TABLE IF NOT EXISTS daily(station TEXT,day TEXT,body TEXT,PRIMARY KEY(station,day));CREATE TABLE IF NOT EXISTS downloads(station TEXT,source TEXT,digest TEXT,checked TEXT,rows INTEGER);BEGIN IMMEDIATE",
  );
  try {
    db.prepare("DELETE FROM daily WHERE station=?").run(id);
    const insert = db.prepare("INSERT INTO daily VALUES(?,?,?)");
    for (const row of rows) insert.run(id, row.day, JSON.stringify(row));
    db.prepare("INSERT INTO downloads VALUES(?,?,?,?,?)").run(
      id,
      base + id + ".dly",
      digest,
      new Date().toISOString(),
      rows.length,
    );
    db.exec("COMMIT");
    return rows.length;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
export function climate(db) {
  if (!db && !existsSync(file)) return { stations: [], days: 0, events: [], reviewDays: [] };
  const d = db || new DatabaseSync(file, { readOnly: true });
  try {
    const list = d
      .prepare(
        "SELECT station,min(day) first,max(day) last,count(*) reports,count(json_extract(body,'$.SNOW')) snowDays,sum(json_extract(body,'$.SNOW')>=1) inchDays FROM daily GROUP BY station",
      )
      .all();
    const events = d
      .prepare(
        "SELECT body FROM daily WHERE station='USC00238805' AND json_extract(body,'$.SNOW')>=1 ORDER BY day",
      )
      .all()
      .map((r) => JSON.parse(r.body));
    // Station extremes identify dates for review only. They are retrospective.
    const reviewDays = d.prepare(`
      SELECT day, max(json_extract(body,'$.SNOW')) AS snow,
        max(json_extract(body,'$.SNWD')) AS depth,
        min(json_extract(body,'$.TMIN')) AS low
      FROM daily GROUP BY day HAVING snow >= 0.2 OR depth >= 1
      ORDER BY snow DESC, depth DESC, day DESC
    `).all();
    return {
      reviewDays,
      stations: list.map((r) => ({
        ...r,
        name: stations[r.station],
        source: base + r.station + ".dly",
      })),
      days: d.prepare("SELECT count(distinct day) n FROM daily").get().n,
      events,
    };
  } finally {
    if (!db) d.close();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
  const db = new DatabaseSync(file);
  const through = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Date.now());
  for (const id of Object.keys(stations)) {
    try {
      const r = await fetch(base + id + ".dly", {
        signal: AbortSignal.timeout(45000),
      });
      if (!r.ok) throw Error("HTTP " + r.status);
      console.log(id, saveDaily(db, id, await r.text(), through));
    } catch (e) {
      console.error(id, e.message);
      process.exitCode = 1;
    }
  }
  db.close();
}
