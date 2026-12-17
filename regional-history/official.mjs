import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Individually reviewed, whole-district posts with an explicit school date.
// Exclude e.g. Jan 10 2025 which affected only high school.
const posts = [
  [7848247, "2025-01-06", "Closed"],
  [7856054, "2025-01-07", "AMI"],
  [7873092, "2025-01-08", "AMI"],
  [7888361, "2025-01-09", "AMI"],
  [8241145, "2025-02-12", "AMI"],
  [8303971, "2025-02-18", "AMI"],
  [8319382, "2025-02-19", "Closed"],
  [10753866, "2025-12-02", "AMI"],
  [11184245, "2026-01-26", "AMI"],
  [11208186, "2026-01-27", "AMI"],
  [12125541, "2026-04-27", "Early release"],
];
export function parseNotice(html, [id, day, status]) {
  const source = "https://www.fz.k12.mo.us/o/fzsd/live_feeds/" + id;
  const district = "Fort Zumwalt";
  const post = html.split('class="live-feed-post-info"')[1] || "";
  const date = post.match(/<p class="date"[^>]*>([^<]+)<\/p>/)?.[1];
  const author = post.match(/<p class="author"[^>]*>([^<]+)<\/p>/)?.[1];
  const body =
    post
      .match(/<div class="status"[^>]*><div[^>]*>([\s\S]+?)<\/div>/)?.[1]
      ?.replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ") || "";
  const [y, m, d] = day.split("-");
  const month = new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(day));
  const full = new Intl.DateTimeFormat("en-US", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(day));
  const stamp = new RegExp(
    "\\b(?:(?:" +
      month +
      "\\.?|" +
      full +
      ") " +
      +d +
      ", " +
      y +
      "|" +
      +m +
      "[-/]" +
      +d +
      "[-/](?:" +
      y +
      "|" +
      y.slice(2) +
      "))\\b",
    "i",
  );
  const expected = {
    "Early release": /will release .*? early/i,
    AMI: /(?:will be an AMI day|will use an AMI day)/i,
    Closed: /will be a traditional snow day/i,
  };
  if (
    !date ||
    author !== "Fort Zumwalt School District" ||
    !stamp.test(body) ||
    !expected[status]?.test(body)
  )
    throw Error("Review district source " + id);
  const reportedDay = new Date(date + " UTC").toISOString().slice(0, 10);
  if (
    reportedDay > day ||
    Date.parse(day) - Date.parse(reportedDay) > 3 * 86400000
  )
    throw Error("Check posting date " + id);
  return {
    district,
    day,
    status,
    source,
    weather:
      /inclement weather|hazardous|storm|weather conditions|severe weather/i.test(
        body,
      )
        ? true
        : null,
    reportedAt: null,
    reportedDay,
    evidence: "district-notice",
    verified: true,
    observed: false,
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const rows = [];
  for (const post of posts) {
    const r = await fetch(
      "https://www.fz.k12.mo.us/o/fzsd/live_feeds/" + post[0],
      { signal: AbortSignal.timeout(15000) },
    );
    if (!r.ok) throw Error("District feed HTTP " + r.status);
    rows.push(parseNotice(await r.text(), post));
  }
  const file = new URL("./notices.json", import.meta.url);
  if (process.argv.includes("--write"))
    writeFileSync(file, JSON.stringify(rows, null, 2) + "\n");
  else if (
    JSON.stringify(rows) !== JSON.stringify(JSON.parse(readFileSync(file)))
  )
    throw Error("District notices changed, review before updating.");
  console.log("Verified " + rows.length + " official district notices.");
}
