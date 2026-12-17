import { base, model } from "./ollama.mjs";
export const roles = [
  "Weather",
  "Transportation",
  "History",
  "District",
  "Challenge",
  "Evaluation",
];
export function evidenceForPanel(report, state) {
  if (
    !report ||
    report.target !== state.forecast?.targetDate ||
    !report.impacts
  )
    return {};
  const { matches, leadership, impacts, scores } = report;
  const history = matches
    .filter((r) => r.status !== "Unknown")
    .map(({ score, snow, low, ice, status }) => ({
      similarityIndex: score,
      snow,
      low,
      ice,
      status,
    }));
  return {
    history,
    eligible: leadership?.eligible === true,
    timedCases: leadership?.timing?.days || 0,
    verified: report.counts.verified,
    windows: impacts.checkpoints
      .filter((c) => !c.archived)
      .map(({ time, risk, ice, refreeze }) => ({ time, risk, ice, refreeze })),
    sensitivity: impacts.simulation?.runs
      ? { p10: impacts.simulation.p10, p90: impacts.simulation.p90 }
      : null,
    performance:
      scores?.checkpoints
        .filter((c) => c.n > 0)
        .map(({ hours, n, missed, falseAlarms }) => ({
          hours,
          n,
          missed,
          falseAlarms,
        })) || [],
    discussion: discussionSignals(state.discussion),
  };
}
// Only allowlisted topic flags from NWS are sent to the model. Never send arbitrary page text.
function discussionSignals(d) {
  if (!d?.text || !(Date.now() - Date.parse(d.issuedAt) < 12 * 3600000))
    return [];
  const words = {
    banding: /band(ing|ed|s? of snow)/i,
    uncertainty: /uncertai|confidence is low/i,
    ice: /freezing (drizzle|rain)|sleet/i,
    visibility: /low visibility|reduced visibilit/i,
  };
  return Object.keys(words).filter((k) => words[k].test(d.text));
}
export function validatePanel(output, data) {
  const result = {};
  for (const role of roles) {
    const value = output[role];
    if (
      typeof value === "string" &&
      value.length >= 12 &&
      value.length <= 260 &&
      !/\d|%|https?:|schools? (?:will|are|is)|no ice|no snow|guarantee|safe to|confirmed|definitely|<|>|\*\*/i.test(
        value,
      )
    )
      result[role] = value;
  }
  if (!data.freshRoads?.length)
    result.Transportation =
      "Road reports are unavailable or expired. Forecast exposure cannot establish actual pavement conditions.";
  if (!data.research?.history?.length)
    result.History = "No comparable verified outcomes are available.";
  if (!data.research?.eligible)
    result.District =
      "The available cases cannot support a district or superintendent adjustment.";
  if (!data.research?.performance?.length)
    result.Evaluation =
      "No scorable published decisions yet. Record the first announcement time and final outcome for review.";
  if (
    !result.Weather ||
    /warm|cold|observed|depth|pavement/i.test(result.Weather)
  )
    result.Weather =
      "Compare the numerical snowfall range above with the district forecast before interpreting impacts.";
  if (
    !/^if\b/i.test(result.Challenge || "") ||
    /warm|depth|observed|treat|clear|pavement/i.test(result.Challenge)
  )
    result.Challenge =
      "If accumulation follows the lower end of the forecasts, travel disruption could be lighter.";
  result.Transportation ??=
    "Compare reported road conditions with the rural travel windows.";
  result.History ??=
    "Historical comparisons are sensitive to the small sample.";
  result.District ??=
    "Check the decision timing sample before comparing districts.";
  result.Evaluation ??=
    "Review the first notice against the last pre-announcement forecast.";
  return { text: result.Weather, roles: result };
}
export async function reviewPanel(data, request = fetch) {
  const format = {
    type: "object",
    properties: Object.fromEntries(
      roles.map((role) => [role, { type: "string" }]),
    ),
    required: roles,
    additionalProperties: false,
  };
  const system =
    "Write a concise winter operations review for Missouri. Each JSON field must be one sentence of at most twenty words without digits. No advice, closures prediction, guarantees, invented observations, or official claims. Weather: compare snow model spread. Transportation: describe route uncertainty, no safety judgments. History: describe limits of comparing past storms. District: assess sufficiency of timing evidence without attributing motives. Challenge: give a conditional reason for lower impacts. Evaluation: suggest one evidence check for the next retrospective. Discussion topics are regional, not predictions. Use only supplied data.";
  const res = await request(base + "/api/generate", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(45000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      format,
      system,
      prompt: JSON.stringify(data),
      keep_alive: 0,
      stream: false,
      options: {
        num_thread: 4,
        num_ctx: 2048,
        num_predict: 320,
        temperature: 0.1,
      },
    }),
  });
  if (!res.ok) throw Error("Local review unavailable");
  const response = await res.json();
  if (response.done_reason === "length") throw Error("Incomplete review");
  return validatePanel(JSON.parse(response.response), data);
}
