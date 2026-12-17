import { readFileSync, writeFileSync } from "node:fs";
for (const file of [
  "districts",
  "calendar",
  "continuity",
  "roads",
  "modot-arcgis",
  "model",
  "engine",
  "review",
]) {
  let data = readFileSync(file + ".mjs", "utf8");
  data = data.replaceAll("process.env.NWS_USER_AGENT", "undefined");
  if (file === "model")
    data = data.replaceAll(
      '"./historical/targets.mjs"',
      '"./targets.mjs"',
    );
  if (file === "districts")
    data = data.replace("process.env.DISTRICT", "undefined");
  if (file === "calendar")
    data = data
      .replace(/^import .*node:fs.*$/m, "")
      .replace(/if \(isFHSD\) \{[\s\S]*?\n\}/, "");
  if (/node:|process\.env|readFileSync/.test(data))
    throw Error("Server dependency in " + file);
  writeFileSync("tv/build/assets/" + file + ".mjs", data);
}
writeFileSync(
  "tv/build/assets/targets.mjs",
  readFileSync("historical/targets.mjs", "utf8"),
);
