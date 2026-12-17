import test from "node:test";
import assert from "node:assert/strict";
import {
  schoolTarget,
  schoolDay,
  calendarAt,
  parseCalendarCSV,
} from "./calendar.mjs";
test("district calendar handles holidays, breaks and both academic years", () => {
  const target = (iso) => schoolTarget(Date.parse(iso));
  assert.equal(target("2026-12-22T14:59Z"), "2026-12-22");
  assert.equal(target("2026-12-22T15:00Z"), "2027-01-06");
  assert.equal(target("2027-03-19T14:00Z"), "2027-03-30");
  assert.equal(target("2027-05-29T01:00Z"), "2027-08-23");
  assert.equal(target("2027-12-24T07:00Z"), "2028-01-05");
  assert.equal(schoolDay("2027-01-15").reason, "Partial day");
  assert.equal(schoolDay("2027-04-06").scheduled, false);
  assert.equal(schoolDay("2028-02-29").scheduled, true);
  assert.equal(calendarAt(Date.parse("2030-01-14T07:00Z")).verified, false);
});
test("clock changes do not shift target day", () => {
  assert.equal(schoolTarget(Date.parse("2027-03-14T08:00Z")), "2027-03-15");
  assert.equal(schoolTarget(Date.parse("2026-11-01T07:00Z")), "2026-11-02");
});
test("a recorded school decision advances to the next scheduled day before the normal cutoff", () => {
  assert.equal(schoolTarget(Date.parse("2026-12-14T11:00Z")), "2026-12-14");
  assert.equal(schoolTarget(Date.parse("2026-12-14T11:00Z"), true), "2026-12-15");
  assert.equal(schoolTarget(Date.parse("2026-12-11T14:00Z"), true), "2026-12-14");
});
test("reviewed exceptions require a source and unique valid dates", () => {
  const header = "date,status,reason,source\n";
  const sample = "2027-06-01,makeup,Added day,https://example.org/calendar";
  assert.equal(
    parseCalendarCSV(header + sample).get("2027-06-01").scheduled,
    true,
  );
  for (const bad of [
    sample + "\n" + sample,
    sample.replace("06-01", "02-30"),
    sample.replace("https", "file"),
    sample.replace("makeup", "holiday"),
  ])
    assert.throws(() => parseCalendarCSV(header + bad));
});
