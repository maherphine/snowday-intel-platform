import { regionalHistory } from "./regional-history/index.mjs";
import { district } from "./districts.mjs";
import { local, dayCheck } from "./historical/archive.mjs";
const statusSet = ["Open", "Closed", "AMI", "Delayed", "Early release"];
export function createLedger(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS regional_review(id INTEGER PRIMARY KEY,district TEXT,day TEXT,recorded TEXT,payload TEXT,unique(district,day,recorded))",
  );
}
export function saveReview(db, input, now = Date.now()) {
  const {
    day,
    district: name,
    status,
    weather,
    source,
    announcedAt,
    scheduled,
    firstVerified,
    announcementChannels = [],
  } = input;
  dayCheck(day);
  const existing = regionalHistory().rows.find((r) => r.district === name);
  if (!existing || name === district.name)
    throw Error("For FHSD use the district decision form.");
  if (
    scheduled !== true ||
    !statusSet.includes(status) ||
    typeof weather !== "boolean" ||
    typeof source !== "string" ||
    source.length > 1500 ||
    !/^https:\/\//.test(source)
  )
    throw Error(
      "Confirm the school day, outcome, weather cause and public HTTPS source.",
    );
  const url = new URL(source);
  if (url.username || url.password) throw Error("Use a public evidence link");
  if (local(day) > now) throw Error("Only historical dates can be reviewed");
  if (status === "Open" && weather)
    throw Error("An open day cannot be a weather disruption.");
  if (
    announcedAt &&
    (firstVerified !== true ||
      !Array.isArray(announcementChannels) ||
      !announcementChannels.length ||
      announcementChannels.some(
        (channel) =>
          !["email", "text", "phone", "website", "facebook", "x", "other"].includes(channel),
      ) ||
      typeof announcedAt !== "string" ||
      !/(Z|[+-]\d\d:\d\d)$/.test(announcedAt) ||
      !(
        Date.parse(announcedAt) <= Math.min(now, local(day, 24)) &&
        Date.parse(announcedAt) >= local(day, -72)
      ))
  )
    throw Error(
      "Verify first disclosure and the time zone, or leave the time blank.",
    );
  const record = {
    day,
    district: name,
    tier: existing.tier,
    status,
    weather,
    scheduled,
    source: url.href,
    verified: true,
    observed: true,
    confirmedAt: new Date(now).toISOString(),
    announcedAt: announcedAt ? new Date(announcedAt).toISOString() : null,
    announcementTimeVerified: Boolean(announcedAt && firstVerified === true),
    announcementChannels: Array.isArray(announcementChannels)
      ? [...new Set(announcementChannels)]
      : [],
    evidence: "analyst review",
    eligible: Boolean(
      announcedAt &&
        firstVerified === true &&
        Array.isArray(announcementChannels) &&
        announcementChannels.length,
    ),
  };
  db.prepare(
    "INSERT INTO regional_review(district,day,recorded,payload) VALUES(?,?,?,?)",
  ).run(name, day, record.confirmedAt, JSON.stringify(record));
  return record;
}
export function mergedReviews(db) {
  const original = regionalHistory();
  const key = (r) => r.district + "|" + r.day;
  const values = new Map(original.rows.map((r) => [key(r), r]));
  for (const row of db
    .prepare("SELECT payload FROM regional_review ORDER BY id")
    .iterate()) {
    const r = JSON.parse(row.payload),
      old = values.get(key(r));
    const changed =
      old?.verified &&
      (old.status !== r.status ||
        old.correction ||
        (old.announcedAt &&
          r.announcedAt &&
          Date.parse(old.announcedAt) !== Date.parse(r.announcedAt)));
    if (changed) {
      r.correction = true;
      r.eligible = false;
    }
    values.set(key(r), r);
  }
  const rows = [...values.values()];
  return {
    summary: {
      ...original.summary,
      total: rows.length,
      verified: rows.filter((r) => r.verified).length,
      reportedOnly: rows.filter((r) => !r.verified).length,
    },
    rows,
  };
}
export function browse(db, params) {
  const { rows } = mergedReviews(db);
  const q = (params.get("q") || "").toLowerCase().trim();
  const filter = params.get("filter");
  const matches = rows
    .filter(
      (r) =>
        (!q ||
          (r.day + " " + r.district + " " + r.status)
            .toLowerCase()
            .includes(q)) &&
        (filter === "verified"
          ? r.verified
          : filter === "reports"
            ? !r.verified
            : filter === "core"
              ? r.tier === "core"
              : filter === "correction"
                ? r.correction
                : true),
    )
    .sort(
      (a, b) =>
        b.day.localeCompare(a.day) || a.district.localeCompare(b.district),
    );
  const offset = Math.max(0, Number.parseInt(params.get("offset")) || 0);
  return {
    total: matches.length,
    offset,
    rows: matches.slice(offset, offset + 25),
    districts: [...new Set(rows.map((r) => r.district))]
      .filter((n) => n !== district.name)
      .sort(),
  };
}
