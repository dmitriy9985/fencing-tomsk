import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildPublicPages } from "../tools/build-public-pages.mjs";

const origin = "https://fencing-tomsk.ru";
const photo = "/images/awards/shutova2026/shutova2026-960.webp";
const news = (id, fields = {}) => ({ id, published: true, title: `Новость ${id}`, date: "2026-05-17",
  summary: `Кратко о новости ${id}`, content: `Полный текст новости ${id}`, ...fields });
const event = (id, fields = {}) => ({ id, published: true, title: `Соревнование ${id}`,
  start_date: "2026-12-06", date_precision: "exact", location: "Акватика", meeting_time: "09:00",
  start_time: "10:00", time_zone: "Asia/Tomsk", description: "Большой зал предоставлен до 14:00.",
  participant_groups: [{ label: "Мужчины и женщины", birth_years: "2013 и старше" }], ...fields });

function fixture({ newsRows = [], eventRows = [], albumRows = [], standaloneResults = [], pageSize = 200 } = {}) {
  return async (url, request) => {
    assert.ok(request.headers.apikey);
    assert.equal(url.searchParams.get("published"), "eq.true");
    assert.equal(url.searchParams.get("order"), "id.asc");
    const rows = ({ news: newsRows, competition_events: eventRows, gallery_albums: albumRows,
      competition_results: standaloneResults })[url.pathname.split("/").at(-1)];
    if (rows === eventRows) assert.equal(url.searchParams.get("results.published"), "eq.true");
    if (rows === standaloneResults) assert.equal(url.searchParams.get("event_id"), "is.null");
    const after = Number(url.searchParams.get("id").slice(3));
    return Response.json(rows.filter(row => row.published && row.id > after).slice(0, pageSize));
  };
}

async function tempDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "ffto-public-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function checkMarkup(html, path, title, content) {
  assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
  assert.ok(html.includes(`rel="canonical" href="${origin + path}"`));
  assert.ok(html.includes(`property="og:url" content="${origin + path}"`));
  assert.ok(html.includes(`property="og:title" content="${title}"`));
  assert.ok(html.includes(`<h1>${title}</h1>`));
  assert.equal((html.match(/<h1>/g) || []).length, 1);
  assert.ok(html.includes(content));
}

