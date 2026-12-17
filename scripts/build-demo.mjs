import { readFileSync, writeFileSync, copyFileSync } from "node:fs";

// Ship only the pure scoring functions. No district configuration or loaders.
const source = readFileSync("model.mjs", "utf8");
const start = source.indexOf("export function exposure(");
const end = source.indexOf("export function predict(");
if (start < 0 || end <= start) throw Error("Review model exports");
writeFileSync("docs/scoring.mjs", source.slice(start, end));
for (const file of ["public/sky.mjs", "engine.mjs"])
  copyFileSync(file, "docs/" + file.split("/").at(-1));

