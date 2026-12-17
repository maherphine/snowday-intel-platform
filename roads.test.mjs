import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRoads, ageRoads, fetchRouteReports } from "./roads.mjs";

const table = (s) =>
  '<table class="wrc-table"><tbody>' + s + "</tbody></table>";
const row = (
  route = "D",
  county = "St. Charles",
  condition = "PARTLY COVERED",
  timestamp = "12-13-2026 at 03:12 PM",
  endpoints = "RT T TO MO 94",
) =>
  '<tr><td><img alt="route"><div>' +
  route +
  "</div></td><td>" +
  endpoints.replace(" TO ", " (" + county + ") TO ") +
  " (" +
  county +
  ")</td><td><span>" +
  condition +
  "</span></td><td>" +
  timestamp +
  "</td></tr>";
const now = Date.parse("2026-12-13T22:00Z");

test("winter report identifies exact corridors, ignores other counties and construction", () => {
  const result = parseRoads(
    row("D", "St. Charles", "CLOSED") +
      table(
        row("D", "Warren", "COVERED") +
          row() +
          row("94", "St. Charles", "CLEAR", undefined, "IS 70 TO RT J") +
          row(
            "DD",
            "St. Charles",
            "MOSTLY CLEAR",
            undefined,
            "US 40 / 61 TO Diehr Rd",
          ),
      ),
    now,
  );
  assert.equal(result.freshCount, 3);
  assert.equal(result.worst, "partly covered");
  const d = result.segments.find((segment) => segment.corridorId === "route-d");
  const dd = result.segments.find((segment) => segment.corridorId === "route-dd");
  const rural94 = result.segments.find((segment) => segment.corridorId === "mo94-70-j");
  assert.equal(d.observedAt, "2026-12-13T21:12:00.000Z");
  assert.equal(dd.condition, "mostly clear");
  assert.equal(rural94.condition, "clear");
  const later = ageRoads(result, now + 2 * 3600000);
  assert.equal(later.freshCount, 0);
  assert.equal(later.worst, "unknown");
  assert.equal(
    later.segments.find((segment) => segment.corridorId === "route-d").reportedCondition,
    "partly covered",
  );
});
test("FHSD reporting includes major state highways and exact split corridor segments", () => {
  const result = parseRoads(
    table(
      row("64", "St. Charles", "MOSTLY CLEAR", "12-13-2026 at 03:12 PM", "IS 70 TO ST. LOUIS COUNTY LINE") +
        row("70", "St. Charles", "CLEAR", "12-13-2026 at 03:12 PM", "RT W / T TO ST. LOUIS COUNTY LINE") +
        row("364", "St. Charles", "PARTLY COVERED", "12-13-2026 at 03:12 PM", "RT N TO MO 94") +
        row("364", "St. Charles", "COVERED", "12-13-2026 at 03:12 PM", "MO 94 TO MISSOURI RIVER (ST. LOUIS COUNTY LINE)") +
        row("94", "St. Charles", "MOSTLY CLEAR", "12-13-2026 at 03:12 PM", "RT J TO US 67") +
        row("K", "St. Charles", "CLEAR", "12-13-2026 at 03:12 PM", "IS 70 TO US 40 / 61") +
        row("N", "St. Charles", "CLEAR", "12-13-2026 at 03:12 PM", "RT T TO MO 94") +
        row("370", "St. Charles", "COVERED", "12-13-2026 at 03:12 PM", "IS 70 TO MISSOURI RIVER"),
    ),
    now,
  );
  const byId = new Map(result.segments.map((segment) => [segment.corridorId, segment]));
  assert.equal(byId.get("i64").name, "I-64");
  assert.equal(byId.get("i70").name, "I-70");
  assert.equal(byId.get("mo364-n-94").condition, "partly covered");
  assert.equal(byId.get("mo364-94-river").condition, "covered");
  assert.equal(byId.get("mo94-j-us67").condition, "mostly clear");
  assert.equal(byId.get("route-k").corridorCategory, "district connector");
  assert.equal(byId.get("route-n").condition, "clear");
  assert.equal(byId.get("mo94-70-j").condition, "unknown");
  assert.equal(byId.get("route-d").condition, "unknown");
  assert.equal(byId.get("route-dd").condition, "unknown");
  assert.equal(byId.has("route-370"), false);
});
test("DST, future and ambiguous road evidence fail closed", () => {
  function sample(stamp, t) {
    return parseRoads(
      table(row("D", "St. Charles", "CLEAR", stamp)),
      Date.parse(t),
    ).segments.find((segment) => segment.corridorId === "route-d");
  }
  assert.equal(
    sample("06-30-2026 at 12:03 AM", "2026-06-30T05:12Z").observedAt,
    "2026-06-30T05:03:00.000Z",
  );
  assert.equal(
    sample("12-13-2026 at 12:03 PM", "2026-12-13T17:00Z").condition,
    "unknown",
  );
  assert.equal(
    sample("03-08-2026 at 02:30 AM", "2026-03-08T09:00Z").observedAt,
    null,
  );
  assert.throws(() => parseRoads(table(row() + row()), now));
  assert.throws(() => parseRoads("<html>error</html>", now));
  assert.throws(() => parseRoads(table(row("Z")), now));
});

test("MoDOT timer checks again five minutes after starting even with network latency", async () => {
  let clock = now, calls = 0;
  const request = () => fetchRouteReports(async () => {
    calls++;
    clock += 2500;
    return new Response(table(row()), {
      headers: calls === 2 ? {"Retry-After":"600"} : {},
    });
  }, () => clock);
  const a = await request();
  clock = now + 299999;
  assert.equal(await request(), a);
  clock = now + 300000;
  const b = await request();
  assert.equal(calls, 2);
  assert.notEqual(a.checked, b.checked);
  assert.equal(a.segments[9].observedAt, b.segments[9].observedAt);
  clock = now + 600000;
  assert.equal(await request(), b);
  assert.equal(calls, 2);
});
