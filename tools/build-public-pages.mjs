import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { competitionLinks, groupRelatedResults, newsCompetitionLinks } from "../js/competition-links.mjs";
import { build as calendarFile, googleCalendarUrl } from "../js/event-calendar.mjs";

import markdown from "../js/editor-markdown.js";
import newsShare from "../js/news-share.js";
import newsBlocks from "../js/news-blocks.js";
import "../js/sports-season.js";
const sports = globalThis.FFTOSportsSeason;
import competitionSchedule from "../js/competition-schedule.js";
import competitionPartners from "../js/competition-partners.js";

const origin = "https://fencing-tomsk.ru";
const projectOrigin = "https://niyxpscxjqundylwzycv.supabase.co";
const root = fileURLToPath(new URL("../", import.meta.url));
const federation = "Федерация фехтования Томской области";
const pageSize = 200;
const assetExtensions = new Set([".html", ".css", ".js", ".mjs", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff", ".woff2", ".avif", ".gif", ".pdf"]);
const sourceFolders = new Set(["admin", "images", "js"]);
// Resources outside the public asset directories are reviewed individually.
const requiredAssets = new Set(["support/payment-qr.png", "training/training.css", "admin/results-import-template.csv"]);
const rootFiles = new Set(["CNAME", "styles.css", "robots.txt", "sitemap.xml", "index.html"]);
const newsFields = "id,published,title,date,date_label,summary,content,image_url,cover_position,cover_fit,content_blocks,photos:news_photos(id,image_url,image_path,caption,alt_text,sort_order)";
const eventFields = "id,published,title,start_date,end_date,date_precision,date_month,date_year,location,category_label,status_override,eligibility_note,description,start_time,meeting_time,time_zone,organizer_contact,regulation_url,document_title,document_url,participant_groups,weapon_label,schedule,updated_at,results:competition_results(id,news_id,published,competition_date)" + competitionPartners.relation;
const escaped = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => escaped[char]);
const route = (kind, id) => `/${kind === "news" ? "news" : kind === "album" ? "gallery" : "calendar/event"}/${id}/`;
const dateFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function absoluteHttps(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), origin);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function publicImage(value, sourceFiles, bucket = "news-images") {
  const url = absoluteHttps(value);
  if (!url || url.search || url.hash) return "";
  if (url.origin === origin && decodePublicImagePath(url, sourceFiles)) return url.href;
  if (url.origin === projectOrigin && url.pathname.startsWith("/storage/v1/object/public/" + bucket + "/")) return url.href;
  return "";
}

function decodePublicImagePath(url, sourceFiles) {
  try {
    return url.pathname.startsWith("/images/") && sourceFiles.has(decodeURIComponent(url.pathname.slice(1)));
  } catch {
    return false;
  }
}

function publicDocument(value) {
  const url = absoluteHttps(value);
  if (!url || /^\/storage\/v1\/object\/(sign|authenticated)\//i.test(url.pathname)
      || [...url.searchParams.keys()].some(key => /token|signature|password|secret|^key$|credential/i.test(key))) return null;
  return url;
}

function getDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isNaN(date.valueOf()) ? null : date;
}

function formattedDate(value) {
  const date = getDate(value);
  return date ? dateFormat.format(date).replace(/\sг\.$/, "") : "";
}

function eventDate(item) {
  if (item.date_precision === "month" && item.date_year && item.date_month >= 1 && item.date_month <= 12) {
    const date = new Date(Date.UTC(item.date_year, item.date_month - 1, 1));
    return new Intl.DateTimeFormat("ru", { month: "long", year: "numeric", timeZone: "UTC" }).format(date) + ". Дата уточняется.";
  }
  const start = getDate(item.start_date);
  const end = getDate(item.end_date) || start;
  if (!start) return "Дата уточняется";
  const date = end > start ? dateFormat.formatRange(start, end) : dateFormat.format(start);
  return (item.date_precision === "approximate" ? "Ориентировочно " : "") + date;
}

