import { createHash } from "node:crypto";
import { district } from "./districts.mjs";

const iso = (t) => new Date(t).toISOString();
const day = (t) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: district.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(t);
const shift = (d, n) =>
  iso(Date.parse(d + "T12:00Z") + n * 86400000).slice(0, 10);
const hash = (s) => createHash("sha256").update(s).digest("hex");
const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const fhsd = district.name === "Francis Howell";
export const sources = [
  { key: "ksdk", name: "KSDK", url: district.listings },
  {
    key: "district",
    name: district.name,
    url: district.official,
    official: true,
  },
  ...(fhsd
    ? [
        {
          key: "news",
          name: "KSDK headlines",
          url: "https://www.ksdk.com/feeds/googlenews",
        },
        {
          key: "fhvideo",
          name: "FHSD YouTube",
          channel: "UCZE-a5rhOMr3KOK3-4xr79g",
          url: "https://www.youtube.com/channel/UCZE-a5rhOMr3KOK3-4xr79g",
          official: true,
        },
        {
          key: "ksvideo",
          name: "KSDK YouTube",
          channel: "UCVHTypjbrXH-maZaIkwweJA",
          url: "https://www.youtube.com/channel/UCVHTypjbrXH-maZaIkwweJA",
        },
        {
          key: "x",
          name: "FHSD on X",
          url: "https://x.com/FrancisHowell",
          official: true,
        },
        {
          key: "facebook",
          name: "FHSD Facebook",
          url: "https://www.facebook.com/francishowellschools/",
          manual: true,
        },
        {
          key: "instagram",
          name: "FHSD Instagram links",
          url: "https://www.fhsdschools.org/programsservices/communications",
          manual: true,
        },
        {
          key: "fox2",
          name: "FOX 2",
          url: "https://fox2now.com/weather/closings/",
          manual: true,
        },
        {
          key: "firstalert",
          name: "First Alert 4",
          url: "https://www.firstalert4.com/weather/closings/",
          feed: "https://s3.amazonaws.com/grayfilestore-kmov/closingsData/closings_KMOV.json",
        },
      ]
    : []),
];

