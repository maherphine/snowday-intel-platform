import { district } from "./districts.mjs";
// Inclusive start, exclusive end. A title change alone does not start another term.
// https://auditor.mo.gov/InvestigativeSummary/ViewFile/27?t=0118140923
// https://www.fhsdschools.org/about/superintendent
// Public edition uses anonymous term labels.
const terms = [
  ["Francis Howell", "2022-07-01", "2025-07-01", "Term A"],
  ["Francis Howell", "2025-07-01", "2028-07-01", "Term B"],
];
export function leadership(day, name = district.name) {
  const term = terms.find(
    ([d, start, end]) => name === d && day >= start && day < end,
  );
  if (!term) return null;
  const [, start, end, superintendent] = term;
  return { superintendent, start, end, termId: name + "/" + start };
}
