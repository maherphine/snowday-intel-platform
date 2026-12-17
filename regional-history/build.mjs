import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { identify } from "./districts.mjs";
import { article, days } from "./extract.mjs";
const sources = JSON.parse(
  readFileSync(new URL("./sources.json", import.meta.url)),
);
if (days.length !== sources.length) throw Error("Article coverage mismatch");
const pages = sources.map((source, i) => {
  const html = readFileSync(
    new URL("./.cache/" + i + ".html", import.meta.url),
    "utf8",
  );
  const items = article(html, i);
  const labels = {};
  for (const { day, status, key } of items) {
    const district = identify(key);
    if (!district) continue;
    if ([0, 6].includes(new Date(day).getUTCDay()))
      throw Error("Unexpected weekend");
    labels[day] ??= {};
    labels[day][status] ??= [];
    labels[day][status].push(district);
  }
  if (!items.length || !Object.keys(labels).length)
    throw Error("No data parsed for " + source);
  return {
    source,
    reportedAt: items[0].postedAt,
    weather: [1, 12, 14, 15].includes(i) ? null : true,
    checksum: createHash("sha256").update(JSON.stringify(labels)).digest("hex"),
    labels,
  };
});
const target = new URL("./reports.json", import.meta.url);
if (process.argv.includes("--write"))
  writeFileSync(target, JSON.stringify(pages, null, 2) + "\n");
else {
  const saved = JSON.parse(readFileSync(target));
  if (JSON.stringify(pages) !== JSON.stringify(saved))
    throw Error(
      "Archive changed. Review source dates and content before --write.",
    );
  console.log("All regional article imports reproduced.");
}
