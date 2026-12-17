import { parentPort } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { research } from "./research.mjs";
const db = new DatabaseSync(new URL("./data/history.sqlite", import.meta.url), {
  readOnly: true,
  timeout: 2000,
});
parentPort.on("message", (state) => {
  try {
    parentPort.postMessage({ data: research(db, state) });
  } catch (e) {
    parentPort.postMessage({ error: e.message });
  }
});
