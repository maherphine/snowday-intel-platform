import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { district } from "../districts.mjs";

const decoder = fileURLToPath(new URL("./decode.py", import.meta.url));
const cache = fileURLToPath(new URL("./.cache/", import.meta.url));
const host = "https://noaa-ndfd-pds.s3.amazonaws.com/";
const iso = (ms) => new Date(ms).toISOString();
const fields = { temp: "YEUZ98", snow: "YSUZ98", iceaccum: "YZUZ98" };
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw Error(url + " returned " + r.status);
  return r;
}

export async function observations(year, station = "USW00013994") {
  if (!/^\d{4}$/.test(year) || !/^USW\d{8}$/.test(station))
    throw Error("Invalid station or year");
  const source =
    "https://noaa-ghcnh-pds.s3.amazonaws.com/hourly/access/by-year/" +
    year +
    "/psv/GHCNh_" +
    station +
    "_" +
    year +
    ".psv";
  const r = await get(source),
    body = await r.text(),
    digest = sha(body);
  const [header, ...rows] = body.trim().split(/\r?\n/);
  const columns = header.split("|");
  const required = [
    "STATION",
    "Station_name",
    "DATE",
    "LATITUDE",
    "LONGITUDE",
    "temperature",
    "temperature_Quality_Code",
    "temperature_Report_Type",
    "dew_point_temperature",
    "dew_point_temperature_Quality_Code",
    "visibility",
  ];
  const idx = required.map((k) => columns.indexOf(k));
  if (idx.slice(0, 8).includes(-1)) throw Error("Unsupported GHCNh layout");
  const out = [];
  const retrievedAt = iso(Date.now());
  for (const row of rows) {
    const parts = row.split("|");
    const [id, name, time, lat, lon, t, tq, report, dew, dq, visibility] =
      idx.map((i) => parts[i]);
    if (id !== station || !time || !Number.isFinite(Date.parse(time + "Z")))
      throw Error("Invalid station row");
    out.push({
      kind: "observation",
      source,
      digest,
      station,
      name,
      lat: Number(lat),
      lon: Number(lon),
      report,
      at: iso(Date.parse(time + "Z")),
      c: t ? Number(t) : null,
      quality: tq,
      dewC: dew ? Number(dew) : null,
      dewQuality: dq,
      visibility: visibility || null,
      retrievedAt,
      availableAt: null,
    });
  }
  return out;
}

// Prefer the latest operational WMO issue whose object existed before the requested cutoff.
export async function grid(field, cutoff, midnight) {
  const code = fields[field];
  if (!code) throw Error("Unknown field");
  const date = iso(cutoff - 3600000)
    .slice(0, 10)
    .replaceAll("-", "/");
  const index = await (
    await get(
      host +
        "?list-type=2&prefix=wmo/" +
        field +
        "/" +
        date +
        "/" +
        code +
        "_KWBN_",
    )
  ).text();
  const options = [
    ...index.matchAll(
      /<Key>([^<]+)<\/Key><LastModified>([^<]+)<\/LastModified>.*?<Size>(\d+)<\/Size>/g,
    ),
  ]
    .map(([, key, available, size]) => ({
      key,
      available: Date.parse(available),
      size: Number(size),
    }))
    .filter((r) => r.available <= cutoff && r.available >= cutoff - 3 * 3600000)
    .sort((a, b) => b.available - a.available);
  if (!options.length)
    throw Error("No recent " + field + " archive at " + iso(cutoff));
  const { key, available, size } = options[0];
  if (!/^wmo\/[a-z]+\/\d{4}\/\d\d\/\d\d\/[A-Z0-9_]+$/.test(key) || size > 100e6)
    throw Error("Unexpected NOAA object");
  const source = host + key;
  const file = cache + key.split("/").at(-1);
  await mkdir(cache, { recursive: true });
  let buffer;
  try {
    buffer = await readFile(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (buffer?.length !== size) {
    buffer = Buffer.from(await (await get(source)).arrayBuffer());
    if (buffer.length !== size) throw Error("Truncated NOAA object");
    await writeFile(file, buffer);
  }
  const digest = sha(buffer);
  const rows = decode([{
    file, field,
    start: midnight / 1000 - (field === "snow" ? 6 * 3600 : 0),
    end: midnight / 1000 + 16 * 3600,
  }]);
  const retrievedAt = iso(Date.now());
  return rows
    .map(({ job, coordinateCells, decoder, ...row }) => {
      const availableAt = iso(Math.max(available, Date.parse(row.issued)));
      // Preserve the field order used by the append-only cache repair.
      return {
        ...row,
        kind: "forecast",
        source,
        digest,
        availableAt,
        retrievedAt,
        objectModifiedAt: iso(available),
        locations: district.locations.map((a) => a[0]),
        coordinateCells,
        decoder,
      };
    })
    .filter((r) => Date.parse(r.availableAt) <= cutoff);
}

function decode(jobs) {
  const result = spawnSync(process.env.PYTHON || "python", [decoder], {
    encoding: "utf8",
    timeout: Math.min(900000, 90000 * jobs.length),
    maxBuffer: 16 * 1024 * 1024,
    input: JSON.stringify({ locations: district.locations, jobs }),
  });
  if (result.error || result.status || !result.stdout)
    throw Error(result.error?.message || result.stderr || "No matching GRIB messages");
  return result.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
}

// Rebuild only the exact periods previously imported. Keep the original
// availability timestamps and source hashes and append corrected evidence.
export async function redecode(records) {
  const groups = Object.groupBy(records, (r) => r.digest);
  const jobs = [];
  for (const [key, rows] of Object.entries(groups)) {
    const { source, field } = rows[0];
    const name = source.split("/").at(-1);
    if (!source.startsWith(host + "wmo/") || !/^[A-Z0-9_]+$/.test(name))
      throw Error("Invalid NOAA cache reference");
    const file = cache + name;
    if (sha(await readFile(file)) !== key) throw Error("Cache digest mismatch for " + name);
    jobs.push({
      file, field, key,
      start: Math.min(...rows.map((r) => Date.parse(r.start))) / 1000,
      end: Math.max(...rows.map((r) => Date.parse(r.end))) / 1000 + 1,
    });
  }
  if (!jobs.length) return [];
  const identity = (r, digest) => [digest, r.field, r.issued, r.start, r.end].join("|");
  const decoded = new Map(decode(jobs).map(({ job, ...r }) => [identity(r, job), r]));
  return records.map((r) => {
    const next = decoded.get(identity(r, r.digest));
    if (!next || next.grid !== r.grid || next.unit !== r.unit ||
        JSON.stringify(r.locations) !== JSON.stringify(district.locations.map(([name]) => name)))
      throw Error("Unmatched archived forecast " + r.source + " " + r.start);
    return { ...r, ...next };
  });
}
