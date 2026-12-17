function read(row, field) {
  const value = row.match(
    new RegExp('class="closings__' + field + '"[^>]*>([\\s\\S]*?)</span>', "i"),
  )?.[1];
  if (!value || !value.trim()) throw Error("Incomplete regional listing");
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function areaListings(html) {
  const entries = [
    ...html.matchAll(/class="closings__item"[^>]*>([\s\S]*?)<\/li>/gi),
  ];
  if (!entries.length && !/no (?:active |current )?closings/i.test(html) &&
      !/<p\b[^>]*class=["']closings__error["'][^>]*>\s*No delays or closings\.?\s*<\/p>/i.test(html))
    throw Error("Unrecognized KSDK listing format");
  const unique = new Map();
  for (const [, row] of entries) {
    const name = read(row, "title"),
      report = read(row, "body");
    unique.set(JSON.stringify([name, report]).toLowerCase(), { name, report });
  }
  return [...unique.values()].sort(
    (a, b) =>
      Number(/^Francis Howell/i.test(b.name)) -
        Number(/^Francis Howell/i.test(a.name)) || a.name.localeCompare(b.name),
  );
}
export function tickerState(feed, now = Date.now()) {
  if (!feed) return { message: "Checking area reports…" };
  const age = now - Date.parse(feed.checked);
  if (
    feed.error ||
    !Array.isArray(feed.listings) ||
    !(age >= -60000 && age < 600000)
  )
    return { message: "Listings unavailable · check KSDK directly" };
  if (!feed.listings.length) return { message: "No active listings reported" };
  return { items: feed.listings };
}
// A single visible panel, with stable selection when live data changes.
export function nextSlide(current, available, direction = 1) {
  if (!available.length) return null;
  const index = available.indexOf(current);
  if (index < 0) return available[0];
  return available[(index + direction % available.length + available.length) % available.length];
}

export function paginate(items, size) {
  if (!Number.isInteger(size) || size < 1) throw RangeError("Invalid page size");
  const pages = [];
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size));
  return pages.length ? pages : [[]];
}
