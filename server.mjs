import { configure } from "./maintenance.mjs";
import http from "node:http";
import { serveRadar } from "./radar-loop.mjs";
import { createLedger, browse, saveReview } from "./evidence.mjs";
import { evidenceForPanel } from "./panel.mjs";
import { readPublished } from "./historical/skills.mjs";
import { viewer } from "./viewer.mjs";
import { setupWatch,saveDepth,recordWatch } from "./storm-watch.mjs";
import { recordComparison } from "./competition.mjs";
import { lab } from "./lab.mjs";
import { supervisor } from "./supervisor.mjs";
import { operations, presentation } from "./operations.mjs";
import { localReview, context } from "./analyst.mjs";
import { localAnalyst } from "./ollama.mjs";
import { signals } from "./signals.mjs";
import { weatherMapPoints, forecastWindows } from "./operations-map.mjs";
import { serveTV, snapshot } from "./tv-feed.mjs";

import { briefing, postEvent } from "./briefing.mjs";
import { decisionBrief } from "./decision-brief.mjs";
import { readFile, mkdir, appendFile } from "node:fs/promises";
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  statSync,
  statfsSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { estimate } from "./engine.mjs";
const root = fileURLToPath(new URL(".", import.meta.url));
import { district } from "./districts.mjs";
import { initialize } from "./publication.mjs";
import { ageRoads } from "./roads.mjs";
import { schoolTarget, calendarAt } from "./calendar.mjs";
import { enrichPoints } from "./continuity.mjs";

import { setupSocial } from "./social.mjs";
import { reportedDecision, officialDecision, handoffTarget } from "./handoff.mjs";

import { backup } from "node:sqlite";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
const { locations } = district;
await mkdir(root + "data", { recursive: true });
const testMode = process.env.SNOW_TEST === "1";
const lockPath = root + "data/backend.lock";
if (!testMode) {
  const running = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  };
  let lockFd;
  try {
    lockFd = openSync(lockPath, "wx");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    let prior;
    try {
      prior = JSON.parse(readFileSync(lockPath, "utf8"));
    } catch {}
    if (Number.isInteger(prior?.pid) && running(prior.pid))
      throw Error(`SnowDay Intel backend already owns the database (PID ${prior.pid})`);
    try {
      unlinkSync(lockPath);
      lockFd = openSync(lockPath, "wx");
    } catch (retryError) {
      if (retryError.code === "EEXIST")
        throw Error("SnowDay Intel backend lock is held by another process");
      throw retryError;
    }
  }
  writeSync(lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  closeSync(lockFd);
  process.once("exit", () => {
    try {
      if (JSON.parse(readFileSync(lockPath, "utf8")).pid === process.pid)
        unlinkSync(lockPath);
    } catch {}
  });
}
const db = new DatabaseSync(
  testMode ? ":memory:" : root + "data/history.sqlite",
  { timeout: 5000 },
);
if (
  process.env.SNOW_TEST !== "1" &&
  db.prepare("PRAGMA user_version").get().user_version < 2
) {
  await backup(db, root + "data/before-publication-" + Date.now() + ".sqlite");
}
const journal = configure(db);
const store = initialize(db);
const ops = operations(db);
setupWatch(db);
const workers = supervisor(ops);

