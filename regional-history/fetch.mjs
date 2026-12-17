import { mkdir, writeFile, readFile } from "node:fs/promises";
const sources = JSON.parse(
  await readFile(new URL("./sources.json", import.meta.url)),
);
await mkdir(new URL("./.cache/", import.meta.url), { recursive: true });
const worker = async (i) => {
  for (; i < sources.length; i += 3) {
    const src = sources[i];
    const path = new URL("./.cache/" + i + ".html", import.meta.url);
    try {
      const response = await fetch(src, {
        signal: AbortSignal.timeout(45000),
        headers: { "User-Agent": "SnowDayIntel/3.0 local archive review" },
      });
      if (!response.ok) throw Error(response.status);
      const page = await response.text();
      console.log(
        i,
        page.length,
        page.match(/<time[^>]*datetime="([^"]+)/)?.[1],
      );
      await writeFile(path, page);
    } catch (e) {
      console.error(i, e.message);
    }
  }
};
await Promise.all([0, 1, 2].map(worker));