function clean(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(
      /&(?:amp|nbsp|#39|apos|quot);/gi,
      (x) =>
        ({
          "&amp;": "&",
          "&nbsp;": " ",
          "&#39;": "'",
          "&apos;": "'",
          "&quot;": '"',
        })[x.toLowerCase()],
    )
    .replace(/\s+/g, " ")
    .trim();
}

// Relative dates require a publication timestamp. Undated TV listings retain their literal wording.
function dates(text, publishedAt) {
  const base = publishedAt ? day(Date.parse(publishedAt)) : null;
  const days = new Set();
  for (const [s] of text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g))
    if (Number.isFinite(Date.parse(s)) && iso(s).startsWith(s)) days.add(s);
  for (const [, m, d, y] of text.matchAll(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?\b/gi,
  )) {
    if (!base && !y) continue;
    const md =
      "-" +
      String(months.indexOf(m.slice(0, 3).toLowerCase()) + 1).padStart(2, "0") +
      "-" +
      d.padStart(2, "0");
    const year = Number(y || base.slice(0, 4));
    const date = (y ? [year] : [year, year + 1, year - 1])
      .map((n) => n + md)
      .filter((d) => Number.isFinite(Date.parse(d)) && iso(d).startsWith(d))
      .sort(
        (a, b) =>
          Math.abs(Date.parse(a) - Date.parse(base)) -
          Math.abs(Date.parse(b) - Date.parse(base)),
      )[0];
    if (date) days.add(date);
  }
  if (base && !days.size) {
    for (const [word] of text
      .toLowerCase()
      .matchAll(
        /\b(?:tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g,
      )) {
      const offset =
        word === "tomorrow"
          ? 1
          : word === "today"
            ? 0
            : (weekdays.indexOf(word) +
                7 -
                new Date(base + "T12:00Z").getUTCDay()) %
              7;
      days.add(shift(base, offset));
    }
  }
  return days.size ? [...days] : [null];
}

export function classify(text, publishedAt = null) {
  if (publishedAt && !Number.isFinite(Date.parse(publishedAt)))
    throw Error("Invalid notice timestamp");
  const irrelevant =
    /\b(?:athletics?|activities|events?|practices?|games?|concert|meeting|after[- ]school|evening|extracurricular|preschool|Francis Howell (?:North|Central|Union)|campus|bus route|individual students?|registration|enrollment|job fair|open house)\b/i;
  const action =
    /\b(?:AMI|remote learning|virtual learning|alternative methods? of instruction|e-learning|delay(?:ed)?|late start|opening at|open late|early dismissal|early release|dismiss(?:ing|ed)? early|reopen(?:ing)?|in session|as scheduled|normal schedule|classes resume|open|clos(?:ed|ing)|cancel(?:l?ed|ing|ling)|no school|snow day|no classes)\b/i;
  const hedge =
    /\b(?:may|might|could|possible|potential|considering|whether|rumou?r|if|how to|previously|last year|yesterday|repost|throwback)\b|\?/i;
  const sentences = clean(text)
    .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.(?=\s+\d)/gi, "$1")
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  const labels = [];
  for (const sentence of sentences) {
    if (/^RT\s/i.test(sentence)) continue;
    if (/\bFrancis Howell (?:North|Central|Union)\b/i.test(sentence)) continue;
    const hasAllLevels =
      /\belementary\b/i.test(sentence) &&
      /\bmiddle(?: schools?)?\b/i.test(sentence) &&
      /\bhigh schools?\b/i.test(sentence);
    const narrowLevel =
      /\b(?:only|exclusively)\s+(?:the\s+)?(?:elementary|middle|high school)/i.test(sentence) ||
      (/\b(?:elementary|middle|high school)\b/i.test(sentence) &&
        !hasAllLevels &&
        !/\b(?:all schools|all district|district[- ]wide|all grades)\b/i.test(sentence));
    if (narrowLevel) continue;
    const districtWideAction =
      /\b(?:all (?:FHSD |Francis Howell |district )?(?:schools|campuses|buildings|offices|classes)|schools? (?:are|will be|were|remain|closed|open)|district[- ]wide|all grades|all levels|elementary,?\s+middle(?:\s+schools?)?\s*,?\s*(?:and\s+)?high schools?)\b/i.test(sentence);
    if (irrelevant.test(sentence) && !districtWideAction) continue;
    // An open daycare or administration building is compatible with a
    // district closure. Require an explicit school action in the same sentence.
    if (/\b(?:vacation station|snow day care|administration building|district offices?)\b/i.test(sentence) &&
        !districtWideAction) continue;

    const candidate = action.test(sentence);
    if (!candidate) continue;
    const ami =
      /\b(?:AMI|remote learning|virtual learning|alternative methods? of instruction|e-learning)\b/i.test(sentence);
    const delay = /\b(?:delay(?:ed)?|late start|opening at|open late)\b/i.test(sentence);
    const early = /\b(?:early dismissal|early release|dismiss(?:ing|ed)? early)\b/i.test(sentence);
    const open =
      /\b(?:open|reopen(?:ing)?|in session|as scheduled|normal schedule|classes resume|not (?:be )?(?:clos(?:ed|ing)|cancell?ed))\b/i.test(sentence);
    const closed =
      /\b(?:clos(?:ed|ing)|cancel(?:l?ed|ing|ling)|no school|snow day|no classes)\b/i.test(sentence);
    const negated = /\b(?:no ami|no delay|no closure|not|isn't|won't|no longer)\b/i.test(sentence) &&
      !/\bnot (?:be )?(?:closed|cancell?ed)\b/i.test(sentence);
    const cancelledSchedule = (early || delay) &&
      /\bcancel(?:l?ed|ing|ling)\b/i.test(sentence);
    const conflicting = cancelledSchedule || (open && closed && !/\bnot (?:be )?(?:closed|cancell?ed)\b/i.test(sentence)) ||
      (ami && (delay || early || open)) || (early && delay);
    const uncertain = hedge.test(sentence);
    const status = uncertain || negated || conflicting
      ? "Review"
      : ami
        ? "AMI"
        : delay
          ? "Delayed"
          : early
            ? "Early release"
            : open
              ? "Open"
              : closed
                ? "Closed"
                : "Review";
    for (const date of dates(sentence, publishedAt))
      labels.push({
        date,
        status,
        correction: /\b(?:correction|update|revised|instead|reopen(?:ing)?)\b/i.test(sentence),
        confirmed: false,
      });
  }
  const merged = new Map();
  for (const label of labels) {
    const key = label.date || "undated";
    const previous = merged.get(key);
    if (!previous) merged.set(key, label);
    else {
      const compatible = new Set([previous.status, label.status]);
      const mergedStatus = label.correction && label.status !== "Review"
        ? label.status
        : previous.correction && previous.status !== "Review"
          ? previous.status
          : compatible.size === 1
            ? previous.status
            : [...compatible].every((status) => ["AMI", "Closed"].includes(status))
              ? "AMI"
              : "Review";
      merged.set(key, {
        ...previous,
        status: mergedStatus,
        correction: previous.correction || label.correction,
      });
    }
  }
  return [...merged.values()];
}

