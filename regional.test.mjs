import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRegional, regional } from "./regional.mjs";
const row = (name, text) =>
  '<li class="closings__item"><span class="closings__title">' +
  name +
  '</span><span class="closings__body">' +
  text +
  "</span></li>";

test("matches neighboring districts and filters single schools", () => {
  const list = parseRegional(
    row("Ft. Zumwalt R-II School District", "Closed - Tomorrow") +
      row("St. Charles High School", "Closed") +
      row("Orchard Farm School District", "AMI Day") +
      row("Wentzville R-IV", "2-hour delay") +
      row("Francis Howell", "Closed"),
  );
  assert.deepEqual(
    list.slice(0, 4).map((r) => r.status),
    ["Closed", "AMI", "No listing", "Delayed"],
  );
  assert.equal(list[0].report, "Closed - Tomorrow");
  assert.equal(
    parseRegional(
      row("City of St. Charles School District", "Early release"),
    )[2].status,
    "Early release",
  );
});
test("retains conflicts and never treats missing entries as open", () => {
  const list = parseRegional(
    row("Fort Zumwalt", "Open") + row("Fort Zumwalt", "Closed"),
  );
  assert.equal(list[0].status, "Review");
  assert.ok(
    parseRegional("No active closings").every((r) => r.status === "No listing"),
  );
  assert.throws(() => parseRegional("Service unavailable"));
});
test("provider outage and stale responses have distinct errors", async () => {
  for (const r of [
    new Response("", { status: 503 }),
    new Response("No active closings", { headers: { Age: "1000" } }),
  ]) {
    const result = await regional(async () => r);
    assert.ok(result.error);
    assert.ok(result.districts.every((d) => d.status === "Unavailable"));
  }
});

import { areaListings, tickerState } from "./public/crawl.mjs";
test("full area ticker prioritizes FHSD and preserves advisory wording", () => {
  const other = row("Alton &amp; Area", "Opening 2 hours late - Tomorrow");
  const list = areaListings(other + row("Francis Howell", "AMI") + other);
  assert.deepEqual(list, [
    { name: "Francis Howell", report: "AMI" },
    { name: "Alton & Area", report: "Opening 2 hours late - Tomorrow" },
  ]);
  assert.throws(() => areaListings("<html>blocked</html>"));
});
test("ticker distinguishes an empty list from expired or failed feeds", () => {
  const feed = { checked: new Date(0).toISOString(), listings: [] };
  assert.match(tickerState(feed, 1).message, /No active/);
  assert.match(tickerState(feed, 600001).message, /unavailable/);
  assert.match(
    tickerState({ ...feed, error: "HTTP 503" }, 1).message,
    /unavailable/,
  );
});