function compact(value) {
  const chars = [...String(value ?? "").replace(/\s+/g, " ").trim()];
  return chars.length <= 170 ? chars.join("") : chars.slice(0, 169).join("").replace(/\s+\S*$/, "") + "…";
}

function replaceRequired(template, marker, replacement) {
  if (!marker.test(template)) throw new Error(`Missing page template field: ${marker}`);
  return template.replace(marker, () => replacement);
}

function detailPage(template, { item, kind, description, image, content }) {
  const canonical = origin + route(kind, item.id);
  const og = { type: kind === "news" ? "article" : "website", locale: "ru_RU", site_name: federation, title: item.title,
    description, url: canonical };
  if (image) {
    Object.assign(og, { image, "image:alt": item.title });
    if (kind !== "event") {
      og["image:secure_url"] = image;
      const type = newsShare.imageType(image);
      if (type) og["image:type"] = type;
    }
  }
  const meta = [
    `<meta name="description" content="${escape(description)}">`,
    `<link rel="canonical" href="${canonical}">`,
    ...Object.entries(og).map(([key, value]) => `<meta property="og:${key}" content="${escape(value)}">`)
  ];
  if (kind !== "event") {
    meta.push(`<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
      `<meta name="twitter:title" content="${escape(item.title)}">`,
      `<meta name="twitter:description" content="${escape(description)}">`);
    if (image) meta.push(`<meta name="twitter:image" content="${escape(image)}">`);
  }
  let page = template.replace(/^\s*<link rel="canonical"[^>]+>/m, "");
  page = replaceRequired(page, /<meta name="description" content="[^"]*">/, meta.join("\n  "));
  page = replaceRequired(page, /<title>[^<]*<\/title>/, `<title>${escape(item.title)} · ${federation}</title>`);
  const bodyAttributes = kind === "news" ? 'class="news-detail-mode" data-page="news"' : kind === "album" ? 'class="gallery-detail-open" data-page="gallery"' : 'data-page="calendar"';
  page = replaceRequired(page, /<body[^>]*>/, `<body data-publication-id="${item.id}" ${bodyAttributes}>`);
  if (kind === "news") {
    page = replaceRequired(page, /<section class="page-hero">[^]*?<\/section>/, "");
    page = replaceRequired(page, /<div class="news-page-list" id="news-list"[^>]*>[\s\S]*?<!-- PUBLIC_NEWS_END -->\s*<\/div>/, '<div id="news-list" hidden></div>');
    return replaceRequired(page, /<div class="news-detail-view" id="news-detail"[^>]*><\/div>/,
      `<div class="news-detail-view" id="news-detail" aria-live="polite">${content}</div>`);
  }
  if (kind === "album") {
    page = replaceRequired(page, /<section class="page-hero">[^]*?<\/section>/, "");
    return replaceRequired(page, /<!-- PUBLIC_GALLERY_START -->[\s\S]*?<!-- PUBLIC_GALLERY_END -->/, content);
  }
  return replaceRequired(page, /<article id="event-detail"[^>]*>[\s\S]*?<\/article>/,
    `<article id="event-detail" class="tournament-card" data-build-snapshot="true" aria-live="polite">${content}</article>`);
}

function relatedMarkup(links, heading = false) {
  if (!links.length) return "";
  return '<nav class="result-actions" aria-label="Связанные материалы">'
    + (heading ? "<h2>Связанные материалы</h2>" : "") + links.map(({ href, label }) =>
    `<a class="result-action" href="${escape(href)}">${escape(label)}</a>`).join("") + "</nav>";
}

function newsCoverMeta(item) {
  const pos = item.cover_position;
  const valid = Array.isArray(pos) && pos.length === 2
    && pos.every(value => Number.isInteger(value) && value >= 0 && value <= 100);
  const fit = item.cover_fit === "contain" || item.cover_fit === "cover" ? item.cover_fit : valid ? "cover" : "contain";
  const position = fit === "cover" && valid ? ` data-cover-position="${pos.join(",")}"` : "";
  return { fit, attrs: ` data-news-cover-fit="${fit}"${position}` };
}

function newsContent(item, sourceFiles, links = [], partners = []) {
  const summary = item.summary || item.content || "";
  const photos = [...(item.photos || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id)
    .map(photo => ({ ...photo, url: publicImage(photo.image_url, sourceFiles) })).filter(({ url }) => url);
  const cover = publicImage(item.image_url, sourceFiles);
  const time = item.date_label || formattedDate(item.date);
  const structured = newsBlocks.validate(item.content_blocks).ok;
  const gallery = !structured && photos.length ? `<section class="news-detail-gallery"><h2>Фотографии</h2><div class="news-detail-photo-grid photo-count-${Math.min(photos.length, 10)}">${photos.map(photo =>
    `<figure class="news-detail-photo"><a href="${escape(photo.url)}" data-photo-view><img src="${escape(photo.url)}" loading="lazy" alt="${escape(photo.alt_text || markdown.plainText(photo.caption) || item.title)}"></a>${photo.caption ? `<figcaption>${markdown.inline(photo.caption)}</figcaption>` : ""}</figure>`).join("")}</div></section>` : "";
  const subtitle = summary ? `<div class="news-detail-summary">${markdown.render(summary)}</div>` : "";
  const coverMeta = newsCoverMeta(item);
  const hero = cover ? `<figure class="news-detail-cover" data-news-cover-fit="${coverMeta.fit}"><a href="${escape(cover)}" data-photo-view><img src="${escape(cover)}" alt="${escape(item.title)}"${coverMeta.attrs}></a></figure>` : "";
  const body = (structured && newsBlocks.render(item.content_blocks, item.photos || [], {
    storageOrigin: projectOrigin, siteOrigin: origin, title: item.title,
    resolveImage: url => publicImage(url, sourceFiles)
  })) || markdown.render(item.content || item.summary) || "<p>Полный текст новости пока не добавлен.</p>";
  const articleMedia = hero + '<div class="news-detail-content">' + body + '</div>' + gallery;
  const count = (articleMedia.match(/data-photo-view(?=[ >])/g) || []).length;
  const withHint = count ? articleMedia.replace(/(<a [^>]*data-photo-view[^>]*><img [^>]*>)(<\/a>)/, '$1<span class="news-photo-hint">⌕ Увеличить · '+count+' фото</span>$2') : articleMedia;
  const protocolNav = structured ? newsBlocks.protocolNavigation(item.content_blocks) : "";
  return {
    description: newsShare.description(markdown.plainText(summary) || item.title),
    image: cover || photos[0]?.url,
    content: `<article class="news-detail-article"><a class="news-back-link" href="/news/">← Все новости</a>
<header class="news-detail-header"><time datetime="${escape(item.date)}">${escape(time)}</time><h1>${escape(item.title)}</h1>${subtitle}</header>
${relatedMarkup(links, true)}${protocolNav}${withHint}${competitionPartners.render(partners, projectOrigin)}</article>`
  };
}

function eventContent(item, links = []) {
  const date = eventDate(item), phase = sports.publicStatus(item), archived = phase === "past";
  const time = (value) => value ? value.slice(0, 5) + (item.time_zone === "Asia/Tomsk" ? " по Томску" : " по местному времени") : "";
  const participants = (item.participant_groups || []).map(({ label, birth_years }) => [label, birth_years].filter(Boolean).join(" · ")).filter(Boolean).join("; ");
  const facts = [
    ["Где", item.location], ["Категория соревнования", item.category_label], ["Кто допускается", sports.admissionText(item)], ["Группы участников", participants],
    ["Оружие", item.weapon_label],
    ["Связь с организатором", item.organizer_contact]
  ].filter(([, value]) => value).map(([label, value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join("");
  const link = (label, url) => `<a class="result-action" href="${escape(url)}">${escape(label)}</a>`;
  const documents = [["Положение о соревновании", item.regulation_url], [item.document_title, item.document_url]]
    .map(([label, url]) => [label, publicDocument(url)]).filter(([label, url]) => label && url).map(([label, url]) => link(label, url.href)).join("");
  let calendars = "";
  try {
    if (sports.mayExport(item, phase) && calendarFile(item)) {
      const apple = projectOrigin + `/functions/v1/calendar-event-ics/${item.id}.ics`;
      calendars = `<details class="event-calendar-options"><summary class="button button-red">Добавить в календарь</summary><div class="event-calendar-choices">${link("Apple Календарь", apple)} ${link("Google Календарь", googleCalendarUrl(item))}</div></details>`;
    }
  } catch {
    // Missing or invalid time zone does not prevent the public card from rendering.
  }
  const description = item.description ? `<section><h2>О соревновании</h2><div class="formatted-event-description">${markdown.render(item.description, { firstHeading: 3 })}</div></section>` : "";
  const source = Object.fromEntries(["date_precision", "start_date", "end_date", "date_year", "date_month", "status_override"]
    .filter(key => item[key] != null).map(key => [key, item[key]]));
  const badge = `<span class="event-phase" data-phase="${phase}" data-phase-input="${escape(JSON.stringify(source))}">${sports.statusLabel(phase)}</span>`;
  const timeFacts = [["Сбор", time(item.meeting_time)], ["Первый старт", time(item.start_time)]]
    .filter(([,v]) => v).map(([label,v]) => `<dt>${label}</dt><dd>${escape(v)}</dd>`).join("");
  const times = timeFacts ? `<dl class="event-times">${timeFacts}</dl>` : "";
  const programContent = (archived ? times : "") + competitionSchedule.render(item.schedule, item.time_zone) + description;
  const program = programContent ? `<details class="event-program"${archived ? "" : " open"}><summary>${archived ? "Архивная программа и подробности" : "Программа и подробности"}</summary>${programContent}</details>` : "";
  const related = relatedMarkup(links);
  const documentSection = documents ? `<section><h2>Документы</h2>${documents}</section>` : "";
  return {
    description: compact([date, item.location, markdown.plainText(item.description) || item.category_label || item.title].filter(Boolean).join(" · ")),
    content: `${badge}<p class="event-category">${escape(date)}</p><h1>${escape(item.title)}</h1>${archived ? related : ""}${facts ? `<dl>${facts}</dl>` : ""}
${archived ? "" : times}${program}${competitionPartners.render(item.partners, projectOrigin)}${documentSection}${archived ? "" : related}${calendars}`
  };
}

// Only published album rows and photos exposed by the anonymous read policy.
function galleryPhotos(item, files) {
  return [...(item.photos || [])].sort((a,b) => (a.sort_order ?? 0)-(b.sort_order ?? 0)
    || (a.created_at || "").localeCompare(b.created_at || "") || a.id-b.id)
    .map(photo => ({...photo, url: publicImage(photo.image_url, files, "gallery-images")}));
}
function galleryHeading(item, count, event, compact = false) {
  const title = compact ? "h2" : "h1";
  const date = formattedDate(item.event_date);
  const facts = (date ? `<time datetime="${escape(item.event_date)}">${escape(date)} г.</time>` : "")
    + `<span class="gallery-photo-count">${count} фото</span>`;
  return `<div class="gallery-album-heading"><${title}>${escape(item.title)}</${title}><p class="gallery-album-facts">${facts}</p>`
    + (!compact && event?.location ? `<p class="gallery-event-location">${escape(event.location)}</p>` : "")
    + (!compact && item.description?.trim() ? `<div class="gallery-album-description">${markdown.render(item.description, {firstHeading:3})}</div>` : "") + "</div>";
}
function galleryDetails(item, files, event, links) {
  const photos = galleryPhotos(item, files);
  const grid = photos.length ? `<div class="gallery-grid">${photos.map(photo => {
    const alt = escape(photo.alt_text || markdown.plainText(photo.caption) || item.title);
    const img = `<img loading="lazy" decoding="async" alt="${alt}"${photo.url ? ' src="'+escape(photo.url)+'"' : ""}>`;
    return `<figure class="gallery-photo">${photo.url ? '<a class="gallery-photo-frame" href="'+escape(photo.url)+'">'+img+'</a>' : '<div class="gallery-photo-frame">'+img+'</div>'}<figcaption>${markdown.inline(photo.caption || "")}</figcaption></figure>`;
  }).join("")}</div>` : '<p class="empty-state">В этом альбоме пока нет фотографий.</p>';
  return {
    description: newsShare.album.expected(item, photos[0]?.url, markdown.plainText(item.description || "")).description,
    image: photos[0]?.url,
    content: `<section class="gallery-album gallery-album-detail" id="album-${item.id}"><a class="start-link" href="/gallery/">← Все альбомы</a>${galleryHeading(item, photos.length, event)}${relatedMarkup(links)}${grid}${competitionPartners.render(event?.partners, projectOrigin)}</section>`
  };
}
function galleryList(items, files) {
  const sorted = [...items].sort((a,b)=>(a.sort_order??0)-(b.sort_order??0)||(b.event_date||"").localeCompare(a.event_date||"")||(b.created_at||"").localeCompare(a.created_at||"")||b.id-a.id);
  if (!sorted.length) return '<p class="empty-state">Пока нет опубликованных альбомов.</p>';
  return `<div class="gallery-album-list">${sorted.map(item=>{
    const photos=galleryPhotos(item,files),cover=photos[0],pos=cover?.cover_position;
    const valid=Array.isArray(pos)&&pos.length===2&&pos.every(v=>Number.isInteger(v)&&v>=0&&v<=100);
    return `<a class="gallery-album-card" href="${route("album",item.id)}">${cover?.url?'<img src="'+escape(cover.url)+'" alt="" loading="lazy" data-gallery-cover-fit="'+(valid?'cover':'contain')+'"'+(valid?' data-cover-position="'+pos.join(",")+'"':"")+'>':""}${galleryHeading(item,photos.length,null,true)}</a>`;
  }).join("")}</div>`;
}

function newsList(items, sourceFiles, home) {
  const sorted = [...items].sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.id - a.id);
  const [first, ...rest] = home ? sorted.slice(0, 3) : sorted;
  if (!first) return '<p class="empty-state">Пока нет опубликованных новостей.</p>';
  const media = (item) => {
    const image = publicImage(item.image_url, sourceFiles);
    return image ? `<img src="${escape(image)}" alt="${escape(item.title)}" loading="lazy"${newsCoverMeta(item).attrs}>` : "";
  };
  const date = item => `<time datetime="${escape(item.date)}">${escape(item.date_label || formattedDate(item.date))}</time>`;
  const summary = item => `<p>${escape(compact(markdown.plainText(item.summary || item.content)))}</p>`;
  const name = item => `<a class="home-news-link" href="${route("news", item.id)}">${escape(item.title)}</a>`;
  if (home) {
    return `<article class="news-featured">${media(first)}<div class="news-featured-body">${date(first)}<h3>${name(first)}</h3>${summary(first)}</div></article>
<div class="news-stream">${rest.map(item => `<article class="news-row"><div class="news-row-content">${date(item)}<h3>${name(item)}</h3></div><img class="row-arrow" src="/images/icons/arrow-right.svg" alt=""></article>`).join("")}</div>`;
  }
  const arrow = '<span class="news-read-link"><span>Читать полностью</span><img src="/images/icons/arrow-right.svg" alt="" aria-hidden="true"></span>';
  const firstThesis = item => {
    const plain = markdown.plainText(item.summary || item.content).trim();
    const paragraph = plain.split(/\n\s*\n/u)[0] || "";
    const sentence = paragraph.match(/^.*?[.!?](?=\s+[А-ЯЁA-Z]|$)/u)?.[0];
    return sentence?.length >= 45 ? sentence : paragraph;
  };
  const card = (item, featured) => {
    const image = media(item);
    const cls = featured ? "news-page-featured" : "news-card";
    const title = featured ? "h2" : "h3";
    const desc = featured ? firstThesis(item) : "";
    return `<article class="${cls}${image ? "" : " news-card-text-only"}"><a class="news-card-link" href="${route("news", item.id)}">${image ? `<figure class="${cls}-media">${image}</figure>` : ""}<div class="${cls}-body">${date(item)}<${title}>${escape(item.title)}</${title}>${desc ? `<p>${escape(desc)}</p>` : ""}${arrow}</div></a></article>`;
  };
  // No-JS generated fallback retains the full published archive; live hydration
  // exposes the first 12 following the lead and loads further pages in batches.
  const archive = rest.length ? `<section class="news-archive"><div class="news-archive-heading"><p class="kicker kicker-light">Архив федерации</p><h2>Все новости</h2></div><div class="news-archive-grid">${rest.map(item => card(item, false)).join("")}</div></section>` : "";
  return card(first, true) + archive;
}

async function publishedRows(table, fields, publicKey, request) {
  const rows = [];
  let after = 0;
  while (true) {
    const endpoint = new URL(`/rest/v1/${table}`, projectOrigin);
    endpoint.search = new URLSearchParams({ select: fields, published: "eq.true", id: `gt.${after}`, order: "id.asc", limit: String(pageSize) });
    if (table === "competition_events") {
      endpoint.searchParams.set("results.published", "eq.true");
      endpoint.searchParams.set("results.order", "id.desc");
    }
    if (table === "competition_results") {
      endpoint.searchParams.set("event_id", "is.null");
    }
    const response = await request(endpoint, {
      headers: { apikey: publicKey, "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) {
      const optionalFields = table === "news" ? ["cover_position", "cover_fit", "content_blocks"] : table === "competition_events" ? ["schedule", "status_override", "eligibility_note"] : table === "gallery_albums" ? ["cover_position"] : [];
      if (optionalFields.length && response.status === 400) {
        const error = await response.json().catch(() => null);
        if (table === "competition_events" && fields.includes(competitionPartners.relation)
            && competitionPartners.missingRelation(error)) {
          fields = fields.replace(competitionPartners.relation, "");
          continue;
        }
        const optional = optionalFields.find(column => error?.message?.includes(column));
        if (optional && fields.includes("," + optional)
            && ["42703", "PGRST204"].includes(error?.code) && error.message?.includes(optional)) {
          fields = fields.replace("," + optional, "");
          continue;
        }
      }
      throw new Error(`Public API ${table}: HTTP ${response.status}`);
    }
    const page = await response.json();
    if (!Array.isArray(page) || page.length > pageSize) throw new Error(`Unexpected public API response: ${table}`);
    if (!page.length) return rows;
    for (const item of page) {
      if (!Number.isSafeInteger(item?.id) || item.id <= after || item.published !== true
          || typeof item.title !== "string" || !item.title.trim()) throw new Error(`Invalid published row: ${table}`);
      after = item.id;
      rows.push(item);
    }
  }
}

function publicKeyFromConfig(config) {
  const key = config.match(/\banonKey:\s*"([^"]+)"/)?.[1] || "";
  if (key.startsWith("sb_publishable_")) return key;
  try {
    const claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
    if (claims.role === "anon") return key;
  } catch { /* Only a public key may be used to generate the artifact. */ }
  throw new Error("Expected a public Supabase key");
}

async function checkLocalResources(stage, files) {
  for (const path of requiredAssets) {
    if (!files.has(path)) throw new Error(`Missing required public resource: ${path}`);
  }
  for (const file of files) {
    if (![".html", ".css"].includes(extname(file))) continue;
    const content = await readFile(join(stage, file), "utf8");
    const refs = extname(file) === ".html"
      ? [...content.matchAll(/\s(?:src|href)\s*=\s*(["'])([^"'<>]+)\1/gi)].map(match => match[2])
      : [...content.matchAll(/url\(\s*["']?([^"'()]+?)["']?\s*\)/gi)].map(match => match[1]);
    for (const value of refs) {
      const url = new URL(value, origin + "/" + file);
      if (url.origin !== origin) continue;
      const path = decodeURIComponent(url.pathname.slice(1));
      const ext = extname(path).toLowerCase();
      if (!assetExtensions.has(ext) || ext === ".html") continue;
      if (!files.has(path)) throw new Error(`Missing local resource: ${path} (referenced by ${file})`);
    }
  }
}

export async function buildPublicPages(output, request = fetch, sourceRoot = root) {
  const target = resolve(output);
  sourceRoot = resolve(sourceRoot);
  if (target === sourceRoot || target.startsWith(sourceRoot + sep) || sourceRoot.startsWith(target + sep)) {
    throw new Error("Output must be outside the checkout");
  }
  const sitemap = await readFile(join(sourceRoot, "sitemap.xml"), "utf8");
  const mainPaths = [...sitemap.matchAll(/<loc>https:\/\/fencing-tomsk\.ru(\/[^<]*)<\/loc>/g)].map(match => match[1]);
  if (!mainPaths.includes("/") || mainPaths.some(path => !/^\/(?:[a-z-]+\/)*$/.test(path))) throw new Error("Invalid base sitemap");
  const mainFiles = new Set([...mainPaths, "/calendar/event/"].map(path => path.slice(1) + "index.html"));
  const tracked = execFileSync("git", ["ls-files", "-z", "--cached"], { cwd: sourceRoot }).toString().split("\0").filter(Boolean);
  const files = new Set(tracked.filter(file => rootFiles.has(file) || mainFiles.has(file) || requiredAssets.has(file)
    || /^(google[0-9a-f]+|yandex_[0-9a-f]+)\.html$/.test(file)
    || (sourceFolders.has(file.split("/")[0]) && assetExtensions.has(extname(file)))));
  const config = await readFile(join(sourceRoot, "js/supabase-config.js"), "utf8");
  const key = publicKeyFromConfig(config);
  const [news, events, albums, standaloneResults] = await Promise.all([
    publishedRows("news", newsFields, key, request),
    publishedRows("competition_events", eventFields, key, request),
    publishedRows("gallery_albums", "id,title,published,event_id,description,event_date,sort_order,created_at,photos:gallery_photos(id,image_url,caption,alt_text,sort_order,created_at,cover_position)", key, request),
    publishedRows("competition_results", "id,title,published,news_id,competition_date", key, request)
  ]);
  const stage = await mkdtemp(join(dirname(target), ".ffto-pages-"));
  const created = new Set(files);
  async function write(path, content) {
    const destination = join(stage, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content);
    created.add(path);
  }
  try {
    for (const file of files) {
      const source = join(sourceRoot, file);
      if (!(await lstat(source)).isFile()) throw new Error(`Public asset is not a regular file: ${file}`);
      await mkdir(dirname(join(stage, file)), { recursive: true });
      await copyFile(source, join(stage, file));
    }
    const ids = { news: news.map(item => item.id), event: events.map(item => item.id), album: albums.map(item => item.id) };
    const routesScript = await readFile(join(stage, "js/publication-routes.js"), "utf8");
    const routeCode = replaceRequired(routesScript, /\/\* GENERATED_PUBLICATION_IDS \*\/ \{ news: \[\], event: \[\], album: \[\] \}/, JSON.stringify(ids));
    await write("js/publication-routes.js", routeCode);
    const routeVersion = createHash("sha256").update(routeCode).digest("hex").slice(0, 16);
    for (const path of ["index.html", "news/index.html", "calendar/index.html", "calendar/event/index.html", "gallery/index.html", "results/index.html"]) {
      const template = await readFile(join(stage, path), "utf8");
      await write(path, replaceRequired(template, /\/js\/publication-routes\.js/, "/js/publication-routes.js?v=" + routeVersion));
    }
    const newsTemplate = await readFile(join(stage, "news/index.html"), "utf8");
    const eventTemplate = await readFile(join(stage, "calendar/event/index.html"), "utf8");
    const galleryTemplate = await readFile(join(stage, "gallery/index.html"), "utf8");
    const newsById = new Map(news.map(item => [item.id, item]));
    const eventLinks = new Map();
    const albumEventLinks = new Map();
    const eventsById = new Map(events.map(item => [item.id,item]));
    const resultsByNews = new Map();
    function registerResult(result) {
      if (!result.news) return;
      const id = result.news.id;
      if (!resultsByNews.has(id)) resultsByNews.set(id, []);
      resultsByNews.get(id).push(result);
    }
    for (const item of events) {
      const event = { id: item.id, albums: albums.filter(album => album.event_id === item.id), partners: item.partners };
      const results = (item.results || []).filter(result => result.published === true)
        .map(result => ({ ...result, event, news: newsById.get(result.news_id) }));
      results.forEach(registerResult);
      eventLinks.set(item.id, competitionLinks({ event, results, albums: event.albums }, { exclude: "event" }));
      albumEventLinks.set(item.id, competitionLinks({ event, results }, { exclude: "album", compact: true }));
    }
    standaloneResults.forEach(result => registerResult({ ...result, news: newsById.get(result.news_id) }));
    const newsDetails = new Map(news.map(item => {
      const rows = resultsByNews.get(item.id) || [];
      const links = newsCompetitionLinks(groupRelatedResults(rows));
      const partners = competitionPartners.linksForEvents(rows.map(row => row.event));
      return [item.id, newsContent(item, files, links, partners)];
    }));
    for (const [kind, items, template] of [["news", news, newsTemplate], ["event", events, eventTemplate]]) {
      for (const item of items) {
        const parts = kind === "news" ? newsDetails.get(item.id) : eventContent(item, eventLinks.get(item.id));
        if (kind === "event") {
          parts.image = (item.results || []).filter(result => result.published === true)
            .map(result => newsDetails.get(result.news_id)?.image).find(Boolean);
        }
        await write(route(kind, item.id).slice(1) + "index.html", detailPage(template, { item, kind, ...parts }));
      }
    }
    for (const item of albums) {
      const parts = galleryDetails(item, files, eventsById.get(item.event_id), albumEventLinks.get(item.event_id) || []);
      await write(route("album", item.id).slice(1) + "index.html", detailPage(galleryTemplate,{item,kind:"album",...parts}));
    }
    await write("gallery/index.html", replaceRequired(galleryTemplate,/<!-- PUBLIC_GALLERY_START -->[\s\S]*?<!-- PUBLIC_GALLERY_END -->/,galleryList(albums,files)));
    for (const file of ["index.html", "news/index.html"]) {
      const template = await readFile(join(stage, file), "utf8");
      const marker = /<!-- PUBLIC_NEWS_START -->[\s\S]*?<!-- PUBLIC_NEWS_END -->/;
      await write(file, replaceRequired(template, marker, newsList(news, files, file === "index.html")));
    }
    const detailUrls = Object.entries(ids).flatMap(([kind, list]) => list.map(id => `  <url><loc>${origin + route(kind, id)}</loc></url>`));
    await write("sitemap.xml", replaceRequired(sitemap, /<\/urlset>/, [...detailUrls, "</urlset>"].join("\n")));
    await write(".nojekyll", "");
    await checkLocalResources(stage, created);
    const digest = createHash("sha256");
    for (const file of [...created].sort()) {
      const hash = createHash("sha256").update(await readFile(join(stage, file))).digest("hex");
      digest.update(`${file}\0${hash}\n`);
    }
    const hash = digest.digest("hex");
    await write("publication-build.json", JSON.stringify({ hash }) + "\n");
    await rename(stage, target);
    return { news: news.length, events: events.length, albums: albums.length, urls: mainPaths.length + detailUrls.length, hash };
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const output = process.argv[2];
  if (!output) throw new Error("Usage: node tools/build-public-pages.mjs /path/outside/checkout");
  console.log(JSON.stringify(await buildPublicPages(output)));
}
