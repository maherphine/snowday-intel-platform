import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { regionalHistory, compile } from "./index.mjs";
import { article, key } from "./extract.mjs";
import { identify } from "./districts.mjs";
import { parseNotice } from "./official.mjs";
import reports from "./reports.json" with { type: "json" };

test("Public lists retain dated evidence without inventing district timestamps or open days", () => {
  const { rows, summary } = regionalHistory();
  const distinct = new Set(rows.map((r) => r.district + "|" + r.day));
  assert.equal(distinct.size, summary.total);
  assert.ok(summary.total >= 9);
  assert.equal(summary.verified + summary.reportedOnly, rows.length);
  assert.ok(rows.every((r) => !r.eligible && r.announcedAt === null));
  assert.ok(
    rows
      .filter((r) => r.status === "Open")
      .every((r) => r.observed && r.evidence === "operations-report"),
  );
  assert.ok(rows.every((r) => !["Saturday", "Sunday"].includes(r.weekday)));
  assert.ok(
    rows.some(
      (r) => r.status === "Delayed" && r.district === "Parkway" && r.observed,
    ),
  );
  assert.equal(
    rows.find((r) => r.day === "2025-01-06" && r.district === "Francis Howell")
      .evidence,
    "district-retrospective",
  );
  for (const page of reports)
    assert.equal(
      createHash("sha256").update(JSON.stringify(page.labels)).digest("hex"),
      page.checksum,
    );
});

test("Known aliases require a district-level match, with explicit adjacent dates", () => {
  assert.equal(
    identify(key("Orchard Farm R-V School District")),
    "Orchard Farm",
  );
  assert.equal(identify(key("Rockwood School District K-8")), undefined);
  assert.equal(identify(key("St. Charles Community College")), undefined);
  const html =
    '<time datetime="2022-02-02T05:07:00-06:00"></time><div class="entry-content"><li><strong>Wentzville R-4</strong>Closed Today and Tomorrow</li><li>Parkway After School Activities Cancelled</li></div><!-- .entry-content -->';
  assert.deepEqual(
    article(html, 9).map((r) => r.day),
    ["2022-02-02", "2022-02-03"],
  );
  assert.throws(() => article(html, 0), /article date/);
});
test("Rejected weekends and conflicts do not silently enter the database", () => {
  const fact = {
    district: "Test",
    day: "2026-01-26",
    status: "AMI",
    source: "https://example.org/",
  };
  assert.throws(
    () => compile([], [fact, { ...fact, status: "Closed" }]),
    /conflict/,
  );
  assert.throws(
    () => compile([], [{ ...fact, day: "2026-01-25" }]),
    /school-day/,
  );
});
test("Official feed requires the reviewed author, date and action", () => {
  const item =
    '<div class="live-feed-post-info"><p class="date">January 25, 2026</p><p class="author">Fort Zumwalt School District</p><div class="status"><div>Monday, Jan. 26, 2026, will be an AMI day in FZSD.</div></div>';
  const post = [11184245, "2026-01-26", "AMI"];
  assert.equal(parseNotice(item, post).reportedDay, "2026-01-25");
  assert.throws(() => parseNotice(item.replace("Fort Zumwalt", "Test"), post));
  assert.throws(() => parseNotice(item.replace("26, 2026", "25, 2026"), post));
  assert.throws(() =>
    parseNotice(item.replace("will be", "will not be"), post),
  );
});
