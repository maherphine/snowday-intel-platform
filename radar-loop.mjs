import { district } from "./districts.mjs";

const minute = 60000;

// Serve one shared, bounded copy of the NWS station animation. The layer
// exported by ArcGIS can be transparent even when the regional loop is useful.
export function radarCache({ fetchFn = fetch, clock = Date.now } = {}) {
  let saved, pending, nextCheck = 0;
  async function update() {
    const station = district.radar;
    if (!/^[A-Z0-9]{4}$/.test(station)) throw Error("Missing radar station");
    const response = await fetchFn(
      "https://radar.weather.gov/ridge/standard/" + station + "_loop.gif",
      { signal: AbortSignal.timeout(12000), headers: { "Cache-Control": "no-cache" } },
    );
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/gif"))
      throw Error("NWS radar loop unavailable");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 14 || bytes.length > 8_000_000 ||
        !/^GIF8[79]a/.test(bytes.toString("ascii", 0, 6)) || bytes.at(-1) !== 0x3b)
      throw Error("Invalid radar animation");
    const updated = Date.parse(response.headers.get("last-modified"));
    if (updated > clock() + 120000 || (saved?.updated && updated < saved.updated))
      throw Error("Invalid radar update time");
    saved = { bytes, updated, checked: clock() };
    nextCheck = clock() + 5 * minute;
  }
  return async function read() {
    if (clock() >= nextCheck) {
      pending ??= update().catch(() => {
        nextCheck = clock() + minute;
      }).finally(() => { pending = null; });
      await pending;
    }
    if (!saved || clock() - saved.checked > 20 * minute ||
        (Number.isFinite(saved.updated) && clock() - saved.updated > 20 * minute))
      return null;
    return saved;
  };
}

const readLoop = radarCache();
export async function serveRadar(res) {
  const loop = process.env.NO_FETCH === "1" || process.env.SNOW_TEST === "1"
    ? null : await readLoop();
  const headers = { "Cache-Control": "no-store" };
  if (!loop) {
    res.writeHead(503, headers);
    return res.end();
  }
  if (Number.isFinite(loop.updated))
    headers["Last-Modified"] = new Date(loop.updated).toUTCString();
  res.writeHead(200, { ...headers, "Content-Type": "image/gif", "Content-Length": loop.bytes.length });
  res.end(loop.bytes);
}
