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

  function render(links, origin) {
    if (!Array.isArray(links)) return "";
    const partners = links.map(link => link?.partner)
      .filter(partner => partner?.name?.trim())
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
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

  const api = { bucket, relation, website, logoUrl, missingRelation, render };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.FFTOCompetitionPartners = api;
})();
