import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { classify, parseListings, parseFirstAlert, checkSources, backfillX } from "./social.mjs";

const now = Date.parse("2026-12-14T02:00:00Z");
const posted = "2026-12-14T01:50:00Z";
const mockX = {
  SNOW_X_ENABLED: "1",
  SNOW_X_BEARER: "fixture",
  SNOW_X_AUTHOR_ID: "456",
  SNOW_X_DAILY_REQUESTS: "4",
  SNOW_X_SPEND_CAP_CONFIRMED: "1",
  SNOW_X_ARCHIVE: "1",
};
const post = {
  id: "9876",
  created_at: posted,
  author_id: "456",
  text: "FHSD schools will be closed tomorrow due to snow.",
};
function fixtureDB(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return db;
}
const row = (name, body) =>
  '<li class="closings__item"><span class="closings__title">' +
  name +
  '</span><span class="closings__body">' +
  body +
  "</span></li>";
const feed =
  (listing, official = "District update. Schools open tomorrow.") =>
  async (url) => {
    if (url.includes("googlenews"))
      return new Response("<url><news:title>Other news</news:title></url>");
    if (url.includes("ksdk.com")) return new Response(listing);
    if (url.includes("fhsdschools.org"))
      return new Response(
        'Francis Howell School District<div role="alert">' +
          official +
          "</div>",
      );
    throw Error("unexpected URL");
  };

test("relative school dates use publication in Central time and never inferred crawl time", () => {
  assert.deepEqual(
    classify("Closed tomorrow", posted).map((x) => x.date),
    ["2026-12-14"],
  );
  assert.deepEqual(
    classify("Schools closed Monday and Tuesday", posted).map((x) => x.date),
    ["2026-12-14", "2026-12-15"],
  );
  assert.equal(classify("Closed tomorrow")[0].date, null);
  assert.equal(
    classify("Closed on January 4", "2026-12-31T21:00Z")[0].date,
    "2027-01-04",
  );
  assert.equal(classify("Closed on Jan. 5, 2023")[0].date, "2023-01-05");
  assert.throws(() => classify("Closed tomorrow", "invalid"));
});

test("classifies closure notices but never confirms them", () => {
  for (const [notice, status] of [
    ["Correction: schools will not be closed tomorrow.", "Open"],
    ["Schools are open tomorrow.", "Open"],
    ["Remote learning day", "AMI"],
    ["Schools are closed. Instead, this is an AMI day.", "AMI"],
    ["Dismissed early tomorrow", "Early release"],
    ["Two-hour delay", "Delayed"],
    ["The planned early release today has been cancelled.", "Review"],
    ["All schools closed tomorrow. The administration building will be open.", "Closed"],
    ["Schools closed due to snow. All evening events cancelled.", "Closed"],
    ["AMI is canceled, schools open.", "Review"],
    ["Schools are closed Monday and open Tuesday", "Review"],
    ["All elementary, middle and high schools are closed Tuesday", "Closed"],
    ["All FHSD buildings and offices are closed Tuesday", "Closed"],
    ["Schools closed Tuesday due to weather. If questions, contact FHSD.", "Closed"],
    ["FHSD will be an AMI day Tuesday. Students may log in at 9.", "AMI"],
    ["Schools may be closed tomorrow", "Review"],
  ]) {
    const [label] = classify(notice, posted);
    assert.equal(label.status, status, notice);
    assert.equal(label.confirmed, false);
  }
  for (const notice of [
    "Evening activities cancelled",
    "After-school games canceled",
    "Registration open",
    "Vacation Station will remain open today",
    "Francis Howell Central closed",
    "RT School closed",
    "Elementary students dismissed early",
  ])
    assert.equal(classify(notice, posted).length, 0, notice);
  assert.equal(classify("School might be closed", posted)[0].status, "Review");
  assert.equal(classify("Last year school closed", posted)[0].status, "Review");
  assert.equal(classify("School closed?", posted)[0].status, "Review");
});
test("KSDK ignores unrelated schools and rejects malformed lists", () => {
  assert.deepEqual(parseListings(row("Francis Howell North", "Closed")), []);
  assert.equal(
    parseListings(row("Francis Howell School District", "AMI"))[0].text,
    "AMI",
  );
  assert.throws(() => parseListings("bot challenge page"));
  assert.throws(() => parseListings(row("Francis Howell", "")));
});

test("conflicting notices, deduplication and corrected rows keep an audit trail", async (t) => {
  const db = fixtureDB(t);
  const opts = { env: {}, fetchFn: feed(row("Francis Howell", "Closed")) };
  const initial = await checkSources(db, now, opts);
  assert.equal(initial.conflicts.length, 1);
  assert.equal(
    initial.sources.find((s) => s.key === "x").state,
    "not configured",
  );
  await checkSources(db, now + 300000, opts);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM social_events").get().n, 2);
  const latest = await checkSources(db, now + 600000, {
    env: {},
    fetchFn: feed(row("Francis Howell", "Update: Open")),
  });
  assert.equal(latest.conflicts.length, 0);
  assert.ok(
    db
      .prepare(
        "SELECT supersedes FROM social_events WHERE provider='ksdk' AND correction=1",
      )
      .get().supersedes,
  );
});