export function parseListings(html) {
  const rows = [
    ...html.matchAll(/class="closings__item"[^>]*>([\s\S]*?)<\/li>/g),
  ];
  if (!rows.length && !/no (?:active |current )?closings/i.test(html) &&
      !/<p\b[^>]*class=["']closings__error["'][^>]*>\s*No delays or closings\.?\s*<\/p>/i.test(html))
    throw Error("Unrecognized KSDK list");
  const results = [];
  for (const [, row] of rows) {
    const [name, text] = ["title", "body"].map((k) =>
      clean(
        row.match(
          new RegExp('class="closings__' + k + '"[^>]*>([\\s\\S]*?)</span>'),
        )?.[1] || "",
      ),
    );
    if (!name || !text) throw Error("Incomplete KSDK row");
    if (district.match.test(name))
      results.push({ text, id: name, listing: true });
  }
  return results;
}

export function parseFirstAlert(raw, now) {
  const data = JSON.parse(raw);
  if (!Array.isArray(data) || data.length !== 1)
    throw Error("Unrecognized First Alert 4 list");
  const group = data[0];
  let records;
  if (Array.isArray(group?.record)) {
    // Legacy export used by older KMOV responses.
    records = group.record;
  } else if (
    Array.isArray(group?.locations) &&
    Number.isInteger(group.num_closings) &&
    group.num_closings === group.locations.length &&
    typeof group.export_type === "string" &&
    typeof group.source === "string" &&
    typeof group.run_date === "string"
  ) {
    // Current export uses locations and explicitly counts the same records.
    records = group.locations;
  } else {
    throw Error("Unrecognized First Alert 4 list");
  }
  const today = day(now);
  const clock = today + " " + new Intl.DateTimeFormat("en-GB", {
    timeZone: district.zone, hour:"2-digit", minute:"2-digit", second:"2-digit",
  }).format(now);
  const rows = [];
  for (const r of records) {
    if (!r?.forced_organization_name?.trim()) throw Error("Incomplete KMOV listing");
    if (!district.match.test(r.forced_organization_name.trim()) ||
        r.forced_category_name !== "SCHOOLS" || r.state !== "MISSOURI") continue;
    if (!r.forced_status_name?.trim() || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(r.expiration))
      throw Error("Incomplete KMOV district status");
    if (r.expiration <= clock) continue;
    const text = [r.forced_status_name,r.comments_line1,r.comments_line2,r.comments_line3]
      .filter(Boolean).join(" ").trim();
    // The update field has no time. Require the weekday in the status itself.
    const candidates = [today,shift(today,1),shift(today,2),shift(today,3)].filter(date =>
      date <= r.expiration.slice(0,10) &&
      new RegExp("\\b"+weekdays[new Date(date+"T12:00Z").getUTCDay()]+"\\b","i").test(r.forced_status_name));
    rows.push({text,id:r.forced_organization_name.trim(),listing:true,
      listingDate:candidates.length===1 ? candidates[0] : null});
  }
  return rows;
}

function parseHeadlines(xml) {
  const articles = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)];
  if (!articles.length || !xml.includes("<news:title>"))
    throw Error("Unrecognized KSDK news format");
  return articles.flatMap(([, row]) => {
    const text = clean(
      row.match(/<news:title>([\s\S]*?)<\/news:title>/i)?.[1] || "",
    );
    const url = clean(row.match(/<loc>([^<]+)<\/loc>/i)?.[1] || "");
    return /^https:\/\/www\.ksdk\.com\/article\//.test(url) &&
      /\bFrancis Howell (?:School District|Schools|District)\b/i.test(text)
      ? [{ text, id: url, url }]
      : [];
  });
}

