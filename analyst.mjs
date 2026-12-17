import { createHash } from "node:crypto";
import { district } from "./districts.mjs";
const model = "gemini-3.1-flash-lite";
export function context(state, now) {
  const f = state.forecast,
    g = state.guidance;
  if (
    state.outcome ||
    !["Live", "Partial"].includes(f?.status) ||
    !f.review ||
    !g?.range ||
    g.day !== f.targetDate ||
    !(now - Date.parse(g.checked) < 3600000 && now >= Date.parse(g.checked)) ||
    !(now - Date.parse(state.checkedAt) < 1800000)
  )
    return null;
  return {
    day: f.targetDate,
    locations: f.areas.map((a) => ({
      site: a.name,
      lowF: a.low,
      snowInchesBy9: a.amounts[2],
      ice: a.ice,
      rural: a.rural,
    })),
    models: g.rows
      .filter((r) => !r.error)
      .map((r) => ({ model: r.name, meanSnowInches: r.mean })),
    freshRoads:
      state.roads?.segments
        ?.filter((r) => !state.roads.error && !r.stale && now >= Date.parse(r.observedAt) && now-Date.parse(r.observedAt)<7200000 && Date.parse(r.expiresAt) > now)
        .map((r) => r.condition) || [],
  };
}
export function localReview(state, now = Date.now()) {
  const evidence = context(state, now);
  if (!evidence) return {status: "Waiting for current forecasts and model coverage"};
  const models = evidence.models.map(r=>({model:r.model,mean:r.meanSnowInches})).filter(r=>Number.isFinite(r.mean)).sort((a,b)=>a.mean-b.mean);
  if(models.length < 2) return {status:"Waiting for two complete models"};
  const first=models[0], last=models.at(-1);
  const notes=[first.model+" forecasts "+first.mean+"″ and "+last.model+" forecasts "+last.mean+"″ across the four points by 9 AM. The spread is "+(last.mean-first.mean).toFixed(2)+"″."];
  const rural=evidence.locations.filter(x=>x.rural);
  if(rural.some(x=>x.ice)) notes.push("NWS flags possible mixed or freezing precipitation at a rural point.");
  else if(rural.some(x=>x.lowF<=32&&x.snowInchesBy9>0)) notes.push("NWS forecasts snow and a low at or below freezing at a rural point. Air temperature alone cannot establish road icing.");
  if(!evidence.freshRoads.length) notes.push("No current road report confirms surface conditions.");
  return {model:"Local rules",stamp:state.guidance.checked,text:notes.join(" ")};
}
export function reviewer(db, { request, env = {} } = {}) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS ai_reviews (id INTEGER PRIMARY KEY,district TEXT,stamp TEXT,digest TEXT,model TEXT,result TEXT)",
  );
  const configured = Number(env.SNOW_AI_DAILY || 0);
  const cap =
    [1, 2, 3, 4].includes(configured) && env.GEMINI_API_KEY ? configured : 0;
  return async function analyze(state, now = Date.now()) {
    if (!cap) return { status: "Disabled · API usage not enabled" };
    const data = context(state, now);
    if (!data)
      return {
        status: "Waiting for reviewed weather and current model coverage",
      };
    const digest = createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex");
    const stamp = new Date(now).toISOString();
    const recent = db
      .prepare(
        "SELECT * FROM ai_reviews WHERE district=? ORDER BY id DESC LIMIT 1",
      )
      .get(district.name);
    if (
      recent?.digest === digest &&
      recent.result &&
      now - Date.parse(recent.stamp) < 6 * 3600000
    )
      return JSON.parse(recent.result);
    if (recent && now - Date.parse(recent.stamp) < 60 * 60000)
      return { status: "Review cooling down · prior analysis withheld" };
    const n = db
      .prepare("SELECT count(*) AS n FROM ai_reviews WHERE stamp>=?")
      .get(new Date(now - 86400000).toISOString()).n;
    if (n >= cap || (env.SNOW_AI_ONCE === "1" && recent))
      return { status: "Request limit reached" };
    const id = db
      .prepare(
        "INSERT INTO ai_reviews(district,stamp,digest,model) VALUES(?,?,?,?)",
      )
      .run(district.name, stamp, digest, model).lastInsertRowid;
    try {
      const instruction =
        "Write a concise planning note for an experimental winter weather display. Compare NWS point forecasts to four-site model means for midnight to 9 AM Central. Explain rural exposure and the strongest counterargument. Label road conditions unknown if no fresh reports. Never assert school status, safety, probability, or give instructions. No numbers, markdown or links. Use a maximum of 60 words. Only use this evidence: ";
      const response = await request(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          model +
          ":generateContent",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(25000),
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY,
          },
          body: JSON.stringify({
            contents: [
              { parts: [{ text: instruction + JSON.stringify(data) }] },
            ],
            generationConfig: {
              maxOutputTokens: 512,
              thinkingConfig: { thinkingLevel: "minimal" },
            },
          }),
        },
      );
      if (!response.ok)
        return { status: "Provider unavailable · HTTP " + response.status };
      const c = (await response.json()).candidates?.[0];
      const text = c?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text)
        .join(" ")
        .trim();
      if (
        c?.finishReason !== "STOP" ||
        !text ||
        text.length > 650 ||
        /https?:|\d|%|school(s)? (is|are|will)|safe to|officially|guaranteed/i.test(
          text,
        )
      )
        return { status: "Review withheld by validation" };
      const result = {
        status: "External analysis",
        model,
        text,
        stamp,
        digest,
      };
      db.prepare("UPDATE ai_reviews SET result=? WHERE id=?").run(
        JSON.stringify(result),
        id,
      );
      return result;
    } catch {
      return { status: "External review unavailable" };
    }
  };
}
