import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { createLedger, browse, saveReview } from "./evidence.mjs";
import { validatePanel, roles } from "./panel.mjs";
test("Regional review needs evidence, distinguishes first notice and excludes reversals", () => {
  const db = new DatabaseSync(":memory:");
  createLedger(db);
  const query = (q) => browse(db, new URLSearchParams(q));
  const input = {
    district: "St. Charles",
    day: "2022-01-12",
    scheduled: true,
    status: "Open",
    weather: false,
    source: "https://example.org/test",
  };
  const now = Date.parse("2026-01-01");
  for (const patch of [
    { weather: true },
    { scheduled: false },
    { source: "javascript:void(0)" },
    { announcedAt: "2022-01-12T11:00Z" },
    { district: "Francis Howell" },
  ])
    assert.throws(() => saveReview(db, { ...input, ...patch }, now));
  assert.equal(saveReview(db, input, now).eligible, false);
  assert.equal(
    query({ q: input.day, filter: "verified" }).rows.find(
      (r) => r.district === input.district,
    ).status,
    "Open",
  );
  saveReview(
    db,
    {
      ...input,
      status: "Closed",
      weather: true,
      firstVerified: true,
      announcedAt: "2022-01-12T11:00Z",
      announcementChannels: ["website", "facebook"],
    },
    now + 1,
  );
  assert.equal(
    query({ filter: "correction", q: input.day }).rows.find(
      (r) => r.district === input.district,
    ).eligible,
    false,
  );
  for (let n = 1; n <= 26; n++)
    saveReview(db, { ...input, day: new Date(Date.UTC(2021, 0, n * 7)).toISOString().slice(0,10) }, now);
  assert.equal(query({}).rows.length, 25);
  assert.equal(query({ offset: 25 }).rows.length, query({}).total - 25);
  db.close();
});
test("Review avoids invented warmth, percentages and unsupported district judgements", () => {
  const { roles: notes } = validatePanel(
    {
      Weather: "Schools are closed 100%",
      Challenge: "Lower impacts likely due to warm temperatures.",
      District: "District always closes early.",
    },
    {},
  );
  assert.equal(Object.keys(notes).length, roles.length);
  assert.doesNotMatch(JSON.stringify(notes), /100%|warm|always/);
  assert.match(notes.District, /cannot support/);
});