test("unavailable differs from no match and transient errors honor Retry-After", async (t) => {
  const db = fixtureDB(t);
  let requests = 0;
  const opts = {
    env: {},
    fetchFn: async () => {
      requests++;
      return new Response("wait", {
        status: 429,
        headers: { "Retry-After": "600" },
      });
    },
  };
  const state = await checkSources(db, now, opts);
  assert.equal(state.report, null);
  assert.ok(state.error);
  assert.equal(state.sources[0].error, "HTTP 429");
  const count = requests;
  await checkSources(db, now + 300000, opts);
  assert.equal(requests, count);
  const recovered = await checkSources(db, now + 601000, {
    env: {},
    fetchFn: feed("No active closings", "Lunch today"),
  });
  assert.equal(recovered.sources[0].state, "no match");
  assert.equal(recovered.report, null);
  assert.equal(recovered.error, undefined);
});

test("manual checks can retry sources during provider backoff", async (t) => {
  const db = fixtureDB(t);
  let requests = 0;
  const failing = {
    env: {},
    fetchFn: async () => {
      requests++;
      return new Response("wait", {
        status: 429,
        headers: { "Retry-After": "600" },
      });
    },
  };
  const initial = await checkSources(db, now, failing);
  const attempted = requests;
  const skipped = await checkSources(db, now + 1000, failing);
  assert.equal(requests, attempted, "automatic checks honor provider backoff");
  assert.equal(skipped.checked, initial.checked, "last checked tracks a real source attempt");
  assert.equal(skipped.polled, new Date(now + 1000).toISOString());

  const retried = await checkSources(db, now + 1000, { ...failing, force: true });
  assert.ok(requests > attempted, "a manual check makes a fresh request");
  assert.equal(retried.checked, new Date(now + 1000).toISOString());
});

test("anonymous live feeds request cache revalidation", async (t) => {
  const db = fixtureDB(t);
  const headers = [];
  await checkSources(db, now, {
    env: {},
    fetchFn: async (_url, options) => {
      headers.push(options.headers);
      return new Response("temporarily unavailable", { status: 503 });
    },
  });
  assert.ok(headers.length >= 5);
  assert.ok(
    headers.every(
      (value) =>
        value["Cache-Control"] === "no-cache, max-age=0" &&
        value.Pragma === "no-cache",
    ),
  );
});

test("X recent search checks authors, detects removals and redacts post text", async (t) => {
  const db = fixtureDB(t);
  let xPost = post;
  const fallback = feed("No active closings", "Lunch today");
  const opts = {
    env: mockX,
    fetchFn: async (url) =>
      url.includes("api.x.com")
        ? Response.json(
            xPost
              ? { data: [xPost], meta: { result_count: 1 } }
              : { meta: { result_count: 0 } },
          )
        : fallback(url),
  };
  const state = await checkSources(db, now, opts);
  assert.match(state.report, /Closed/);
  assert.doesNotMatch(JSON.stringify(state), /fixture|due to snow/);
  xPost = null;
  assert.equal((await checkSources(db, now + 300000, opts)).report, null);
  xPost = { ...post, author_id: "12" };
  const forged = await checkSources(db, now + 600000, opts);
  assert.equal(
    forged.sources.find((s) => s.key === "x").error,
    "Unverified X result",
  );
  assert.equal(forged.report, null);
});

test("X archive is opt-in, paginates across empty pages and enforces request caps", async (t) => {
  const db = fixtureDB(t);
  let calls = 0;
  const options = {
    start: "2026-12-13T00:00:00Z",
    end: "2026-12-14T01:58:00Z",
    now,
    fetchFn: async (url) => {
      calls++;
      assert.match(url, /\/search\/all/);
      return Response.json(
        url.includes("next_token=page2")
          ? { meta: { result_count: 1 }, data: [post] }
          : { meta: { result_count: 0, next_token: "page2" } },
      );
    },
  };
  await assert.rejects(
    backfillX(db, { ...options, env: {} }),
    /not configured/,
  );
  assert.equal(calls, 0);
  const env = { ...mockX, SNOW_X_DAILY_REQUESTS: "2" };
  const reports = await backfillX(db, { ...options, env });
  assert.equal(reports[0].date, "2026-12-14");
  assert.equal(calls, 2);
  await assert.rejects(backfillX(db, { ...options, env }), /ceiling/);
  assert.equal(calls, 2);
});

