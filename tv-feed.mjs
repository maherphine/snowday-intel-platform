import https from "node:https";
import { serveRadar } from "./radar-loop.mjs";
import { readFileSync, existsSync } from "node:fs";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { decisionBrief } from "./decision-brief.mjs";
import { district } from "./districts.mjs";
export function tvTrials(state,report,now=Date.now()){
  const f=state.forecast, c=report?.competition;
  if(!c||state.outcome||f?.status!=="Live"||!f.review||!f.id||c.run!==f.id||
    report.revision!==state.revision||c.day!==f.targetDate||report.target!==c.day||
    !(c.validUntil>now)||c.results.Morning?.probability!==f.probability||
    state.monitor?.conflicts?.some(r=>r.date===c.day))return null;
  const score=k=>{
    const n=c.results[k]?.probability;
    return Number.isFinite(n)&&n>=0&&n<=100?n:null;
  };
  const weather=score("Winter fit"),rural=score("Rural fit");
  if(weather===null||rural===null)return null;
  return {day:c.day,expires:c.validUntil,weather,rural,stress:score("Access stress"),
    trained:report.trial?.trained??null};
}
export function snapshot(state, report) {
  const {
    forecast,
    roads,
    regional,
    monitor,
    outcome,
    todayDecision,
    briefing,
    checkedAt,
    revision,
  } = state;
  const station = state.points.find((p) => p.name === district.locations[0][0]);
  return {
    district: { name: district.name, zone: district.zone, comparator: district.locations[0][0] },
    decisionBrief: decisionBrief({ ...state, district }),
    research:
      report?.target === forecast?.targetDate && report?.impacts
        ? {
            trials: tvTrials(state,report),
            checkpoints: report.impacts.checkpoints.map(
              ({ sites, ...rest }) => rest,
            ),
            simulation: report.impacts.simulation,
            models: report.impacts.trends.models,
            matches: report.matches.map(
              ({ day, score, status, snow, low, reason }) => ({
                day,
                score,
                status,
                snow,
                low,
                reason,
              }),
            ),
          }
        : null,
    forecast,
    roads,
    regional,
    checkedAt,
    revision,
    briefing,
    monitor: monitor
      ? {
          checked: monitor.checked,
          report: monitor.report,
          error: monitor.error,
          sources: (monitor.sources || []).map((source) => ({
            key: source.key,
            name: source.name,
            url: source.url,
            manual: source.manual === true,
            state: source.state,
            checked: source.checked,
            lastSuccess: source.lastSuccess,
            error: source.error,
            reports: (source.reports || []).map(
              ({ date, status, text, url, announcedAt, firstSeen }) => ({
                date,
                status,
                text,
                url,
                announcedAt,
                firstSeen,
              }),
            ),
          })),
        }
      : null,
    outcome: outcome ? { outcome: outcome.outcome } : null,
    todayDecision: todayDecision
      ? {
          targetDate: todayDecision.targetDate,
          outcome: todayDecision.outcome,
          source: todayDecision.source,
          provider: todayDecision.provider,
          verified: todayDecision.verified,
        }
      : null,
    observation: station?.observation?.station ? {
      station: station.observation.station,
      observedAt: station.observation.observedAt,
      description: station.observation.description,
      temperatureF: station.observation.temperatureF,
    } : null,
    weatherRetrievedAt: station?.retrievedAt || null,
    weatherIssuedAt: station?.issuedAt || null,
    hours: (station?.hours || [])
      .filter(h => Date.parse(h.startTime) + 3600000 > Date.now())
      .slice(0, 16)
      .map(({ startTime, temperature, shortForecast, isDaytime, temperatureUnit }) => ({
        startTime,
        temperature,
        shortForecast,
        isDaytime,
        temperatureUnit,
      })),
  };
}
export function serveTV(state, readResearch = () => null, readRoadMap = () => null) {
  const file = (ext) => new URL("./data/tv-host." + ext, import.meta.url);
  const servers = new Map();
  let configuredHost = null;
  let allowedClients = [];
  let checkedAt = null;
  let error = null;
  function readConfig() {
    if (!existsSync(file("json"))) return null;
    const config = JSON.parse(readFileSync(file("json")));
    if (
      !isIPv4(config.host) ||
      !/^192\.168\.|^10\.|^172\.(1[6-9]|2[0-9]|3[01])\./.test(config.host) ||
      !Array.isArray(config.clients) ||
      !config.clients.every(isIPv4)
    )
      throw Error("Invalid home configuration");
    return config;
  }
  function attempt() {
    checkedAt = new Date().toISOString();
    try {
      const config = readConfig();
      if (!config) {
        error = "TV feed not configured";
        configuredHost = null;
        for (const server of servers.values()) server.close();
        servers.clear();
        return;
      }
      const { host, clients } = config;
      allowedClients = clients;
      const tls = {
        cert: readFileSync(file("pem")),
        key: readFileSync(file("key")),
        minVersion: "TLSv1.2",
      };
      configuredHost = host;
      error = null;
      for (const [ip, server] of servers)
        if (ip !== "127.0.0.1" && ip !== host) {
          server.close();
          servers.delete(ip);
        }
      for (const ip of ["127.0.0.1", host]) {
        if (
          ip === host &&
          !Object.values(networkInterfaces())
            .flatMap((entries) => entries || [])
            .some((entry) => entry.family === "IPv4" && entry.address === host)
        ) {
          const old = servers.get(host);
          if (old) old.close();
          servers.delete(host);
          error = "Configured PC address is not currently assigned; reserve this IP in the home router";
          continue;
        }
        if (servers.has(ip)) continue;
        const server = https.createServer(tls, (req, res) => {
          if (
            req.method !== "GET" ||
            !["/backend", "/roads-map", "/radar-loop"].includes(req.url) ||
            !(ip === "127.0.0.1" || allowedClients.includes(req.socket.remoteAddress))
          ) {
            res.writeHead(403);
            res.end();
            return;
          }
          if (req.url === "/radar-loop") return void serveRadar(res);
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          res.end(JSON.stringify(
            req.url === "/roads-map"
              ? readRoadMap()
              : snapshot(state, readResearch()),
          ));
        });
        servers.set(ip, server);
        server.on("error", (e) => {
          console.error("TV feed unavailable", ip, e.code);
          error = `${ip}: ${e.code || e.message}`;
          servers.delete(ip);
          try { server.close(); } catch {}
        });
        server.listen(8092, ip);
      }
    } catch (e) {
      error = e.message;
      console.error("TV configuration", e.message);
    }
  }
  attempt();
  const retry = setInterval(attempt, 60000);
  retry.unref();
  return () => {
    const local = Boolean(servers.get("127.0.0.1")?.listening);
    const home = Boolean(configuredHost && servers.get(configuredHost)?.listening);
    return {
      configured: Boolean(configuredHost),
      ready: local && home,
      loopback: local,
      home: home,
      host: configuredHost,
      checkedAt,
      error: local && home ? null : error || "Waiting for the configured TV network address",
    };
  };
}