test("separate public HTML, metadata, sitemap, and fingerprint on successive builds", async (t) => {
  const dir = await tempDirectory(t);
  const initial = join(dir, "initial");
  const published = news(1, { title: 'Шпага <script> & "Томск"', image_url: photo, cover_position: [28, 12], date: "2026-05-18" });
  const hidden = news(2, { published: false, content: "PRIVATE_NEWS_SENTINEL" });
  const current = fixture({ newsRows: [published, hidden, news(9)], eventRows: [
    event(8, { results: [{ published: true, news_id: 1 }], regulation_url: "https://example.org/rules?id=8" }),
    event(10, { results: [{ published: false, news_id: 1 }, { published: true, news_id: 2 }],
      regulation_url: "https://example.org/file?token=PRIVATE_LINK_SENTINEL" }),
    event(11, { published: false, description: "PRIVATE_EVENT_SENTINEL" })
  ], pageSize: 1 });
  const result = await buildPublicPages(initial, current);
  assert.deepEqual([result.news, result.events, result.urls], [2, 2, 17]);
  const home = await readFile(join(initial, "index.html"), "utf8");
  const homeUrl = "https://fencing-tomsk.ru/";
  const [organization, website] = JSON.parse(home.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/
  )[1])["@graph"];
  assert.equal(organization.url, homeUrl);
  assert.deepEqual(organization.alternateName, ["ФФТО", "FFTO"]);
  assert.deepEqual(website.publisher, { "@id": organization["@id"] });
  assert.equal(website.url, homeUrl);
  assert(website.alternateName.includes("Fencing Tomsk"));
  assert.match(home, /Краткое название федерации — ФФТО \(FFTO\)/);
  assert.match(home, /<meta property="og:url" content="https:\/\/fencing-tomsk\.ru\/">/);
  assert.match(home, /<img[^>]+data-cover-position="28,12"/);
  const first = await readFile(join(initial, "news/1/index.html"), "utf8");
  const ninth = await readFile(join(initial, "news/9/index.html"), "utf8");
  const eighth = await readFile(join(initial, "calendar/event/8/index.html"), "utf8");
  const tenth = await readFile(join(initial, "calendar/event/10/index.html"), "utf8");
  checkMarkup(first, "/news/1/", "Шпага &lt;script&gt; &amp; &quot;Томск&quot;", "Полный текст новости 1");
  assert.match(first, /class="news-detail-cover"><a [^>]+data-photo-view>/);
  assert.doesNotMatch(first, /data-cover-position=/);
  checkMarkup(ninth, "/news/9/", "Новость 9", "Полный текст новости 9");
  checkMarkup(eighth, "/calendar/event/8/", "Соревнование 8", "Большой зал предоставлен до 14:00.");
  checkMarkup(tenth, "/calendar/event/10/", "Соревнование 10", "10:00 по Томску");
  assert.match(eighth, /https:\/\/example\.org\/rules\?id=8/);
  assert.doesNotMatch(tenth, /PRIVATE_LINK_SENTINEL/);
  for (const html of [first, eighth]) assert.ok(html.includes(`property="og:image" content="${origin + photo}"`));
  for (const html of [ninth, tenth]) assert.doesNotMatch(html, /property="og:image"/);
  assert.doesNotMatch(first, /<script> &/);
  assert.doesNotMatch(await readFile(join(initial, "index.html"), "utf8"), /PRIVATE_NEWS_SENTINEL|\/news\/2\//);
  await assert.rejects(readFile(join(initial, "news/2/index.html")), { code: "ENOENT" });
  await assert.rejects(readFile(join(initial, "calendar/event/11/index.html")), { code: "ENOENT" });
  assert.ok(!(await readdir(initial)).some(name => ["AGENTS.md", "docs", "tools", "supabase", ".git"].includes(name)));
  const sitemap = await readFile(join(initial, "sitemap.xml"), "utf8");
  assert.match(sitemap, /calendar\/event\/8\//);
  assert.doesNotMatch(sitemap, /news\/2\/|event\/11\//);
  assert.equal((await buildPublicPages(join(dir, "same"), current)).hash, result.hash);
  const updated = join(dir, "updated");
  const next = await buildPublicPages(updated, fixture({
    newsRows: [news(1, { published: false }), news(2, { title: "Исправленный заголовок" })],
    eventRows: [event(8, { published: false }), event(10)]
  }));
  assert.notEqual(result.hash, next.hash);
  await assert.rejects(readFile(join(updated, "news/1/index.html")), { code: "ENOENT" });
  await assert.rejects(readFile(join(updated, "calendar/event/8/index.html")), { code: "ENOENT" });
  assert.match(await readFile(join(updated, "news/2/index.html"), "utf8"), /Исправленный заголовок/);
  assert.doesNotMatch(await readFile(join(updated, "sitemap.xml"), "utf8"), /news\/1\/|event\/8\//);
});

test("a fresh build reflects published and edited records with stable URLs", async (t) => {
  const dir = await tempDirectory(t);
  const draftNews = news(50, { published: false, title: "Черновик новости" });
  const draftEvent = event(60, { published: false, title: "Черновик турнира" });
  const build = async (name, newsRow, eventRow) => {
    const path = join(dir, name);
    const result = await buildPublicPages(path, fixture({ newsRows: [newsRow], eventRows: [eventRow] }));
    return { path, hash: result.hash, sitemap: await readFile(join(path, "sitemap.xml"), "utf8") };
  };

  const before = await build("before", draftNews, draftEvent);
  assert.doesNotMatch(before.sitemap, /\/news\/50\/|\/calendar\/event\/60\//);
  await assert.rejects(readFile(join(before.path, "news/50/index.html")), { code: "ENOENT" });
  await assert.rejects(readFile(join(before.path, "calendar/event/60/index.html")), { code: "ENOENT" });

  const newsRow = { ...draftNews, published: true, title: "Новая новость", image_url: photo };
  const eventRow = { ...draftEvent, published: true, title: "Новый турнир",
    results: [{ id: 70, news_id: 50, published: true }] };
  const first = await build("published", newsRow, eventRow);
  for (const route of ["/news/50/", "/calendar/event/60/"]) assert.ok(first.sitemap.includes(origin + route));
  assert.notEqual(first.hash, before.hash);

  const second = await build("edited", { ...newsRow, title: "Уточнённая новость", summary: "Новый анонс" },
    { ...eventRow, title: "Уточнённый турнир", location: "Другой зал" });
  assert.notEqual(second.hash, first.hash);
  assert.equal(second.sitemap, first.sitemap);
  const article = await readFile(join(second.path, "news/50/index.html"), "utf8");
  const card = await readFile(join(second.path, "calendar/event/60/index.html"), "utf8");
  checkMarkup(article, "/news/50/", "Уточнённая новость", "Новый анонс");
  checkMarkup(card, "/calendar/event/60/", "Уточнённый турнир", "Другой зал");
  assert.match(article, /property="og:description" content="Новый анонс"/);
  assert.match(card, /property="og:description" content="[^"]*Другой зал/);
  for (const html of [article, card]) assert.ok(html.includes(`property="og:image" content="${origin + photo}"`));
});

test("generated detail pages link only published materials and one result per tournament", async (t) => {
  const output = join(await tempDirectory(t), "site");
  await buildPublicPages(output, fixture({
    newsRows: [news(14, { image_url: photo, photos: [{ id: 1, image_url: photo }] }), news(15, { published: false })],
    eventRows: [event(8, { results: [
      { id: 10, news_id: 14, published: true, competition_date: "2026-11-29" },
      { id: 9, news_id: 14, published: true, competition_date: "2026-11-29" },
      { id: 7, news_id: 14, published: true, competition_date: "2026-11-28" },
      { id: 99, news_id: 15, published: false }
    ] }), event(11, { results: [{ id: 33, published: true, news_id: 15 }] })],
    albumRows: [
      { id: 4, title: "СФО", published: true, event_id: 8 },
      { id: 5, title: "Черновик", published: false, event_id: 8 },
      { id: 6, title: "Общий альбом", published: true, event_id: null }
    ],
    standaloneResults: [{ id: 20, title: "Отдельный результат", published: true, news_id: 14 }]
  }));
  const eventHtml = await readFile(join(output, "calendar/event/8/index.html"), "utf8");
  const newsHtml = await readFile(join(output, "news/14/index.html"), "utf8");
  for (const html of [eventHtml, newsHtml]) {
    assert.equal((html.match(/href="\/gallery\/#album-4"/g) || []).length, 1);
    assert.equal((html.match(/href="\/results\/#result-9"/g) || []).length, 1);
    assert.doesNotMatch(html, /#album-[56]|#result-(7|10|99)|href="\/news\/15\//);
  }
  assert.match(eventHtml, /href="\/news\/14\/"/);
  assert.match(newsHtml, /href="\/calendar\/event\/8\/"/);
  assert.match(newsHtml, /href="\/results\/#result-20"/);
  assert.match(newsHtml, /news-detail-summary[\s\S]*<h2>Связанные материалы<\/h2>[\s\S]*>Результаты<\/a>[\s\S]*>Результаты<\/a>[\s\S]*>Фотоальбом<\/a>[\s\S]*>О соревновании<\/a>[\s\S]*news-detail-cover[\s\S]*news-detail-content[\s\S]*news-detail-gallery/);
  assert.doesNotMatch(await readFile(join(output, "calendar/event/11/index.html"), "utf8"), /href="\/news\/15\//);
});

test("build supports news records before the cover-position migration", async (t) => {
  const output = join(await tempDirectory(t), "site");
  const request = fixture({ newsRows: [news(1, { image_url: photo })] });
  let rejected = 0;
  await buildPublicPages(output, (url, options) => {
    if (url.pathname.endsWith("/news") && url.searchParams.get("select").includes("cover_position")) {
      rejected++;
      return Response.json({ code: "42703", message: "column news.cover_position does not exist" }, { status: 400 });
    }
    return request(url, options);
  });
  assert.equal(rejected, 1);
  assert.match(await readFile(join(output, "news/1/index.html"), "utf8"), /data-photo-view/);
  assert.doesNotMatch(await readFile(join(output, "index.html"), "utf8"), /data-cover-position=/);
});

test("build publishes reviewed local resources byte for byte", async (t) => {
  const output = join(await tempDirectory(t), "site");
  await buildPublicPages(output, fixture());
  for (const path of ["support/payment-qr.png", "training/training.css"]) {
    assert.deepEqual(await readFile(join(output, path)), await readFile(new URL("../" + path, import.meta.url)));
  }
});

test("API failure or unexpected draft refuses to produce a deployable artifact", async (t) => {
  const dir = await tempDirectory(t);
  const target = join(dir, "site");
  await assert.rejects(buildPublicPages(target, async () => new Response(null, { status: 503 })), /HTTP 503/);
  await assert.rejects(buildPublicPages(target, async () => Response.json([news(1, { published: false })])), /Invalid published row/);
  assert.deepEqual(await readdir(dir), []);
});

test("legacy links follow generated routes with UTM and fragment, or continue to the live loader", async (t) => {
  const dir = await tempDirectory(t);
  const target = join(dir, "site");
  await buildPublicPages(target, fixture({ newsRows: [news(1)], eventRows: [event(10)] }));
  const script = await readFile(join(target, "js/publication-routes.js"), "utf8");
  for (const [path, expected] of [
    ["/news/index.html?id=1&utm_source=max&utm_medium=messenger#main-content", "/news/1/?utm_source=max&utm_medium=messenger#main-content"],
    ["/calendar/event/?id=10", "/calendar/event/10/"],
    ["/news/?id=2", null],
    ["/news/?id=1&id=1", null],
    ["/news/1/?id=2", null]
  ]) {
    let redirect = null;
    const location = new URL(origin + path);
    location.replace = url => { redirect = url; };
    const window = {};
    runInNewContext(script, { URL, location, window });
    assert.equal(redirect, expected && origin + expected);
    assert.equal(window.FFTO_PUBLICATIONS.redirecting, Boolean(expected));
    assert.equal(window.FFTO_PUBLICATIONS.href("news", 2), "/news/?id=2");
  }
});

test("analytics keeps consent, stable route validation and sanitized MAX UTM", async () => {
  const js = await readFile(new URL("../js/analytics.js", import.meta.url), "utf8");
  function count(path, id, consent, redirecting = false) {
    const location = new URL(origin + path);
    const calls = [];
    const element = () => ({
      append() {}, setAttribute() {}, querySelector() { return {}; },
      addEventListener(name, listener) { if (name === "load") this.load = listener; }
    });
    const document = {
      body: { ...element(), dataset: { publicationId: id } }, referrer: "",
      querySelector: element, createElement: element, addEventListener() {},
      getElementById: name => name === "main-content" ? {} : null,
      head: { append(script) { script.load(); calls.push(...window.ym.a.map(args => [...args])); } }
    };
    const storage = { getItem: () => consent ? JSON.stringify({ value: "yes", at: 100 }) : null };
    const window = { addEventListener() {}, FFTO_PUBLICATIONS: { redirecting } };
    runInNewContext(js, { URL, URLSearchParams, document, location, window, localStorage: storage, sessionStorage: storage });
    return calls;
  }
  const utm = "?utm_source=max&utm_medium=messenger";
  assert.equal(count("/news/1/" + utm, "1", true)[1][2], origin + "/news/?utm_medium=messenger&utm_source=max");
  assert.equal(count("/calendar/event/10/" + utm, "10", true)[1][2], origin + "/calendar/event/?utm_medium=messenger&utm_source=max");
  assert.equal(count("/news/?id=1", undefined, true)[1][2], origin + "/news/");
  for (const calls of [
    count("/news/1/" + utm, "1", false), count("/news/1/" + utm, "2", true),
    count("/news/1/" + utm + "&secret=example", "1", true), count("/news/1/?id=2", "1", true),
    count("/news/1/" + utm + "&utm_source=max", "1", true), count("/news/1/#private", "1", true),
    count("/news/?id=1" + utm.replace("?", "&"), undefined, true, true)
  ]) assert.equal(calls.length, 0);
});
