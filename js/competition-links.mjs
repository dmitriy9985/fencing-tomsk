// Callers supply only published rows, obtained under the public read policies.
export function competitionLinks({ event, results = [], albums = [] }, { exclude, publicationHref, compact = false } = {}) {
  const links = new Map();
  const page = publicationHref ?? ((kind, id) => kind === "news" ? `/news/${id}/` : `/calendar/event/${id}/`);
  const add = (kind, id, href, label) => {
    if (kind !== exclude && Number.isSafeInteger(id) && id > 0) links.set(href, { href, label, kind });
  };
  if (event?.id) add("event", event.id, page("event", event.id), compact ? "О соревновании" : "Карточка соревнований");

  const ordered = [...results].sort((a, b) =>
    (b.competition_date || "").localeCompare(a.competition_date || "") || a.id - b.id);
  // One link per tournament card. Standalone results have separate cards.
  for (const result of event ? ordered.slice(0, 1) : ordered) {
    add("results", result.id, `/results/#result-${result.id}`, "Результаты");
  }
  for (const { news } of results) {
    if (news?.id) add("news", news.id, page("news", news.id), !compact && news.title ? "Новость · " + news.title : "Новость");
  }
  for (const album of albums) {
    add("album", album.id, `/gallery/#album-${album.id}`, "Фотоальбом · " + album.title);
  }
  const items = [...links.values()];
  if (compact) items.sort((a, b) => Number(b.kind === "news") - Number(a.kind === "news"));
  return items.map(({ href, label }) => ({ href, label }));
}

export function appendCompetitionLinks(target, links) {
  if (!links.length) return;
  const nav = document.createElement("nav");
  nav.className = "result-actions";
  nav.setAttribute("aria-label", "Связанные материалы");
  for (const { href, label } of links) {
    const a = document.createElement("a");
    a.className = "result-action";
    a.href = href;
    a.textContent = label;
    nav.append(a);
  }
  target.append(nav);
}


export function groupRelatedResults(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.event?.id ? "event-" + row.event.id : "result-" + row.id;
    if (!groups.has(key)) groups.set(key, { event: row.event, albums: row.event?.albums, results: [] });
    groups.get(key).results.push(row);
  }
  return [...groups.values()];
}
