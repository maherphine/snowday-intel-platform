import test from "node:test";
import assert from "node:assert/strict";
import { radarCache } from "./radar-loop.mjs";
import { roadReport, ruralMap, snowComparison, snowAmount, modelName } from "./public/conditions.mjs";

const start = Date.parse("2026-12-15T19:30Z");
const minute = 60000;
const iso = (ago) => new Date(start - ago * minute).toISOString();

test("station radar requests are shared, use the actual file update, and stop on stale data", async () => {
  let now = start, calls = 0;
  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
  const read = radarCache({
    clock: () => now,
    fetchFn: async (url) => {
      assert.match(url, /KLSX_loop\.gif$/);
      calls++;
      if (calls > 2) throw Error("offline");
      return new Response(gif, { headers: {
        "Content-Type": "image/gif", "Last-Modified": iso(5),
      }});
    },
  });
  const [a, b] = await Promise.all([read(), read()]);
  assert.equal(calls, 1);
  assert.equal(a.updated, start - 5 * minute);
  assert.equal(a, b);
  now += 6 * minute;
  assert.equal((await read()).updated, a.updated);
  assert.equal(calls, 2);
  now += 10 * minute;
  assert.equal(await read(), null);
});

test("non-GIF, truncated and future station products are withheld", async () => {
  for (const [type, data, stamp] of [
    ["text/html", "bad", iso(2)],
    ["image/gif", "GIF89a", iso(2)],
    ["image/gif", "GIF89a12345678;", iso(-30)],
    ["image/gif", "GIF89a12345678;", iso(30)],
  ]) {
    const read = radarCache({ clock: () => start, fetchFn: async () =>
      new Response(data, {headers:{"Content-Type":type,"Last-Modified":stamp}}) });
    assert.equal(await read(),null);
  }
});

test("TV and desktop distinguish last reports from current or missing observations", () => {
  const road = { reportedCondition:"mostly clear", observedAt:iso(120), expiresAt:iso(-10) };
  assert.deepEqual(roadReport(road,start), {
    current:false, label:"Last reported mostly clear", age:"2h 0m ago",
  });
  assert.equal(roadReport({...road,observedAt:iso(119)},start).current,true);
  assert.equal(roadReport({...road,observedAt:iso(10),stale:true},start).current,false);
  assert.equal(roadReport({...road,observedAt:iso(-5)},start).label,"No report");
  assert.equal(roadReport({...road,observedAt:null},start).age,null);
  const winter = { checkedAt:iso(12), areas:[{name:"New Melle", segmentCount:4, worstCondition:"covered"}] };
  assert.equal(ruralMap(winter,start).length,1);
  assert.equal(ruralMap(winter,start+18*minute).length,0);
  assert.equal(ruralMap({...winter, error:"failed"},start).length,0);
});

test("snow comparison excludes old and incomplete data, including stale zeroes", () => {
  const row = { name:"HRRR", snow:0, checked:iso(10) };
  assert.equal(modelName(row.name),"US short-range · HRRR");
  const none = snowComparison([{...row,stale:true},{...row,checked:iso(60)},{...row,snow:null}],start);
  assert.equal(none.range,"—");
  assert.equal(none.count,0);
  const pair = [row, {...row,name:"ICON"}];
  assert.equal(snowComparison(pair,start).summary,"2 forecasts show no snow");
  assert.equal(snowAmount(.04),"<0.1″");
  const mixed = snowComparison([...pair,{...row,name:"GFS",snow:2.75}], start);
  assert.match(mixed.summary,/disagree/);
  assert.equal(mixed.range,"0″ – 2.75″");
});