function parseOfficial(html) {
  if (!/Francis Howell School District/i.test(html) || !fhsd)
    throw Error("District format unavailable");
  // Read explicit alert containers only. Menu items and standing weather policies are not announcements.
  const regions = [];
  let tag, start, depth = 0;
  for (const token of html.matchAll(/<(\/?)(div|aside|section|dialog)\b[^>]*>/gi)) {
    const name = token[2].toLowerCase();
    if (!depth) {
      if (token[1] || !/(?:\srole=["']alert(?:dialog)?["']|\sclass=["'][^"']*(?:fsPagePop|fsAlert|emergency-alert)[^"']*["'])/i.test(token[0])) continue;
      tag = name;
      start = token.index + token[0].length;
      depth = 1;
    } else if (name === tag) {
      depth += token[1] ? -1 : 1;
      if (!depth) regions.push(clean(html.slice(start, token.index)));
    }
  }
  if (!regions.length) throw Error("No verifiable district alert feed");
  return regions.map((text) => ({
    text,
    id: "district-notice",
  }));
}

// Read public Atom metadata only, never download a video or user comments.
function parseUploads(xml, source, now) {
  const rows = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
  if (!rows.length) throw Error("No readable public uploads");
  return rows.flatMap(([, row]) => {
    const channel = row.match(/<yt:channelId>([^<]+)<\/yt:channelId>/)?.[1];
    const id = row.match(/<yt:videoId>([\w-]+)<\/yt:videoId>/)?.[1];
    const title = clean(row.match(/<title>([^<]+)<\/title>/)?.[1] || "");
    const timestamp = Date.parse(
      row.match(/<published>([^<]+)<\/published>/)?.[1],
    );
    if (
      !title ||
      !id ||
      channel !== source.channel ||
      !Number.isFinite(timestamp)
    )
      throw Error("Unverified upload metadata");
    if (timestamp < now - 48 * 3600000 || timestamp > now) return [];
    if (
      !source.official &&
      !/\bFrancis Howell (?:Schools|School District|District)\b/i.test(title)
    )
      return [];
    if (
      !/\b(?:schools?|snow|weather|ice|classes|AMI|remote|delay(?:ed)?|FHSD)\b/i.test(
        title,
      )
    )
      return [];
    return [
      {
        text: title,
        publishedAt: iso(timestamp),
        id,
        url: "https://www.youtube.com/watch?v=" + id,
      },
    ];
  });
}

export function setupSocial(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS social_events(district TEXT,provider TEXT,external_id TEXT,revision TEXT,affected_day TEXT,status TEXT,published_at TEXT,first_seen TEXT,url TEXT,correction INTEGER,supersedes TEXT,PRIMARY KEY(district,provider,external_id,revision));" +
      "CREATE INDEX IF NOT EXISTS social_dates ON social_events(district,affected_day,first_seen);" +
      "CREATE TABLE IF NOT EXISTS social_state(district TEXT,provider TEXT,snapshot TEXT,PRIMARY KEY(district,provider));" +
      "CREATE TABLE IF NOT EXISTS social_quota(day TEXT PRIMARY KEY,requests INTEGER NOT NULL)",
  );
}

function xReady(env) {
  return (
    fhsd &&
    env.SNOW_X_ENABLED === "1" &&
    env.SNOW_X_BEARER &&
    /^\d{1,21}$/.test(env.SNOW_X_AUTHOR_ID || "") &&
    /^[1-9]\d{0,2}$/.test(env.SNOW_X_DAILY_REQUESTS || "") &&
    env.SNOW_X_SPEND_CAP_CONFIRMED === "1"
  );
}
function retryAfter(response, now) {
  const value = response.headers.get("retry-after");
  if (!value) return null;
  const t = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : Date.parse(value);
  return t > now && Number.isFinite(t) && t < 8e15 ? iso(t) : null;
}

