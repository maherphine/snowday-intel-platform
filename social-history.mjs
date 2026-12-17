import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { backfillX, importNotices, setupSocial } from "./social.mjs";
import { district } from "./districts.mjs";

const [action, arg, end] = process.argv.slice(2);
if (!["review", "import", "archive"].includes(action))
  throw Error("Expected review, import <JSON file> or archive <start> <end>");
await mkdir(new URL("./data", import.meta.url), { recursive: true });
const db = new DatabaseSync(new URL("./data/history.sqlite", import.meta.url), {
  timeout: 5000,
});
try {
  setupSocial(db);
  if (action === "review") {
    const rows = db
      .prepare(
        "SELECT provider,affected_day,status,published_at,first_seen,url,correction FROM social_events WHERE district=? ORDER BY published_at DESC,first_seen DESC",
      )
      .all(district.name);
    console.log(JSON.stringify(rows, null, 2));
  } else if (action === "import") {
    const rows = JSON.parse(await readFile(arg, "utf8"));
    const labels = importNotices(db, rows);
    console.log(
      labels.length + " review leads. No school outcomes were confirmed.",
    );
  } else {
    const labels = await backfillX(db, { start: arg, end });
    console.log(
      labels.length + " X review leads. No school outcomes were confirmed.",
    );
  }
} finally {
  db.close();
}
