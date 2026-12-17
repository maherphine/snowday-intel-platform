import { freemem } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { context } from "./analyst.mjs";
const run = promisify(execFile);
export const model = "qwen3:4b-instruct";
export const base = "http://127.0.0.1:11434";
export function available(ram, free, busy) {
  return ram >= 6 * 1024 ** 3 && free >= 4096 && busy >= 0 && busy < 40;
}
async function idle() {
  const { stdout } = await run(
    "C:/Windows/System32/nvidia-smi.exe",
    [
      "--query-gpu=memory.free,utilization.gpu",
      "--format=csv,noheader,nounits",
    ],
    { windowsHide: true, timeout: 4000 },
  );
  const [free, busy] = stdout.trim().split(",").map(Number);
  if (!available(freemem(), free, busy)) return false;
  const r = await fetch(base + "/api/ps", {
    redirect: "error",
    signal: AbortSignal.timeout(2500),
  });
  return r.ok && (await r.json()).models.length === 0;
}
export async function generate(evidence, request = fetch) {
  const instruction =
    "Write two concise plain English sentences for a Missouri winter weather dashboard. Contrast snowfall model uncertainty with the rural morning commute risk. Mention why impacts could be lighter. The model totals are four-site averages, not point forecasts. No numerical values, predictions of school status, driving advice, headings or markdown. Never assert pavement conditions, treatment, absence of ice, observed conditions, or commute duration. Use conditional wording. If totals are lower, describe lighter impacts as a possibility. Use only the supplied weather evidence. Under fifty words.";
  const r = await request(base + "/api/generate", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      system: instruction,
      prompt: JSON.stringify(evidence),
      stream: false,
      keep_alive: 0,
      options: {
        temperature: 0.1,
        num_ctx: 2048,
        num_thread: 4,
        num_predict: 112,
      },
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw Error("Local model unavailable");
  const result = await r.json();
  const text = result.response?.trim();
  if (
    result.done_reason === "length" ||
    !text ||
    text.length > 480 ||
    /\d|%|https?:|no ice|ice.free|school|official|guarantee|safe to|<think>|\*\*/i.test(
      text,
    )
  )
    throw Error("Local review withheld");
  return text;
}
export function localAnalyst({
  ready = idle,
  ask = generate,
  extra = () => ({}),
  clock = Date.now,
} = {}) {
  let pending = false,
    last = -Infinity,
    cache;
  return async (state) => {
    const now = clock(),
      data = context(state, now);
    if (!data || pending) return null;
    const key = JSON.stringify(data);
    if (cache?.key === key && cache.evidenceKey === JSON.stringify(extra(state)) && now - cache.time < 6 * 3600000) return cache;
    if (now - last < 30 * 60000) return null;
    pending = true;
    try {
      if (!(await ready())) return null;
      last = now;
      const details=extra(state);
      const evidenceKey=JSON.stringify(details);
      const result = await ask({ ...data, ...details });
      if (evidenceKey !== JSON.stringify(extra(state))) return null;
      if (key !== JSON.stringify(context(state, clock()))) return null;
      cache = {
        key, evidenceKey,
        time: now,
        ...(typeof result === "string" ? { text: result } : result),
        model,
        stamp: new Date(now).toISOString(),
      };
      return cache;
    } catch {
      return null;
    } finally {
      pending = false;
    }
  };
}
