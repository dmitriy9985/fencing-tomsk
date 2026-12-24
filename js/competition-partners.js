(function () {
  "use strict";

  const { escape, safeLink } = typeof module === "object" && module.exports
    ? require("./editor-markdown.js") : window.FFTOMarkdown;
  const bucket = "partner-logos";
  const relation = ",partners:competition_event_partners(partner:competition_partners(id,name,logo_path,website_url,sort_order))";

  function website(value) {
    return typeof value === "string" && /^https:\/\//i.test(value) ? safeLink(value) : null;
  }

  function logoUrl(path, origin) {
    if (typeof path !== "string" || !/^[a-z0-9-]+\/logos\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/i.test(path)) return "";
    return new URL(`/storage/v1/object/public/${bucket}/${path}`, origin).href;
  }

  function missingRelation(error) {
    return error?.code === "PGRST200" && error.message?.includes("competition_event_partners");
  }

  // Every surface resolves partners only from explicit published event relations.
  // A news item can refer to several protocols/events; show each partner ID once.
  function linksForEvents(events) {
    return events.flatMap(event => Array.isArray(event?.partners) ? event.partners : []);
  }

  async function read(query, fields) {
    let result = await query(fields);
    if (missingRelation(result.error) && fields.includes(relation)) {
      result = await query(fields.replace(relation, ""));
    }
    return result;
  }

  function render(links, origin) {
    if (!Array.isArray(links)) return "";
    const byId = new Map();
    for (const { partner } of links.filter(Boolean)) {
      if (partner?.name?.trim() && partner.id != null && !byId.has(partner.id)) byId.set(partner.id, partner);
    }
    const partners = [...byId.values()].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    if (!partners.length) return "";

    const tiles = partners.map(partner => {
      const logo = logoUrl(partner.logo_path, origin);
      const url = website(partner.website_url);
      // HIS STORY's official wordmark already contains its visible name. Keep the
      // exact card/link and preserve every other partner's existing caption.
      const logoOnly = Boolean(logo && url && partner.name.trim().toUpperCase() === "HIS STORY"
        && new URL(url).href === "https://hisstorytomsk.ru/");
      const content = `${logo ? `<img src="${escape(logo)}" alt="${logoOnly ? escape(partner.name) : ""}" width="160" height="72" loading="lazy">` : ""}${logoOnly ? "" : `<span>${escape(partner.name)}</span>`}`;
      return url
        ? `<li><a href="${escape(url)}"${logoOnly ? ` aria-label="${escape(partner.name)}"` : ""}>${content}</a></li>`
        : `<li><div>${content}</div></li>`;
    }).join("");

    return `<section class="event-partners"><h2>Партнёры соревнований</h2><ul role="list">${tiles}</ul></section>`;
  }

  function append(target, links, origin) {
    const html = render(links, origin);
    if (!html) return;
    const template = document.createElement("template");
    template.innerHTML = html;
    target.append(template.content);
  }

  const api = { bucket, relation, website, logoUrl, missingRelation, linksForEvents, read, render, append };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.FFTOCompetitionPartners = api;
})();
