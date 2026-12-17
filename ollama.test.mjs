import test from "node:test";
import assert from "node:assert/strict";
import { available, localAnalyst, generate } from "./ollama.mjs";
test("skip when the PC has little headroom", () => {
  const ram = 12 * 1024 ** 3;
  assert.ok(available(ram, 5000, 5));
  for (const args of [
    [ram / 4, 5000, 5],
    [ram, 2500, 5],
    [ram, 5000, 50],
    [ram, NaN, 0],
  ])
    assert.equal(available(...args), false);
});
test("Ollama generation is loopback only, bounded and unloaded", async () => {
  const ask = async (url, opts) => {
    assert.equal(url, "http://127.0.0.1:11434/api/generate");
    const b = JSON.parse(opts.body);
    assert.equal(b.keep_alive, 0);
    assert.equal(b.options.num_thread, 4);
    assert.equal(b.options.num_ctx, 2048);
    return Response.json({ response: "Snowfall amounts remain uncertain." });
  };
  assert.match(await generate({}, ask), /uncertain/);
  await assert.rejects(
    generate({}, async () =>
      Response.json({ response: "Schools will close." }),
    ),
  );
});
test("weather-only analysis skips busy hardware, deduplicates and discards a changed forecast", async () => {
  let t = Date.now(),
    busy = true,
    calls = 0;
  const state = {
    checkedAt: new Date(t).toISOString(),
    forecast: {
      review: {},
      status: "Live",
      targetDate: "2026-12-14",
      areas: [],
    },
    guidance: {
      day: "2026-12-14",
      checked: new Date(t).toISOString(),
      rows: [],
      range: [0, 1],
    },
  };
  const review = localAnalyst({
    ready: async () => !busy,
    clock: () => t,
    ask: async () => {
      calls++;
      return "Review";
    },
  });
  assert.equal(await review(state), null);
  busy = false;
  const results = await Promise.all([review(state), review(state)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await review(state)).text, "Review");
  state.guidance.rows.push({ name: "HRRR", mean: 2 });
  assert.equal(await review(state), null);
  assert.equal(calls, 1);
  const changed = localAnalyst({
    ready: async () => true,
    ask: async () => {
      state.outcome = {};
      return "Obsolete";
    },
  });
  assert.equal(await changed(state), null);
});
