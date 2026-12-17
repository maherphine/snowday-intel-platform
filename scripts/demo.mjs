import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const files = new Set(["index.html","demo.mjs","style.css","engine.mjs","sky.mjs","scoring.mjs"]);
createServer(async (req,res) => {
  const path = req.url.split("?")[0];
  const file = path === "/" ? "index.html" : path.slice(1);
  if (!files.has(file)) return res.writeHead(404).end();
  const type = file.endsWith(".mjs") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
  try {
    const body = await readFile(new URL("../docs/"+file, import.meta.url));
    res.writeHead(200, {"Content-Type": type+"; charset=utf-8","X-Content-Type-Options":"nosniff"}).end(body);
  } catch { res.writeHead(500).end(); }
}).listen(Number(process.env.PORT || 8080), process.env.HOST || "127.0.0.1");

