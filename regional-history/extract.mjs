import { lines } from "./parse.mjs";

// The target is read from the archived article, not inferred from its retrieval time.
export const days = [
  "2014-01-07",
  "2010-02-09",
  "2008-02-22",
  "2008-03-04",
  "2013-03-25",
  "2014-01-06",
  "2008-02-01",
  "2009-01-28",
  "2009-01-27",
  "2022-02-02",
  "2011-01-11",
  "2016-01-20",
  "2011-01-21",
  "2019-01-30",
  "2025-01-06",
  "2021-02-16",
  "2020-02-05",
];

export function key(raw) {
  return raw
    .toLowerCase()
    .replace(/\bst[.]?\s+/g, "st ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\bcomm(?:unity)? (unit|cons|consolidated)\b/g, (_, v) =>
      v === "unit" ? "cu" : "cc",
    )
    .replace(/\b(?:c u|c c)\b/g, (m) => m.replace(" ", ""))
    .replace(/\b(?:school|sch|schools|dist|district)\b/g, " ")
    .replace(/\b([rc])([0-9]+)/g, "$1 $2")
    .replace(
      /\br (?:xiv|xiii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/g,
      (m) =>
        "r " +
        [
          "",
          "i",
          "ii",
          "iii",
          "iv",
          "v",
          "vi",
          "vii",
          "viii",
          "ix",
          "x",
          "xi",
          "xii",
          "xiii",
          "xiv",
        ].indexOf(m.slice(2)),
    )
    .replace(/\s+/g, " ")
    .trim();
}
const action =
  /^(.*?)(closed(?:\b|$)|remote learning|ami day|delayed\b|open(?:s)? (?:at |[0-9])|closing(?:s)? (?:at |\d|early)|early dismissal|dismissing early|early release)/i;
export function article(html, i) {
  const day = days[i];
  const postedAt = html.match(/<time[^>]*datetime="([^"]+)/)?.[1];
  if (
    !postedAt ||
    !day ||
    Math.abs(Date.parse(day) - Date.parse(postedAt)) > 2 * 86400000
  )
    throw Error("Check article date " + i);
  const b = lines(html);
  const out = [];
  for (let n = 0; n < b.length; n++) {
    const text = [0, 5, 10, 12].includes(i) ? b[n] + " " + b[n + 1] : b[n];
    const match = text.match(action);
    if (!match) continue;
    const name = match[1].replace(/[,\s]+$/, "");
    const suffix = text.slice(match[1].length);
    if (
      !name ||
      name.length > 63 ||
      /\b(?:preschool|adult|care|academy|baptist|church|after school)\b/i.test(
        name,
      )
    )
      continue;
    let status;
    if (
      /^closed(\s*-?\s*(?:today(?: and tomorrow)?|tomorrow|monday|tuesday|wednesday|thursday|friday))?[.]?(?:, after school activities cancelled)?$/i.test(
        suffix,
      )
    )
      status = "Closed";
    else if (/^(?:remote learning|ami day)$/i.test(suffix)) status = "AMI";
    else if (
      /^(?:open[s]? \d.*(?:hour|hr)s? late|delayed \d.*(?:hours?|hrs?))$/i.test(
        suffix,
      )
    )
      status = "Delayed";
    else if (i === 16 && /^(?:closing|early|dismissing early)/i.test(suffix))
      status = "Early release";
    if (!status) continue;
    if (i === 9 && /\btomorrow\b/i.test(suffix) && !/today/i.test(suffix))
      continue;
    if (i === 15 && status === "Closed" && !/tomorrow/i.test(suffix)) continue;
    out.push({ day, status, key: key(name), name, postedAt, suffix });
    if (i === 9 && /today and tomorrow/i.test(suffix))
      out.push({
        day: "2022-02-03",
        status,
        key: key(name),
        name,
        postedAt,
        suffix,
      });
  }
  return out;
}
