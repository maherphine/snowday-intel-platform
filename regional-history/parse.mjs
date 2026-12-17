export function lines(html) {
  const body =
    html
      .split('<div class="entry-content">')[1]
      ?.split("<!-- .entry-content -->")[0] || "";
  return [...body.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) =>
      m[2]
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;|&#160;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&#8211;|&#8212;|–|—/g, "-")
        .replace(/&#8217;/g, "'")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}