createLedger(db);
setupSocial(db);
db.exec(
  "CREATE INDEX IF NOT EXISTS wx_time ON weather_snapshots(district,time)",
);
db.exec(
  "CREATE TABLE IF NOT EXISTS numerical_guidance(id INTEGER PRIMARY KEY,district TEXT,day TEXT,checked TEXT,payload TEXT)",
);
db.exec(
  "CREATE TABLE IF NOT EXISTS regional_checks (id INTEGER PRIMARY KEY, district TEXT, checked TEXT, payload TEXT)",
);
function save(kind, data) {
  return db.prepare(
    "INSERT INTO history(district,day,kind,time,payload) VALUES(?,?,?,?,?)",
  ).run(district.name, data.targetDate, kind, stamp(), JSON.stringify(data));
}
function trustedDistrictReference(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return false;
    const officialHost = new URL(district.official).hostname.replace(/^www\./,"");
    if (url.hostname === officialHost || url.hostname.endsWith("." + officialHost))
      return true;
    if (district.name !== "Francis Howell") return false;
    if (
      ["x.com", "www.x.com"].includes(url.hostname) &&
      /^\/FrancisHowell\/status\/\d+\/?$/i.test(url.pathname)
    )
      return true;
    return (
      ["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname) &&
      /^\/francishowellschools\/(?:posts|photos|videos|permalink)\//i.test(url.pathname)
    );
  } catch {
    return false;
  }
}
function history(limit = 200) {
  return db
    .prepare(
      "SELECT day,kind,time,payload FROM history WHERE district=? ORDER BY id DESC LIMIT ?",
    )
    .all(district.name, limit)
    .map(({ payload, ...r }) => ({ ...r, ...JSON.parse(payload) }));
}
const stamp = () => new Date().toISOString();
let state = {
  points: [],
  discussion: null,
  checkedAt: null,
  refreshing: false,
  errors: [],
};
let previousPoints = store.lastPoints();
const localAI = localAnalyst({
  ask: data => workers.call("review",data),
  extra: (s) => ({ research: evidenceForPanel(researchSummary, s) }),
});
let lastNote, reviewTimer;
let revision = 0;
const listeners = new Set();
let researchSummary;
const researchLab = lab((data) => {
  if (data.revision !== state.revision) return;
  researchSummary = data;
  if (!state.monitor?.conflicts?.some(c=>c.date===data.target) &&
      !officialDecision(state.monitor,data.target) && !reportedDecision(state.monitor,data.target)) {
    try {recordComparison(db,data.competition);recordWatch(db,data.watch);}
    catch(e){console.error("Comparison ledger",e.message);}
  }
  for (const res of listeners)
    res.write("event: research\ndata: " + data.revision + "\n\n");
}, inputs => workers.call("research",inputs));
const localDate = (now = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: district.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
const target = () => {
  const now = Date.now();
  const day = schoolTarget(now);
  return handoffTarget(
    now,
    Boolean(
      store.restore(day).outcome || officialDecision(state.monitor, day, now),
    ),
  );
};
function evaluate(record = false) {
  const day = target();
  if (state.roads?.segments) state.roads = ageRoads(state.roads);
  try {
    Object.assign(state, store.publish(state, day, Date.now(), record));
    if (record) delete state.storageError;
    if (state.storageError) {
      state.forecast.status = "Stale";
      state.forecast.reason = "Storage failed";
    }
  } catch (e) {
    console.error(e);
    state.storageError = e.message;
    state.forecast = {
      ...store.restore(day).previous,
      targetDate: day,
      status: "Stale",
      reason: "Storage failed",
    };
  }
  const today = localDate();
  const baseTarget = schoolTarget(Date.now());
  const decisionsFor = (date) => {
    const saved = store.restore(date);
    return {
      saved,
      official: officialDecision(state.monitor, date),
      reported: reportedDecision(state.monitor, date),
    };
  };
  const currentDecision = decisionsFor(today);
  const nextDecision = baseTarget !== today ? decisionsFor(baseTarget) : null;
  const chooseDecision = (entry) => {
    const decision =
      entry?.official ||
      entry?.saved.outcome ||
      entry?.reported ||
      entry?.saved.latestOutcome ||
      null;
    return decision ? { decision, entry } : null;
  };
  const selected = chooseDecision(currentDecision) || chooseDecision(nextDecision);
  const called = selected?.decision;
  const recorded = called && selected.entry.saved.latestOutcome === called;
  state.todayDecision = called
    ? {
        targetDate: called.targetDate || (recorded ? today : baseTarget),
        outcome: called.outcome,
        weather: called.weather,
        source: recorded && called.verified !== true ? "Recorded by operator" : called.source || district.official,
        provider: called.provider || (recorded ? "Operator entry" : district.name),
        verified: called.verified === true,
      }
    : null;
  // A prior decision may outlast the banner after midnight. Use only
  // verified weather outcomes and keep them out of the published score.
  state.priorWeatherDecision = null;
  for (let offset = 1; offset <= 3; offset++) {
    const priorDay = new Date(Date.parse(day) - offset * 86400000).toISOString().slice(0, 10);
    const past = store.restore(priorDay).outcome;
    if (!past) continue;
    if (past.weather === true)
      state.priorWeatherDecision = {
        targetDate: priorDay, outcome: past.outcome, weather: true, verified: true,
      };
    break;
  }
  state.calendar = calendarAt(Date.now(), day);
  if (
    (state.guidance?.day && state.guidance.day !== day) ||
    Date.now() - Date.parse(state.guidance?.checked) > 3600000
  )
    state.guidance = undefined;
  state.analysis = localReview(state);
  const weatherContext = context(state, Date.now());
  if (
    !weatherContext ||
    lastNote?.key !== JSON.stringify(weatherContext) ||
    lastNote?.evidenceKey !== JSON.stringify({research:evidenceForPanel(researchSummary,state)}) ||
    Date.now() - lastNote.time >= 6 * 3600000
  )
    lastNote = null;
  state.localAI = lastNote
    ? {
        model: lastNote.model,
        text: lastNote.text,
        stamp: lastNote.stamp,
        roles: lastNote.roles,
        evidence: { run: state.forecast.id, guidance: state.guidance?.checked,
          roads: state.roads?.checked, research:researchSummary?.checked },
      }
    : null;
  if (
    weatherContext &&
    !lastNote &&
    process.env.SNOW_OLLAMA !== "0" &&
    process.env.NO_FETCH !== "1" &&
    process.env.SNOW_TEST !== "1"
  ) {
    clearTimeout(reviewTimer);
    reviewTimer = setTimeout(async () => {
      const note = await localAI(state);
      if (note && note.key === JSON.stringify(context(state,Date.now()))) {
        lastNote = note;
        evaluate();
      }
    }, 3000);
    reviewTimer.unref();
  }
  state.briefing = briefing(state);
  state.revision = ++revision;
  ops.record(state);
  if (!testMode) researchSummary = researchLab.update(state);
  for (const res of listeners)
    res.write("id: " + revision + "\ndata: " + revision + "\n\n");
}
evaluate();
const running = new Set();
async function collect(key, work) {
  if (running.has(key)) return;
  running.add(key);
  try {
    state[key] = await work();
    if(key==="snowpack")saveDepth(db,state[key]);
    if (key==="monitor" && state.monitor.area) {
      state.regional=state.monitor.area;
      delete state.monitor.area;
      db.prepare(
        "INSERT INTO regional_checks(district,checked,payload) VALUES(?,?,?)",
      ).run(
        district.name,
        state.regional.checked,
        JSON.stringify(state.regional),
      );
    }
  } catch (e) {
    if (key==="monitor") state.regional={checked:stamp(),error:"Unavailable",districts:[]};
    state[key] = { checked: stamp(), error: e.message };
  } finally {
    running.delete(key);
    evaluate(key === "roads" ? "roads" : false);
  }
}
function monitor(force = false) {
  return collect("monitor", () => workers.call("monitor", { force }));
}
const coverageMap = (() => {
  try {
    const coverage = JSON.parse(readFileSync(root + "fhsd-coverage.geojson", "utf8"));
    return {
      boundary: coverage.features.find((feature) => feature.geometry?.type === "Polygon")?.geometry || null,
      locations: coverage.features
        .filter((feature) => feature.geometry?.type === "Point")
        .map((feature) => ({
          name: feature.properties?.name || "Weather point",
          rural: feature.properties?.rural === true,
          inGeneralizedDistrict: feature.properties?.inGeneralizedDistrict === true,
          coordinates: feature.geometry.coordinates,
        })),
    };
  } catch {
    return { boundary: null, locations: [] };
  }
})();
let roadMapData = {
  ...coverageMap,
  checkedAt: null,
  stale: true,
  observationTimeAvailable: false,
  extent: district.decisionSupport.roadMapEnvelope || null,
  mapFeatures: [],
};
let radarFrame = null;
let radarPending = false;
async function refreshMapRadar() {
  if (radarPending) return;
  radarPending = true;
  try {
    radarFrame = await workers.call("radar");
  } catch (error) {
    console.warn("Map radar unavailable", error.message);
  } finally {
    radarPending = false;
  }
}
function roads() {
  return collect("roads", async () => {
    const snapshot = await workers.call("roads",target());
    const winter = snapshot.arcgis?.winter || {};
    roadMapData = {
      ...coverageMap,
      checkedAt: winter.checkedAt || null,
      stale: winter.stale !== false || Boolean(winter.error),
      observationTimeAvailable: winter.observationTimeAvailable === true,
      extent: winter.extent || district.decisionSupport.roadMapEnvelope || null,
      mapFeatures: Array.isArray(winter.mapFeatures) ? winter.mapFeatures : [],
    };
    if (snapshot.arcgis?.winter) {
      const { mapFeatures, ...summary } = snapshot.arcgis.winter;
      snapshot.arcgis = { ...snapshot.arcgis, winter: summary };
    }
    return snapshot;
  });
}
function currentRoadMap() {
  const radarAge = radarFrame ? Date.now() - Date.parse(radarFrame.validAt) : Infinity;
  return {
    ...roadMapData,
    radar: radarFrame ? { ...radarFrame, stale: radarAge > 20 * 60000 || radarAge < -120000 } : null,
    weatherPoints: weatherMapPoints(state.points, state.forecast.targetDate),
    forecastWindows: forecastWindows(state.points),
    stale:
      roadMapData.stale ||
      !roadMapData.checkedAt ||
      Date.now() - Date.parse(roadMapData.checkedAt) > 30 * 60_000,
  };
}
let busy = false;
async function refresh(repair) {
  if (busy) return;
  busy = true;
  state.refreshing = true;
  try {
    const results = await Promise.allSettled(locations.map(([name],index) => {
      if (repair && !repair.includes("point-"+index)) {
        const old=previousPoints.find(p=>p.name===name);
        if (old && !state.errors.some(e=>e.source===name)) return old;
        return Promise.reject(Error("Awaiting next scheduled NWS check"));
      }
      return workers.call("point",index);
    }));
    const errors = [];
    const points = [];
    for (const [i, result] of results.entries()) {
      const name = locations[i][0];
      const old = previousPoints.find((p) => p.name === name);
      if (
        result.status === "fulfilled" &&
        Number.isFinite(Date.parse(result.value.issuedAt)) &&
        !(old?.grid === result.value.grid && ["gridAt", "issuedAt"].some(
          (field) => Date.parse(old[field]) > Date.parse(result.value[field]),
        ))
      ) {
        points.push(result.value);
      } else {
        errors.push({
          source: name,
          error: String(result.reason || "Missing or regressing NWS issue time"),
        });
        if (old) points.push(old);
      }
    }
    state.errors = errors;
    state.checkedAt = stamp();
    state.points = enrichPoints(points, previousPoints, Date.now()).map(p => {
      const prior = previousPoints.find(old => old.name === p.name);
      return p.observation || !prior?.observation ? p : { ...p, observation: prior.observation };
    });
    const prior = previousPoints;
    previousPoints = state.points;
    evaluate("weather");
    console.log(
      state.checkedAt,
      errors,
      state.forecast.reason ?? state.forecast.probability,
    );
    const snapshot = state.points;
    void workers.call("observe",snapshot)
      .then((updated) => {
        if (snapshot !== state.points) return;
        state.points = enrichPoints(updated, prior, Date.now());
        previousPoints = state.points;
        evaluate("observations");
      })
      .catch((e) => console.error("Stations", e));
  } catch (e) {
    console.error(e);
    state.errors = [{ source: locations[0][0], error: e.message }];
  } finally {
    state.refreshing = false;
    busy = false;
    evaluate();
  }
}
async function discussion() {
  if (running.has("afd")) return;
  running.add("afd");
  try {
    state.discussion = await workers.call("discussion");
    delete state.discussionError;
  } catch (e) {
    state.discussionError = e.message;
  } finally {
    running.delete("afd");
    evaluate();
  }
}
let archiveJob;
function syncArchive() {
  if (
    archiveJob ||
    process.env.SNOW_TEST === "1" ||
    process.env.NO_FETCH === "1"
  )
    return;
  ops.begin("archive");
  archiveJob = spawn(process.execPath, ["historical/cli.mjs", "live"], {
    cwd: root,
    timeout: 300000,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  let err = "";
  archiveJob.stderr.on("data", (d) => {
    err = (err + d).slice(-1800);
  });
  archiveJob.on("error", (e) => console.error("Archive task failed", e));
  archiveJob.on("close", (code) => {
    archiveJob = null;
    ops.end("archive",code===0?null:"Archive sync failed");
    if (code!==0) console.error("Archive sync failed", err);
    else researchSummary = researchLab.update(state,true);
  });
}
function collectAll({ force = false } = {}) {
  void compare();
  void refresh();
  void monitor(force);
  void roads();
  void refreshMapRadar();
  void discussion();
  void collect("snowpack",()=>workers.call("snowpack"));
  void collect("surface",()=>workers.call("surface"));
}
async function compare(retry=false) {
  const day = target();
  if (
    !retry && state.guidance?.day === day && !state.guidance.error &&
    Date.now() - Date.parse(state.guidance.checked) < 15 * 60000
  )
    return;
  await collect("guidance", async () => {
    const g = await workers.call("guidance",day);
    db.prepare(
      "INSERT INTO numerical_guidance(district,day,checked,payload) VALUES(?,?,?,?)",
    ).run(district.name, day, g.checked, JSON.stringify(g));
    return g;
  });
}
const json = (res, data, status = 200) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
};
let readTVHealth = () => ({ configured: false, ready: false, error: "TV feed not configured" });
const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    const host = req.headers.host;
    if (
      !["localhost", "127.0.0.1"].some(
        (h) => host === h + ":" + server.address().port,
      ) ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    )
      return json(res, {}, 403);
    if (req.method === "GET" && path === "/api/radar-loop") return await serveRadar(res);
    if (req.method === "GET" && path === "/api/tv") return json(res, snapshot(state, researchSummary));
    const tvPage = path === "/" && new URL(req.url, "http://localhost").searchParams.has("tv");
    if (req.method === "GET" && (tvPage || path === "/tv.mjs")) {
      const page = await readFile(root + (tvPage ? "tv/index.html" : "tv/tv.mjs"));
      res.writeHead(200, { "Cache-Control": "no-store", "Content-Type": tvPage ? "text/html" : "text/javascript" });
      return res.end(page);
    }
    if (req.method==="GET" && path==="/api/snapshot") return json(res,presentation(state));
    if (req.method==="GET" && path==="/api/operations") return json(res,ops.inspect());
    if (req.method==="GET" && path==="/api/publications") return json(res,
      db.prepare("SELECT body FROM publication_snapshots WHERE district=? ORDER BY id DESC LIMIT 30").all(district.name).map(r=>JSON.parse(r.body)));
    if (path === "/api/health") {
      const feeds = state.monitor?.sources || [];
      const automaticFeeds = feeds.filter(
        (source) => !source.manual && source.state !== "not configured",
      );
      const respondingFeeds = automaticFeeds.filter(
        (source) => ["no match","review"].includes(source.state) &&
          Date.now()>=Date.parse(source.lastSuccess) && Date.now()-Date.parse(source.lastSuccess)<600000,
      );
      let walBytes=0;
      let databaseBytes = null,
        diskFreeBytes = null;
      const weatherIssueTimes = state.points
        .flatMap((point) => [point.issuedAt, point.gridAt])
        .map(Date.parse)
        .filter(Number.isFinite);
      const oldestWeatherIssue = weatherIssueTimes.length
        ? Math.min(...weatherIssueTimes)
        : null;
      if (!testMode) {
        try {
          databaseBytes = statSync(root + "data/history.sqlite").size;
          if(existsSync(root+"data/history.sqlite-wal"))walBytes=statSync(root+"data/history.sqlite-wal").size;
          const disk = statfsSync(root + "data");
          diskFreeBytes = disk.bavail * disk.bsize;
        } catch {}
      }
      return json(res, {
        app: "SnowDay Intel v2",
        version: "2.1",
        revision,
        clients: listeners.size,
        workflow: ops.inspect(),
        checkedAt: state.checkedAt,
        forecast: state.forecast.status,
        issue: state.forecast.reason || state.storageError || null,
        weatherCheckedAt: state.checkedAt,
        weatherAgeMinutes: oldestWeatherIssue !== null
          ? Math.max(0, Math.round((Date.now() - oldestWeatherIssue) / 60000))
          : null,
        closureFeeds: {
          responding: respondingFeeds.length,
          automatic: automaticFeeds.length,
          checkedAt: state.monitor?.checked || null,
          officialWebsiteEverSucceeded: Boolean(
            feeds.find((source) => source.key === "district")?.lastSuccess,
          ),
        },
        tvListener: readTVHealth(),
        storage: {
          writable: !state.storageError,
          databaseBytes, journal,
          walBytes,
          diskFreeBytes,
          lowDisk: diskFreeBytes !== null && diskFreeBytes < 5 * 1024 ** 3,
        },
      });
    }
    if (path === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      listeners.add(res);
      res.write("data: " + revision + "\n\n");
      res.on("close", () => listeners.delete(res));
      return;
    }
    if (path === "/api/coverage")
      return json(
        res,
        JSON.parse(await readFile(root + "fhsd-coverage.geojson", "utf8")),
      );
    if (path === "/api/archive") {
      const { archiveStats } = await import("./historical/archive.mjs");
      return json(res, archiveStats());
    }
    if (path === "/api/roads/map") return json(res, currentRoadMap());
    if (path === "/api/research") return json(res, researchLab.read(state));
    if (path === "/api/evidence" && req.method === "GET")
      return json(
        res,
        browse(db, new URL(req.url, "http://localhost").searchParams),
      );
    if (path === "/api/evidence" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4000) throw Error("Too large");
      }
      const result = saveReview(db, JSON.parse(body));
      researchSummary = researchLab.update(state,true);
      return json(res, result);
    }
    if (path === "/api/dashboard" || path === "/api/weather") {
      const { points, discussion, ...summary } = state;
      return json(res, {
        signals: points.map((p) => signals(p, state.forecast.targetDate)),
        ...(path === "/api/weather" ? state : summary),
        district,
        decisionBrief: decisionBrief({ ...state, district }),
      });
    }
    if (path === "/api/history") return json(res, history());
    if (path === "/api/reports") return json(res, postEvent(readPublished(db)));
    if (req.method === "POST" && path === "/api/outcome") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4000) throw Error("Too large");
      }
      const {
        targetDate,
        outcome,
        source,
        announcedAt,
        announcementTimeVerified,
        announcementChannels,
        attendanceConfirmed: confirmedAttendance,
        weather,
      } = JSON.parse(body);
      const attendanceConfirmed = outcome === "Open" && confirmedAttendance === true && /^\d{4}-\d\d-\d\d$/.test(targetDate) && targetDate < localDate() &&
        calendarAt(Date.now(),targetDate).target.verified && calendarAt(Date.now(),targetDate).target.scheduled &&
        trustedDistrictReference(source);
      const cleanSource = typeof source === "string" ? source.trim() : "";
      const channels = Array.isArray(announcementChannels)
        ? [...new Set(announcementChannels)]
        : [];
      if (
        !/^\d{4}-\d\d-\d\d$/.test(targetDate) ||
        new Date(targetDate).toISOString().slice(0, 10) !== targetDate ||
        !["Open", "Delayed", "Early release", "AMI", "Closed"].includes(
          outcome,
        ) ||
        !cleanSource ||
        cleanSource.length > 1000
      )
        throw Error("Date, outcome and district evidence required");
      if (
        announcedAt &&
        (!Number.isFinite(Date.parse(announcedAt)) ||
          Date.parse(announcedAt) > Date.now())
      )
        throw Error("Invalid announcement time");
      if (
        announcementTimeVerified === true &&
        (!announcedAt ||
          !Array.isArray(announcementChannels) ||
          !announcementChannels.length ||
          channels.some(
            (channel) =>
              !["email", "text", "phone", "website", "facebook", "x", "other"].includes(channel),
          ))
      )
        throw Error("Cross-channel verification requires a time and at least one checked source");
      const verified =
        announcementTimeVerified === true &&
        Boolean(announcedAt) &&
        channels.length > 0 &&
        trustedDistrictReference(cleanSource);
      const outcomeRecord = {
        targetDate,
        outcome,
        source: cleanSource,
        announcedAt: announcedAt ? new Date(announcedAt).toISOString() : null,
        announcementTimeVerified: announcementTimeVerified === true,
        announcementChannels: channels,
        verified,
        attendanceConfirmed,
        weather: typeof weather === "boolean" ? weather : null,
      };
      const prior = db
        .prepare(
          "SELECT id,payload FROM history WHERE district=? AND day=? AND kind='outcome' ORDER BY id DESC LIMIT 1",
        )
        .get(district.name, targetDate);
      const priorValue = prior ? JSON.parse(prior.payload) : null;
      const fields = [
        "outcome",
        "source",
        "announcedAt",
        "announcementTimeVerified",
        "announcementChannels",
        "verified",
        "attendanceConfirmed",
        "weather",
      ];
      const duplicate = Boolean(
        priorValue && fields.every((field) =>
          JSON.stringify(priorValue[field] ?? null) === JSON.stringify(outcomeRecord[field] ?? null),
        ),
      );
      if (!duplicate) {
        outcomeRecord.supersedes = prior?.id || null;
        save("outcome", outcomeRecord);
        evaluate();
        syncArchive();
      }
      return json(res, {
        saved: true,
        attendanceConfirmed,
        duplicate,
        verified,
        sourceLabel: verified ? "Official source" : "Recorded by operator",
      });
    }
    if (req.method === "POST" && path === "/api/refresh") {
      if (
        !state.checkedAt ||
        Date.now() - Date.parse(state.checkedAt) > 60000
      ) {
        collectAll({ force: true });
      } else void monitor(true);
      return json(res, { refreshing: busy });
    }
    if (req.method === "POST" && path === "/api/ledger") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 30000) throw Error("Request too large");
      }
      const d = JSON.parse(body);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || !d.rationale?.trim())
        throw Error("Target date and rationale required");
      const review = state.forecast;
      if (state.outcome) throw Error("Decision already recorded");
      if (
        !Number.isFinite(review.probability) ||
        review.status !== "Live" ||
        d.date !== review.targetDate
      )
        throw Error(
          "Manual review requires fresh data for " + review.targetDate,
        );
      const p = estimate(d.rows);
      if (d.rows.some((r, i) => i && r.closure < d.rows[i - 1].closure))
        throw Error("Closure likelihood must not decrease with severity");
      const challenge = Math.round((d.rows[0].closure + d.rows[1].closure) / 2);
      if (Math.abs(p - review.probability) > 35)
        throw Error(
          "Review blocked: more than 35 points from automatic estimate",
        );
      const record = {
        district: district.name,
        review,
        challenge,
        targetDate: d.date,
        runAt: stamp(),
        version: "v1.1-manual-scenarios",
        probabilityNoInPerson: p,
        probabilityAnyInPerson: 100 - p,
        scenarios: d.rows,
        rationale: d.rationale,
        actualOutcome: null,
        weatherEvidence: state.points.map((p) => ({
          name: p.name,
          source: p.source,
          issuedAt: p.issuedAt,
          retrievedAt: p.retrievedAt,
        })),
        discussionIssuedAt: state.discussion?.issuedAt ?? null,
      };
      await mkdir(root + "data", { recursive: true });
      await appendFile(
        root + "data/ledger.jsonl",
        JSON.stringify(record) + "\n",
      );
      return json(res, record);
    }
    if (req.method === "GET" && path === "/api/ledger") {
      let rows = [];
      try {
        rows = (await readFile(root + "data/ledger.jsonl", "utf8"))
          .trim()
          .split("\n")
          .filter(Boolean)
          .map(JSON.parse);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      return json(
        res,
        rows.filter((r) => r.district === district.name).slice(-30),
      );
    }
    if (
      req.method === "GET" &&
      [
        "/",
        "/app.js",
        "/road-map.mjs",
        "/sky.mjs",
        "/conditions.mjs",
        "/display.css",
        "/crawl.mjs",
        "/lab.mjs",
        "/style.css",
        "/worker.js",
      ].includes(path)
    ) {
      const file = path === "/" ? "index.html" : path.slice(1);
      res.writeHead(200, {
        "Cache-Control": "no-cache",
        "Content-Type":
          file.endsWith(".js") || file.endsWith(".mjs")
            ? "text/javascript"
            : file.endsWith(".css")
              ? "text/css"
              : "text/html",
      });
      return res.end(await readFile(root + "public/" + file));
    }
    json(res, { error: "Not found" }, 404);
  } catch (e) {
    json(res, { error: e.message }, 400);
  }
});
const port = Number(process.env.PORT || 8091);
function open(url) {
  console.log("SnowDay Intel: " + url);
  if (process.argv.includes("--tv")) {
    const chrome = spawn(
      "cmd.exe",
      ["/d", "/c", "start", "", "chrome.exe", url + "/?tv"],
      { windowsHide: true, stdio: "ignore" },
    );
    chrome.unref();
  } else if (process.argv.includes("--open"))
    spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
      detached: true,
      stdio: "ignore",
    }).unref();
}
server.on("error", async (e) => {
  if (e.code === "EADDRINUSE") {
    const url = "http://127.0.0.1:" + port;
    try {
      const r = await fetch(url + "/api/health", {
        signal: AbortSignal.timeout(2000),
      });
      if ((await r.json()).app === "SnowDay Intel v2") {
        console.log("SnowDay Intel is already running at " + url);
        open(url);
        db.close();
        process.exit(0);
      }
    } catch {}
  }
  console.error("SnowDay Intel could not bind port " + port, e);
  try { db.close(); } catch {}
  process.exit(1);
});
server.once("listening", () => {
  open("http://127.0.0.1:" + server.address().port);
  setInterval(() => {
    ops.record(state);
    for (const res of listeners) res.write(": heartbeat\n\n");
    if (target() !== state.forecast.targetDate) evaluate("rollover");
    else if (
      state.roads?.segments?.some(
        (s) => !s.stale && Date.parse(s.expiresAt) <= Date.now(),
      ) ||
      (["Live", "Partial"].includes(state.forecast.status) &&
        state.points.some(
          (p) =>
            Date.now() - Date.parse(p.retrievedAt) > 1800000 ||
            [p.gridAt, p.issuedAt].some(
              (t) => Date.now() - Date.parse(t) > 43200000,
            ),
        ))
    )
      evaluate();
  }, 20000).unref();
  if (process.env.NO_FETCH !== "1") {
    if (server.address().port === 8091 && !testMode) {
      try {
        const readOnly = new DatabaseSync(root+"data/history.sqlite",{readOnly:true,timeout:500});
        viewer(readOnly).on("error",e=>console.error("Read-only viewer",e.code)).listen(8094,"127.0.0.1");
      } catch(e){console.error("Viewer unavailable",e.code);}
    }
    if (server.address().port === 8091)
      try {
        const tvStatus = serveTV(state, () => researchSummary, currentRoadMap);
        if (tvStatus) readTVHealth = tvStatus;
      } catch (e) {
        console.error("TV configuration", e.message);
      }
    collectAll();
    setInterval(() => {
      const due=ops.due();
      if (due.some(key=>key.startsWith("point-"))) void refresh(due);
      if (due.includes("monitor")) void monitor();
      if (due.includes("guidance")) void compare(true);
      if (due.includes("roads")) void roads();
      if (due.includes("surface")) void collect("surface",()=>workers.call("surface"));
      if (due.includes("snowpack")) void collect("snowpack",()=>workers.call("snowpack"));
      if (due.includes("radar")) void refreshMapRadar();
      if (due.includes("discussion")) void discussion();
      if (due.includes("backup")) daily();
      if (due.includes("archive")) syncArchive();
      if (due.includes("research")) researchSummary=researchLab.update(state,true);
    },15000).unref();
    const daily = () => {
      const task=spawn(process.execPath,["maintenance.mjs"],{cwd:root,windowsHide:true,stdio:"ignore",timeout:600000});
      ops.begin("backup");
      task.on("error",e=>console.error("Backup",e.message));
      task.on("close",code=>ops.end("backup",code===0?null:"Backup failed"));
    };
    setInterval(()=>void collect("surface",()=>workers.call("surface")),3600000).unref();
    setInterval(()=>void collect("snowpack",()=>workers.call("snowpack")),3600000).unref();
    setTimeout(daily,30000).unref();
    setInterval(daily,86400000).unref();
    setTimeout(syncArchive, 90000).unref();
    setInterval(syncArchive, 6 * 3600000).unref();
    setInterval(() => {
      void compare();
      void monitor();
      void roads();
      void refreshMapRadar();
      const retryWeather = state.errors?.length || state.points.length < locations.length ||
        state.points.some(p=>Date.now()-Date.parse(p.retrievedAt)>=890000);
      const storm = state.points.some((p) =>
        p.alerts?.some((a) => /winter|snow|ice|blizzard/i.test(a.event)),
      );
      if (
        storm || researchSummary?.watch?.rapid || retryWeather ||
        !state.checkedAt ||
        Date.now() - Date.parse(state.checkedAt) >= 890000
      ) {
        void refresh();
        void discussion();
      }
    }, 300000).unref();
  }
});
server.listen(port, "127.0.0.1");
