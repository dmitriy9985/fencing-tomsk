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

  function validate(doc, { paths } = {}) {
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

  function render(doc, photos, opts = {}) {
    if (!validate(doc).ok) return "";
    const byPath = new Map();
    for (const photo of Array.isArray(photos) ? photos : []) {
      if (!photo || !pathOK(photo.image_path)) continue;
      byPath.set(photo.image_path, byPath.has(photo.image_path) ? null : photo);
    }
    return doc.blocks.map(block => {
      if (block.type === "text") {
        return `<div class="news-block-text">${markdown.render(block.text, { firstHeading: 2 })}</div>`;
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
      const caption = markdown.escape(block.caption);
      const headers = block.headers.map(header => `<th scope="col">${markdown.escape(header)}</th>`).join("");
      const inlineCell = value => markdown.escape(value).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      const rows = block.rows.map(row => `<tr>${row.map(cell => `<td>${inlineCell(cell)}</td>`).join("")}</tr>`).join("");
      const hint = block.headers.length >= 4 ? '<p class="news-block-scroll-hint" aria-hidden="true">Таблицу можно прокрутить вправо →</p>' : "";
      return `${hint}<div class="news-block-table-wrap" role="region" aria-label="${caption}" tabindex="0" data-columns="${block.headers.length}"><table class="news-block-table"><caption>${caption}</caption><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></div>`;
    }).join("");
  }

  const api = Object.freeze({ validate, render, limits });
  if (commonJS) module.exports = api;
  else window.FFTONewsBlocks = api;
})();
