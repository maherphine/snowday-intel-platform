// Local preview of the exact assets packaged by build.ps1.
import http from "node:http";
import https from "node:https";
import { readFile } from "node:fs/promises";
const feeds = {
  "/roads": "https://traveler.modot.org/tisreport",
  "/closures": "https://www.ksdk.com/closings",
  "/radar": "https://radar.weather.gov/ridge/standard/KLSX_loop.gif",
};
http
  .createServer(async (req, res) => {
    try {
      if (req.headers.host !== "127.0.0.1:8093") throw Error();
      const { pathname: p } = new URL(req.url, "http://localhost");
      if (["/backend", "/roads-map", "/radar-loop"].includes(p) && req.method === "GET") {
        const ca = await readFile(
          new URL("../data/tv-host.pem", import.meta.url),
        );
        const request = https.get(
          {
            hostname: "127.0.0.1",
            port: 8092,
            path: p,
            ca,
            signal: AbortSignal.timeout(5000),
          },
          (r) => {
            res.writeHead(r.statusCode, {
              "content-type": r.headers["content-type"] || "application/json",
              ...(r.headers["last-modified"] ? { "last-modified": r.headers["last-modified"] } : {}),
              "cache-control": "no-store",
            });
            r.pipe(res);
          },
        );
        request.on("error", () => {
          res.statusCode = 503;
          res.end();
        });
        return;
      }
      if (p === "/" || p === "/display.css" || /^\/[a-z0-9_-]+\.mjs$/.test(p)) {
        const blob = await readFile(
          new URL(
            "./build/assets" + (p === "/" ? "/index.html" : p),
            import.meta.url,
          ),
        );
        res.setHeader(
          "Content-Type",
          p === "/" ? "text/html" : p.endsWith(".css") ? "text/css" : "text/javascript",
        );
        return res.end(blob);
      }
      const url =
        feeds[p] ||
        (/^\/nws\/[a-zA-Z0-9.,/-]+$/.test(p) &&
          "https://api.weather.gov" + p.slice(4));
      if (!url) throw Error();
      const r = await fetch(url, {
        headers: {
          "User-Agent": "SnowDayIntel/TV1.0 personal weather dashboard",
        },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      res.writeHead(r.status, {
        "Content-Type": p === "/radar" ? "image/gif" : "text/plain",
      });
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch {
      res.writeHead(503);
      res.end();
    }
  })
  .listen(8093, "127.0.0.1", () => console.log("http://127.0.0.1:8093/"));