async function get(url, fetchFn, now, token) {
  const r = await fetchFn(url, {
    signal: AbortSignal.timeout(8500),
    redirect: "error",
    headers: token
      ? { Authorization: "Bearer " + token }
      : {
          "User-Agent": "SnowDayIntel/3.0 (local school closure monitoring)",
          "Cache-Control": "no-cache, max-age=0",
          Pragma: "no-cache",
        },
  });
  if (!r.ok)
    throw Object.assign(Error("HTTP " + r.status), {
      retryAt: retryAfter(r, now),
    });
  return r;
}

// Quota is counted before each attempted page, even when a provider fails.
async function xPages(db, { start, end, archive = false, fetchFn, env, now }) {
  if (!xReady(env) || (archive && env.SNOW_X_ARCHIVE !== "1"))
    throw Error("X is not configured");
  const query = new URL(
    "https://api.x.com/2/tweets/search/" + (archive ? "all" : "recent"),
  );
  query.search = new URLSearchParams({
    query: "from:FrancisHowell -is:retweet -is:reply",
    "tweet.fields": "created_at,author_id,edit_history_tweet_ids",
    start_time: iso(start),
    end_time: iso(end),
    max_results: "10",
  });
  const results = [];
  const seen = new Set();
  for (let page = 0; page < 10; page++) {
    const charged = db
      .prepare(
        "INSERT INTO social_quota(day,requests) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET requests=requests+1 WHERE requests<?",
      )
      .run(iso(now).slice(0, 10), Number(env.SNOW_X_DAILY_REQUESTS));
    if (!charged.changes) throw Error("X daily request ceiling reached");
    const r = await get(query.href, fetchFn, now, env.SNOW_X_BEARER);
    const body = await r.json();
    if (
      body.errors?.length ||
      !Number.isInteger(body.meta?.result_count) ||
      body.meta.result_count !== (body.data?.length || 0)
    )
      throw Error("Incomplete X response");
    for (const p of body.data || []) {
      const created = Date.parse(p.created_at);
      if (
        p.author_id !== env.SNOW_X_AUTHOR_ID ||
        !/^\d+$/.test(p.id) ||
        !(created >= start && created < end) ||
        typeof p.text !== "string"
      )
        throw Error("Unverified X result");
      results.push({
        text: p.text,
        id: p.edit_history_tweet_ids?.[0] || p.id,
        publishedAt: iso(created),
        url: "https://x.com/FrancisHowell/status/" + p.id,
      });
    }
    const next = body.meta.next_token;
    if (!next) return results;
    if (seen.has(next)) throw Error("Repeated X cursor");
    seen.add(next);
    query.searchParams.set("next_token", next);
  }
  throw Error("X page limit reached. Reduce date range.");
}

