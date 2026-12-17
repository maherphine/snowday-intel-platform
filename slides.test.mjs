import test from "node:test";
import assert from "node:assert/strict";
import { nextSlide, paginate } from "./public/crawl.mjs";

test("rotation wraps and skips unavailable views", () => {
  const views = [0, 1, 2, 6];
  assert.equal(nextSlide(2, views), 6);
  assert.equal(nextSlide(6, views), 0);
  assert.equal(nextSlide(0, views, -1), 6);
  assert.equal(nextSlide(3, views), 0);
  assert.equal(nextSlide(0, []), null);
});

test("fixed pages retain all corridor reports and reject invalid sizes", () => {
  const items = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual(paginate(items, 4).map((page) => page.length), [4, 4, 3]);
  assert.deepEqual(paginate(items, 4).flat(), items);
  assert.deepEqual(paginate([], 4), [[]]);
  assert.throws(() => paginate(items, 0), RangeError);
});

test("TV view shares its shell with the packaged display and serves the local modules", async t => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { readFile } = await import("node:fs/promises");
  const proc = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, SNOW_TEST: "1", PORT: "0", NO_FETCH: "1" },
  });
  t.after(() => proc.kill());
  const url = String((await once(proc.stdout, "data"))[0]).trim().split(" ").at(-1);
  const [page, shell, ...assets] = await Promise.all([
    fetch(url + "/?tv").then(r => r.text()), readFile("tv/index.html", "utf8"),
    ...["tv.mjs", "sky.mjs", "display.css", "road-map.mjs", "crawl.mjs", "conditions.mjs", "api/tv"].map(p=>fetch(url+"/"+p)),
  ]);
  assert.equal(page, shell);
  const ids = Array.from(page.matchAll(/\sid="([^"]+)"/g), m=>m[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(page.match(/class="screen"/g).length, 10);
  assert.match(page, /id="trials".*?class="screen"/);
  assert.doesNotMatch(page, /ticker|marquee|standaloneRadar|Scenario scores/i);
  assert.match(page, /id="radarView"[\s\S]*id="radar"[\s\S]*id="districtMap"[\s\S]*id="operationsMap"/);
  assert.match(page, /How much snow by 9 AM/);
  assert.ok(assets.every(r=>r.ok));
  assert.match(assets[2].headers.get("content-type"), /text\/css/);
  assert.equal((await assets.at(-1).json()).weatherRetrievedAt, null);
});

test("the living room scene changes with daylight and precipitation, never interpolating feed text", async () => {
  const { landscape, skyMode, weatherSymbol } = await import("./public/sky.mjs");
  assert.notEqual(landscape(false), landscape(true));
  assert.equal(skyMode("Light Snow"),"snow");
  assert.equal(skyMode("Freezing Rain"),"rain");
  assert.equal(skyMode("Overcast"),"cloud");
  assert.equal(skyMode(""), "unknown");
  assert.doesNotMatch(weatherSymbol("<script>snow</script>"), /script/);
  assert.equal(weatherSymbol(""), "");
  assert.notEqual(landscape(true, "snow"), landscape(true,"cloud"));
});