test("public YouTube feeds verify channel identity, publication times and FHSD-specific titles", async (t) => {
  const db = fixtureDB(t);
  const fallback = feed("No active closings", "No announcement");
  const opts = {
    env: {},
    fetchFn: async (url) => {
      if (!url.includes("youtube.com")) return fallback(url);
      const channel = new URL(url).searchParams.get("channel_id");
      const title = channel.startsWith("UCZE")
        ? "FHSD schools closed tomorrow"
        : "Other schools in Missouri closed tomorrow";
      const upload = (stamp) =>
        "<entry><yt:channelId>" +
        channel +
        "</yt:channelId><yt:videoId>example</yt:videoId><title>" +
        title +
        "</title><published>" +
        stamp +
        "</published></entry>";
      return new Response(upload(posted) + upload("2025-12-12T14:00Z"));
    },
  };
  const state = await checkSources(db, now, opts);
  const videos = state.sources.filter((s) => s.channel);
  assert.equal(videos.length, 2);
  assert.equal(videos.flatMap((v) => v.reports).length, 1);
  assert.equal(videos.find((v) => v.official).reports[0].date, "2026-12-14");
});

test("offline import requires public references and timestamps, reruns are idempotent", async (t) => {
  const { importNotices } = await import("./social.mjs");
  const db = fixtureDB(t);
  const notice = {
    url: "https://www.fhsdschools.org/news/example",
    text: "Francis Howell Schools are closed tomorrow",
    publishedAt: posted,
  };
  assert.throws(
    () =>
      importNotices(db, [{ ...notice, url: "https://example.com/post" }], now),
    /public reference/,
  );
  assert.throws(
    () => importNotices(db, [{ ...notice, publishedAt: "2026-12-14" }], now),
    /timestamp/,
  );
  const a = importNotices(db, [notice], now);
  assert.equal(a[0].status, "Closed");
  assert.equal(a[0].confirmed, false);
  importNotices(db, [notice], now + 60000);
  assert.equal(db.prepare("SELECT count(*) n FROM social_events").get().n, 1);
});

test("nested district popup dates AMI without inventing a publication time", async (t) => {
  for (const weekday of ["Monday", "Tuesday"]) {
    const notice = '<div>District alert</div><div>AMI Day - ' + weekday +
      ', Dec. 14. All Francis Howell schools are closed and students will learn remotely.</div><div>After school activities are canceled.</div>';
    const result = await checkSources(fixtureDB(t), now, {
      env: {}, fetchFn: feed(row("Other", "Closed"), notice)
    });
    const [report] = result.sources.find(s => s.key === "district").reports;
    assert.equal(report.status, "AMI");
    assert.equal(report.date, weekday === "Monday" ? "2026-12-14" : null);
    assert.equal(report.publishedAt, null);
    assert.equal(report.confirmed, false);
  }
});

test("KMOV R-3 listing corroborates AMI without inventing announcement time", async (t) => {
  const db = fixtureDB(t);
  const entry = {
    forced_organization_name: "Francis Howell R-3",
    forced_status_name: "Virtual Learning Monday",
    state: "MISSOURI", forced_category_name: "SCHOOLS",
    expiration: "2026-12-14 11:00:00",
  };
  const opts = {env:{}, fetchFn:async url => {
    if (!url.includes("closings_KMOV.json")) return feed(row("Other","Closed"))(url);
    return Response.json([{record:[entry,
      {...entry,forced_organization_name:"Francis Howell North"},
      {...entry,expiration:"2026-12-14 04:00:00"},
    ]}]);
  }};
  const check = async time => (await checkSources(db,Date.parse(time),opts))
    .sources.find(s=>s.key==="firstalert");
  const result = await check("2026-12-14T05:25:00-06:00");
  assert.equal(result.reports.length,1);
  assert.equal(result.reports[0].date,"2026-12-14");
  assert.equal(result.reports[0].status,"AMI");
  assert.equal(result.reports[0].publishedAt,null);
  assert.equal(result.reports[0].confirmed,false);
  assert.equal((await check("2026-12-14T11:01:00-06:00")).state,"no match");
  assert.equal(parseListings(row("Francis Howell R-3","Virtual Learning")).length,1);
});

test("First Alert current empty export counts as a successful no-listing response", () => {
  const empty = JSON.stringify([
    {
      locations: [],
      num_closings: 0,
      export_type: "L1",
      source: "KMOV",
      run_date: "",
    },
  ]);
  assert.deepEqual(parseFirstAlert(empty, now), []);
  assert.throws(
    () => parseFirstAlert(empty.replace('"num_closings":0', '"num_closings":1'), now),
    /Unrecognized First Alert 4 list/,
  );
});

test("First Alert current locations export uses the same district and expiration validation", () => {
  const entry = {
    forced_organization_name: "Francis Howell R-3",
    forced_status_name: "Virtual Learning Monday",
    state: "MISSOURI",
    forced_category_name: "SCHOOLS",
    expiration: "2026-12-14 11:00:00",
  };
  const payload = JSON.stringify([
    {
      locations: [entry],
      num_closings: 1,
      export_type: "L1",
      source: "KMOV",
      run_date: "2026-12-14",
    },
  ]);
  const rows = parseFirstAlert(payload, Date.parse("2026-12-14T11:25:00Z"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].listingDate, "2026-12-14");
});