function persist(db, source, items, now) {
  const saved = [];
  const insert = db.prepare(
    "INSERT OR IGNORE INTO social_events VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  );
  const previous = db.prepare(
    "SELECT revision FROM social_events WHERE district=? AND provider=? AND external_id=? AND affected_day IS ? ORDER BY rowid DESC LIMIT 1",
  );
  const lookup = db.prepare(
    "SELECT first_seen FROM social_events WHERE district=? AND provider=? AND external_id=? AND revision=?",
  );
  for (const item of items) {
    const { id, publishedAt = null, url = source.url } = item;
    let labels = classify(item.text, publishedAt);
    // Match an explicit weekday and month/day near the check. Never infer publication time.
    if (source.key === "district" && !publishedAt && labels.length === 1 && !labels[0].date) {
      const candidates = new Set();
      for (const [,week,month,num] of item.text.matchAll(/\b(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+([a-z]{3,9})\.?\s+(\d{1,2})\b/gi)) {
        const monthIndex = months.indexOf(month.slice(0,3).toLowerCase());
        if (monthIndex < 0) continue;
        for (const offset of [0,1,2,3]) {
          const date = shift(day(now),offset);
          const d = new Date(date+"T12:00Z");
          if (d.getUTCMonth()===monthIndex && d.getUTCDate()===Number(num) && weekdays[d.getUTCDay()]===week.toLowerCase()) candidates.add(date);
        }
      }
      if (candidates.size === 1) labels[0].date = [...candidates][0];
    }
    if (item.listing && !labels.length && /\b(?:school|district|FHSD|AMI|closed|closure|cancel|delay|remote|virtual|building|office)\b/i.test(item.text))
      labels = [
        { date: null, status: "Review", correction: false, confirmed: false },
      ];
    for (const label of labels) {
      if (source.key === "firstalert" && !label.date) label.date = item.listingDate;
      const key = [district.name, source.key, id];
      const revision = hash(
        JSON.stringify([
          label,
          url,
          source.key === "x" ? publishedAt : item.text,
          item.listing ? day(now) : null,
        ]),
      );
      const prior = previous.get(...key, label.date)?.revision || null;
      insert.run(
        ...key,
        revision,
        label.date,
        label.status,
        publishedAt,
        iso(now),
        url,
        Number(label.correction),
        prior,
      );
      const firstSeen = lookup.get(...key, revision).first_seen;
      // Do not redistribute X text. Keep links and derived labels for operator review.
      const text =
        source.key === "x"
          ? label.status + " · check original post"
          : item.text.slice(0, 400);
      saved.push({ ...label, text, url, publishedAt, firstSeen, revision });
    }
  }
  return [...new Map(saved.map((r) => [r.revision, r])).values()];
}

export async function backfillX(
  db,
  { start, end, fetchFn = fetch, env = process.env, now = Date.now() },
) {
  const from = Date.parse(start),
    to = Date.parse(end);
  if (!(from < to && to <= now - 30000 && to - from <= 7 * 86400000))
    throw Error("Choose a past X interval of at most seven days");
  setupSocial(db);
  const rows = await xPages(db, {
    start: from,
    end: to,
    archive: true,
    fetchFn,
    env,
    now,
  });
  return persist(
    db,
    sources.find((s) => s.key === "x"),
    rows,
    now,
  );
}

async function collect(db, source, now, fetchFn, env, force = false) {
  const empty = { ...source, checked: null, reports: [], lastSuccess: null };
  if (source.manual) return { ...empty, state: "manual" };
  if (source.key === "x" && !xReady(env))
    return { ...empty, state: "not configured" };
  const key = [district.name, source.key];
  const stored = db
    .prepare(
      "SELECT snapshot FROM social_state WHERE district=? AND provider=?",
    )
    .get(...key);
  const previous = stored && JSON.parse(stored.snapshot);
  if (!force && previous?.retryAt && Date.parse(previous.retryAt) > now &&
      !(source.key==="ksdk" && previous.error==="Unrecognized KSDK list" && now-Date.parse(previous.checked)>=300000))
    return previous;
  if (
    !force &&
    previous?.checked &&
    now - Date.parse(previous.checked) < 60000 &&
    now >= Date.parse(previous.checked)
  )
    return previous;
  let result;
  try {
    let items;
    const end = now - 30000;
    if (source.key === "x") {
      // Re-read the previous 24 hours to catch edits/deletions. Expand across downtime up to recent-search limits.
      const start = Math.max(
        end - 6 * 86400000,
        Math.min(
          end - 86400000,
          Date.parse(previous?.cursor || iso(end)) - 3600000,
        ),
      );
      items = await xPages(db, { start, end, now, fetchFn, env });
    } else {
      const r = await get(
        source.channel
          ? "https://www.youtube.com/feeds/videos.xml?channel_id=" +
              source.channel
          : source.feed || source.url,
        fetchFn,
        now,
      );
      const age = Number(r.headers.get("age") || 0);
      const issued = Date.parse(r.headers.get("date"));
      if (age > 600 || now - issued > 600000)
        throw Error("Stale upstream response");
      const raw = await r.text();
      items = source.channel
        ? parseUploads(raw, source, now)
        : {
            ksdk: parseListings,
            firstalert: (raw) => parseFirstAlert(raw, now),
            district: parseOfficial,
            news: parseHeadlines,
          }[source.key](raw);
    }
    const reports = persist(db, source, items, now).filter(
      (r) => !r.date || r.date >= day(now),
    );
    result = {
      ...empty,
      checked: iso(now),
      reports,
      lastSuccess: iso(now),
      cursor: iso(end),
      state: reports.length ? "review" : "no match",
    };
  } catch (e) {
    const failures = (previous?.failures || 0) + 1;
    const retryAt =
      e.retryAt ||
      iso(
        now +
          (/HTTP (403|401)/.test(e.message)
            ? 21600000
            : Math.min(3600000, 60000 * 2 ** Math.min(failures, 6))),
      );
    const error =
      source.key === "x" &&
      !/^(?:HTTP \d+|X daily request ceiling reached|Incomplete X response|Unverified X result|Repeated X cursor)$/.test(
        e.message,
      )
        ? "X request failed"
        : e.message;
    result = {
      ...empty,
      state: "unavailable",
      error,
      checked: iso(now),
      lastSuccess: previous?.lastSuccess || null,
      cursor: previous?.cursor || null,
      retryAt,
      failures,
    };
  }
  db.prepare(
    "INSERT INTO social_state VALUES(?,?,?) ON CONFLICT(district,provider) DO UPDATE SET snapshot=excluded.snapshot",
  ).run(...key, JSON.stringify(result));
  return result;
}

export async function checkSources(
  db,
  nowMs = Date.now(),
  { fetchFn = fetch, env = process.env, force = false } = {},
) {
  setupSocial(db);
  const results = await Promise.all(
    sources.map((source) => collect(db, source, nowMs, fetchFn, env, force)),
  );
  const reports = results.flatMap((s) =>
    s.reports.map((r) => ({ ...r, provider: s.name })),
  );
  const conflicts = [];
  for (const date of new Set(reports.map((r) => r.date))) {
    const statuses = [
      ...new Set(
        reports
          .filter((r) => r.date === date && r.status !== "Review")
          .map((r) => r.status),
      ),
    ];
    if (statuses.length > 1) conflicts.push({ date, statuses });
  }
  const report = reports.length
    ? (conflicts.length ? "Conflicting reports · " : "") +
      reports
        .map(
          (r) =>
            r.provider + " · " + (r.date || "date unverified") + " · " + r.text,
        )
        .join(" / ")
    : null;
  // `checked` is the latest actual source attempt, not this polling cycle.
  // A provider in backoff returns its prior snapshot without making a request.
  const checked = results.reduce(
    (latest, source) =>
      source.checked && (!latest || source.checked > latest)
        ? source.checked
        : latest,
    null,
  );
  const error = results.some(
    (s) => s.checked === checked && s.lastSuccess === s.checked,
  )
    ? undefined
    : "No live closure feeds available";
  return { sources: results, conflicts, checked, polled: iso(nowMs), report, error };
}

// Populate a local review queue from public references. This never writes confirmed outcomes.
// The URL is recorded, not fetched. Imported text must refer to the district and contain no private data.
export function importNotices(db, rows, now = Date.now()) {
  if (!fhsd) throw Error("Configure approved sources for this district");
  if (!Array.isArray(rows)) throw Error("Expected an array of public notices");
  const validated = rows.map(({ url, text, publishedAt }, i) => {
    const ref = new URL(url);
    const approved = [
      "www.fhsdschools.org",
      "www.ksdk.com",
      "www.firstalert4.com",
      "fox2now.com",
      "x.com",
      "twitter.com",
      "www.facebook.com",
      "www.instagram.com",
      "www.youtube.com",
    ];
    if (
      ref.protocol !== "https:" ||
      ref.username ||
      ref.password ||
      ref.port ||
      !approved.includes(ref.hostname) ||
      ref.pathname === "/"
    )
      throw Error("Invalid public reference on row " + (i + 1));
    if (
      !/(?:Z|[+-]\d\d:\d\d)$/.test(publishedAt) ||
      !(Date.parse(publishedAt) <= now)
    )
      throw Error(
        "An original timestamp with offset is required on row " + (i + 1),
      );
    if (
      typeof text !== "string" ||
      text.length > 2000 ||
      !/\b(?:FHSD|Francis Howell)\b/i.test(text)
    )
      throw Error("Include the public district name on row " + (i + 1));
    return {
      text,
      id: hash(ref.href),
      publishedAt: iso(publishedAt),
      url: ref.href,
    };
  });
  setupSocial(db);
  db.exec("SAVEPOINT import_notices");
  try {
    const labels = persist(db, { key: "manual" }, validated, now);
    db.exec("RELEASE import_notices");
    return labels;
  } catch (e) {
    db.exec("ROLLBACK TO import_notices; RELEASE import_notices");
    throw e;
  }
}
