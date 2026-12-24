(function () {
  "use strict";

  const commonJS = typeof module === "object" && module.exports;
  const markdown = commonJS ? require("./editor-markdown.js") : window.FFTOMarkdown;
  const defaultSite = "https://fencing-tomsk.ru";
  const storagePrefix = "/storage/v1/object/public/news-images/";
  const limits = Object.freeze({ blocks: 60, text: 10_000, photos: 10, path: 500,
    caption: 180, headers: 8, header: 100, rows: 50, cell: 300, documentBytes: 140_000 });

  const plainObject = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
  const charCount = text => Array.from(text).length;
  function textOK(value, max, required = true) {
    return typeof value === "string" && charCount(value) <= max &&
      (!required || Boolean(value.trim())) && !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u.test(value);
  }
  function pathOK(path) {
    return typeof path === "string" && path.length <= limits.path &&
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(path) && path.split("/").every(segment => segment && segment !== "." && segment !== "..");
  }
  function dense(array) {
    // Programmatically constructed sparse arrays are invalid, just like missing/null JSON items.
    return Array.isArray(array) && Array.from(array).every(value => value !== undefined);
  }

  function validate(doc, { paths, authoringRosters = false } = {}) {
    const errors = [];
    if (!plainObject(doc) || doc.version !== 1 || !dense(doc.blocks) ||
        doc.blocks.length < 1 || doc.blocks.length > limits.blocks) {
      return { ok: false, errors: ["Нужен документ версии 1 с 1–60 блоками."] };
    }
    const allowed = (record, keys) => Object.keys(record).every(key => keys.includes(key));
    if (!allowed(doc, ["version", "blocks"])) return {ok:false,errors:["Документ содержит неизвестные поля."]};
    try {
      if (new TextEncoder().encode(JSON.stringify(doc)).length > limits.documentBytes) {
        return {ok:false,errors:["Уменьшите объём блоков новости перед сохранением."]};
      }
    } catch { return {ok:false,errors:["Документ содержит недопустимые значения."]}; }
    const available = paths == null ? null : new Set(paths);
    const used = new Set();
    doc.blocks.forEach((block, index) => {
      const error = message => errors.push(`Блок ${index + 1}: ${message}.`);
      if (!plainObject(block)) { error("неверный формат"); return; }
      switch (block.type) {
        case "text":
          if (!allowed(block, ["type", "text"]) || !textOK(block.text, limits.text)) error("нужен непустой текст до 10 000 символов");
          break;
        case "photos":
          if (!allowed(block, ["type", "paths"]) || !dense(block.paths) || !block.paths.length || block.paths.length > limits.photos) {
            error("укажите от 1 до 10 фотографий"); break;
          }
          for (const path of block.paths) {
            if (!pathOK(path)) { error("неверный путь к фотографии"); continue; }
            if (used.has(path)) error("фотография уже есть в статье");
            if (available && !available.has(path)) error("фотография не относится к этой новости");
            used.add(path);
          }
          break;
        case "table":
          if (!allowed(block, ["type", "caption", "headers", "rows"]) || !textOK(block.caption, limits.caption)) error("нужно название таблицы до 180 символов");
          if (!dense(block.headers) || !block.headers.length || block.headers.length > limits.headers ||
              !block.headers.every(header => textOK(header, limits.header))) {
            error("нужны 1–8 непустых заголовков до 100 символов"); break;
          }
          if (!dense(block.rows) || !block.rows.length || block.rows.length > limits.rows ||
              !block.rows.every(row => dense(row) && row.length === block.headers.length &&
                row.every(cell => textOK(cell, limits.cell, false)))) {
            error("нужны 1–50 строк той же ширины, что заголовки, с ячейками до 300 символов");
          } else if (authoringRosters && block.rows.some(row => row.some(cell => cell.includes(rosterMarker) && !splitRoster(cell)))) {
            error("привяжите состав к названию одной команды в одну строку");
          }
          break;
        default: error("неизвестный тип блока");
      }
    });
    if (used.size > limits.photos) errors.push("В одной новости допускается до 10 фотографий в блоках.");
    return { ok: errors.length === 0, errors };
  }

  function parsedOrigin(value) {
    try { return value ? new URL(value).origin : ""; } catch { return ""; }
  }

  function imageURL(photo, opts) {
    const raw = typeof photo.image_url === "string" ? photo.image_url : "";
    if (!raw) return "";
    const site = parsedOrigin(opts.siteOrigin || globalThis.location?.origin) || defaultSite;
    const storage = parsedOrigin(opts.storageOrigin || globalThis.SUPABASE_CONFIG?.url);
    // Deliberately allow temporary object URLs from this editor only in preview, not public output.
    if (opts.preview && raw.startsWith("blob:")) {
      try {
        const url = new URL(raw);
        return url.origin === site && !url.search && !url.hash ? url.href : "";
      } catch { return ""; }
    }
    let value;
    try { value = opts.resolveImage ? opts.resolveImage(raw, photo) : raw; } catch { return ""; }
    if (typeof value !== "string" || !/^(?:https:\/\/|\/(?!\/))/i.test(value) ||
        /[\s\\\x00-\x1F\x7F]/u.test(value)) return "";
    try {
      const url = new URL(value, site);
      if (url.username || url.password || url.search || url.hash) return "";
      if (storage && url.protocol === "https:" && url.origin === storage &&
          url.pathname === storagePrefix + photo.image_path && /\.(?:png|jpe?g|webp|gif|avif)$/i.test(photo.image_path)) return url.href;
      if ((url.origin === site || url.origin === defaultSite) && url.pathname.startsWith("/images/")) {
        const path = decodeURIComponent(url.pathname.slice("/images/".length));
        // Avoid SVG/HTML navigations through the lightbox's no-JS link fallback.
        if (pathOK(path) && /\.(?:png|jpe?g|webp|gif|avif)$/i.test(path)) return url.href;
      }
    } catch { /* Invalid and unsafe URLs do not produce an image or a link. */ }
    return "";
  }

  function medalRank(header) {
    const matches = String(header).trim().toLowerCase().match(/^([123])(?:\s*[-\u2013\u2014]?\s*\u0435)?\s+\u043c\u0435\u0441\u0442[\u043e\u0430]$/u);
    return matches ? Number(matches[1]) : 0;
  }

  // A row title has to name the whole row. Leave uncertain tables as scrollable tables.
  function cardRows({ headers, rows }) {
    const key = value => value.trim().toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/gu, " ");
    const columns = headers.map(key);
    const names = rows.map(([first]) => key(first.replace(/\*\*([^*\n]+)\*\*/g, "$1")));
    return columns.length >= 2 && columns.length <= 5 && new Set(columns).size === columns.length &&
      /^(?:возрастная категория|категория|зачет|группа|этап|дисциплина|турнир|показатель|дата)$/u.test(columns[0]) &&
      names.every(Boolean) && new Set(names).size === names.length;
  }

  // Explicit, readable syntax inside a v1 string cell. Older clients display both lines.
  // Do not infer a roster from punctuation, ordinary multiline text, or adjacent prose.
  const rosterMarker = "\n**Состав команды:** ";
  function splitRoster(value) {
    if (typeof value !== "string") return null;
    const at = value.indexOf(rosterMarker);
    if (at < 1) return null;
    const team = value.slice(0, at), names = value.slice(at + rosterMarker.length);
    if (!team.trim() || /[\r\n]/u.test(team + names)) return null;
    const members = names.split(",").map(name => name.trim());
    return members.every(Boolean) ? {team, members} : null;
  }

  function rosterCell(team, members) {
    return members.length ? team + rosterMarker + members.join(", ") : team;
  }

  function tableMarkup(block, anchorId) {
    const caption = markdown.escape(block.caption);
    const ranks = block.headers.map(medalRank);
    const isPodium = ranks[0] === 0 && [1, 2, 3].every(rank => ranks.filter(value => value === rank).length === 1);
    const stacked = cardRows(block);
    // Keep an explicit table structure when CSS changes display roles (notably in Safari).
    const role = name => stacked ? ` role="${name}"` : "";
    const headers = block.headers.map((header, i) => {
      const rank = isPodium ? ranks[i] : 0;
      const badge = rank ? `<span class="news-podium-medal" data-medal="${rank}" aria-hidden="true">${rank}</span>` : "";
      return `<th scope="col"${role("columnheader")}>${badge}${markdown.escape(header)}</th>`;
    }).join("");
    const inline = value => markdown.escape(value).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    const valueMarkup = (cell, rowTitle, header) => {
      const roster = splitRoster(cell);
      if (!roster) return inline(cell);
      const context = [roster.team.replace(/\*\*/g, ""), header, rowTitle].filter(Boolean).join(" · ");
      return inline(roster.team) + '<details class="news-cell-roster"><summary aria-label="' +
        markdown.escape("Состав команды: " + context) + '">Состав команды</summary><ul role="list">' +
        roster.members.map(name => "<li>" + markdown.escape(name) + "</li>").join("") + "</ul></details>";
    };
    const rows = block.rows.map(row => {
      const cells = row.map((cell, i) => {
        const contents = valueMarkup(cell, i > 0 ? row[0] : "", block.headers[i]);
        if ((isPodium || stacked) && i === 0) return `<th scope="row"${role("rowheader")}>${contents}</th>`;
        if (!stacked) return `<td>${contents}</td>`;
        const rank = isPodium ? ranks[i] : 0;
        const medal = rank ? ` data-medal="${rank}"` : "";
        // The label is for sighted readers only. Assistive tech uses the native column header.
        const label = `<span class="news-block-card-label" aria-hidden="true"${medal}>${markdown.escape(block.headers[i])}</span>`;
        const tag = splitRoster(cell) ? "div" : "span";
        return `<td role="cell">${label}<${tag} class="news-block-card-value">${contents}</${tag}></td>`;
      }).join("");
      return `<tr${role("row")}>${cells}</tr>`;
    }).join("");
    const hint = !stacked && block.headers.length >= 4 ? '<p class="news-block-scroll-hint" aria-hidden="true">\u0422\u0430\u0431\u043b\u0438\u0446\u0443 \u043c\u043e\u0436\u043d\u043e \u043f\u0440\u043e\u043a\u0440\u0443\u0442\u0438\u0442\u044c \u0432\u043f\u0440\u0430\u0432\u043e \u2192</p>' : "";
    const scroller = stacked ? ' data-compact="cards"' : ` role="region" aria-label="${caption}" tabindex="0"`;
    return `${hint}<div class="news-block-table-wrap"${anchorId ? ` id="${anchorId}"` : ""}${scroller} data-columns="${block.headers.length}"><table class="news-block-table${isPodium ? " news-block-table--podium" : ""}"${role("table")}><caption>${caption}</caption><thead${role("rowgroup")}><tr${role("row")}>${headers}</tr></thead><tbody${role("rowgroup")}>${rows}</tbody></table></div>`;
  }

  function protocolKind(caption) {
    const value = String(caption || "").toLocaleLowerCase("ru");
    const personal = /личн[а-яё]*/u.test(value);
    const team = /командн[а-яё]*/u.test(value);
    return personal === team ? null : personal ? "personal" : "team";
  }
  function protocolNavigation(doc) {
    if (!validate(doc).ok) return "";
    const kinds = new Set(doc.blocks.filter(block => block.type === "table").map(block => protocolKind(block.caption)));
    if (!kinds.has("personal") || !kinds.has("team")) return "";
    return '<nav class="news-protocol-nav" aria-label="Зачёты в статье"><a href="#news-protocol-personal">Личные</a><a href="#news-protocol-team">Командные</a></nav>';
  }

  function medalCards(text) {
    const paragraphs = text.trim().split(/\r?\n[\t ]*\r?\n/u);
    const heading = /^## ([^\r\n]+)$/u.exec(paragraphs[0]);
    if (!heading || !/^Составы?\s/iu.test(heading[1]) || paragraphs.length < 4 || (paragraphs.length - 1) % 3) return "";
    const cards = [];
    for (let i = 1; i < paragraphs.length; i += 3) {
      const match = /^### (([123])-е место)\s+[–—-]\s+([^\r\n]+)$/iu.exec(paragraphs[i]);
      const description = paragraphs[i + 1].trim();
      const names = paragraphs[i + 2].replace(/\.$/, "").split(",").map(value => value.trim());
      if (!match || !description || /\r|\n|^#|^[-*]\s/u.test(description) ||
          names.length < 2 || names.length > 12 || names.some(name => !name || /\r|\n|^#|^[-*]\s/u.test(name))) return "";
      const [, label, rank, title] = match;
      cards.push('<div class="news-roster-medal-card" data-medal="' + rank + '"><h3>'
        + '<span class="news-roster-medal-label"><span class="news-podium-medal" data-medal="' + rank + '" aria-hidden="true">'
        + rank + '</span>' + markdown.escape(label) + '</span>'
        + '<span class="news-roster-team">' + markdown.inline(title) + '</span></h3>'
        + '<p class="news-roster-category">' + markdown.inline(description) + '</p>'
        + '<ul class="news-roster-members" role="list">' + names.map(name => '<li>' + markdown.inline(name) + '</li>').join("") + '</ul></div>');
    }
    return '<section class="news-roster-section"><h2>' + markdown.inline(heading[1])
      + '</h2><div class="news-roster-grid">' + cards.join("") + '</div></section>';
  }

  function render(doc, photos, opts = {}) {
    if (!validate(doc).ok) return "";
    const byPath = new Map();
    for (const photo of Array.isArray(photos) ? photos : []) {
      if (!photo || !pathOK(photo.image_path)) continue;
      byPath.set(photo.image_path, byPath.has(photo.image_path) ? null : photo);
    }
    const anchorKinds = new Set();
    const addAnchors = Boolean(protocolNavigation(doc));
    return doc.blocks.map(block => {
      if (block.type === "text") {
        return `<div class="news-block-text">${medalCards(block.text) || markdown.render(block.text, { firstHeading: 2 })}</div>`;
      }
      if (block.type === "photos") {
        const items = block.paths.flatMap(path => {
          const photo = byPath.get(path);
          const url = photo && imageURL(photo, opts);
          if (!url) return [];
          const caption = typeof photo.caption === "string" ? photo.caption : "";
          const alt = (typeof photo.alt_text === "string" && photo.alt_text.trim()) ||
            markdown.plainText(caption) || opts.title || "Фотография к новости";
          const image = `<img src="${markdown.escape(url)}" alt="${markdown.escape(alt)}" loading="lazy" decoding="async">`;
          const media = opts.preview ? image : `<a href="${markdown.escape(url)}" data-photo-view>${image}</a>`;
          return `<figure>${media}${caption ? `<figcaption>${markdown.inline(caption)}</figcaption>` : ""}</figure>`;
        });
        return items.length ? `<div class="news-block-photos" data-columns="${Math.min(items.length, 3)}">${items.join("")}</div>` : "";
      }
      const kind = addAnchors && protocolKind(block.caption);
      const anchorId = kind && !anchorKinds.has(kind) ? "news-protocol-" + kind : null;
      if (anchorId) anchorKinds.add(kind);
      return tableMarkup(block, anchorId);
    }).join("");
  }

  const api = Object.freeze({ validate, render, limits, splitRoster, rosterCell, protocolNavigation });
  if (commonJS) module.exports = api;
  else window.FFTONewsBlocks = api;
})();
