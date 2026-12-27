import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildPublicPages } from "../tools/build-public-pages.mjs";
import "./news-share.test.mjs";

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
  assert.match(first, /class="news-detail-cover" data-news-cover-fit="cover"><a [^>]+data-photo-view>/);
  assert.match(first, /data-cover-position="28,12"/);
  checkMarkup(ninth, "/news/9/", "Новость 9", "Полный текст новости 9");
  checkMarkup(eighth, "/calendar/event/8/", "Соревнование 8", "Большой зал предоставлен до 14:00.");
  checkMarkup(tenth, "/calendar/event/10/", "Соревнование 10", "10:00 по Томску");
  assert.match(eighth, /https:\/\/example\.org\/rules\?id=8/);
  assert.doesNotMatch(tenth, /PRIVATE_LINK_SENTINEL/);
  for (const html of [home, first, ninth, eighth, tenth]) {
    assert.match(html, /<a href="\/training\/" data-nav="training">Расписание<\/a>/);
    assert.match(html, /<a href="\/calendar\/" data-nav="calendar">Календарь<\/a>/);
    assert.match(html, /<details class="nav-more"><summary>Другие разделы<\/summary>/);
    assert.match(html, /<a href="\/organizations\/" data-nav="organizations">Где заниматься<\/a>/);
  }
  for (const html of [first, eighth]) assert.ok(html.includes(`property="og:image" content="${origin + photo}"`));
  for (const html of [ninth, tenth]) assert.doesNotMatch(html, /property="og:image"/);
  assert.ok(first.includes(`property="og:image:secure_url" content="${origin + photo}"`));
  assert.match(first,/property="og:image:type" content="image\/webp"/);
  assert.match(first,/name="twitter:card" content="summary_large_image"/);
  assert.ok(first.includes(`name="twitter:image" content="${origin + photo}"`));
  assert.match(ninth,/name="twitter:card" content="summary"/);
  assert.doesNotMatch(ninth,/name="twitter:image"/);
  assert.doesNotMatch(first, /<script> &/);
  assert.doesNotMatch(await readFile(join(initial, "index.html"), "utf8"), /PRIVATE_NEWS_SENTINEL|\/news\/2\//);
  await assert.rejects(readFile(join(initial, "news/2/index.html")), { code: "ENOENT" });
  await assert.rejects(readFile(join(initial, "calendar/event/11/index.html")), { code: "ENOENT" });
  assert.ok(!(await readdir(initial)).some(name => ["AGENTS.md", "docs", "tools", "supabase", ".git"].includes(name)));
  for (const path of ["admin/requests/index.html","demo-assets/form.js","demo-assets/admin.js","tools/training-request-preview.mjs","demo-api/requests"]) {
    await assert.rejects(readFile(join(initial,path)), {code:"ENOENT"});
  }
  for (const path of ["start/index.html","admin/index.html"]) {
    assert.doesNotMatch(await readFile(join(initial,path),"utf8"), /demo-api|demo-assets|training-request-demo|ffto_demo_admin/);
  }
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
    assert.equal((html.match(/href="\/gallery\/4\/"/g) || []).length, 1);
    assert.equal((html.match(/href="\/results\/#result-9"/g) || []).length, 1);
    assert.doesNotMatch(html, /\/gallery\/[56]\/|#result-(7|10|99)|href="\/news\/15\//);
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
  for (const path of ["support/payment-qr.png", "training/training.css", "admin/results-import-template.csv", "js/gallery-justified.js"]) {
    assert.deepEqual(await readFile(join(output, path)), await readFile(new URL("../" + path, import.meta.url)));
  }
  await assert.rejects(readFile(join(output, "tools/gallery-comparison.html")), { code: "ENOENT" });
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
  await buildPublicPages(target, fixture({ newsRows: [news(1)], eventRows: [event(10)], albumRows:[{id:9,title:"Праздник",published:true}] }));
  const script = await readFile(join(target, "js/publication-routes.js"), "utf8");
  for (const [path, expected] of [
    ["/news/index.html?id=1&utm_source=max&utm_medium=messenger#main-content", "/news/1/?utm_source=max&utm_medium=messenger#main-content"],
    ["/calendar/event/?id=10", "/calendar/event/10/"],
    ["/news/?id=2", null],
    ["/news/?id=1&id=1", null],
    ["/news/1/?id=2", null],
    ["/gallery/#album-9", "/gallery/9/"],
    ["/gallery/?utm_source=max#album-9", "/gallery/9/?utm_source=max"],
    ["/gallery/#album-10", null],
    ["/gallery/9/", null]
  ]) {
    let redirect = null;
    const location = new URL(origin + path);
    location.replace = url => { redirect = url; };
    const window = {};
    runInNewContext(script, { URL, location, window });
    assert.equal(redirect, expected && origin + expected);
    assert.equal(window.FFTO_PUBLICATIONS.redirecting, Boolean(expected));
    assert.equal(window.FFTO_PUBLICATIONS.href("news", 2), "/news/?id=2");
    assert.equal(window.FFTO_PUBLICATIONS.href("album", 9), "/gallery/9/");
    assert.equal(window.FFTO_PUBLICATIONS.href("album", 10), "/gallery/#album-10");
  }
});

test("public artifact has no Metrika integration and retains the privacy policy", async (t) => {
  const output = join(await tempDirectory(t), "site");
  await buildPublicPages(output, fixture({ newsRows: [news(1)], eventRows: [event(10)] }));
  const files = await readdir(output, { recursive: true });
  for (const path of ["js/analytics.js", "privacy/analytics-consent/index.html"]) {
    assert(!files.includes(path), path);
  }
  for (const path of files.filter(path => /\.(?:html|css|m?js)$/.test(path))) {
    const source = await readFile(join(output, path), "utf8");
    assert.doesNotMatch(source, /mc\.yandex|114258187|reachGoal|data-analytics-goal|analytics-consent|analytics\.js|analytics-notice/i, path);
    if (path.endsWith("index.html") && !path.startsWith("admin/")) {
      assert.match(source, /class="footer-privacy" href="\/privacy\/"/, path);
    }
  }
});

test("renders existing Markdown and optional multi-day schedules without executable markup", async (t) => {
  const output = await tempDirectory(t);
  const city = event(11, {
    title: "Турнир «Юный мушкетёр»", start_date: "2026-12-19", end_date: "2026-12-20",
    description: "### Условия\n*Местное время*\n\n[Положение](https://example.org/rules)",
    schedule: [
      { date: "2026-12-20", category: "Команды", note: "<img src=x onerror=alert(1)>" },
      { date: "2026-12-19", category: "Мальчики 2013–2014", meeting_time: "08:00", start_time: "09:00" }
    ]
  });
  await buildPublicPages(output, fixture({
    newsRows: [news(16, {
      summary: "**Бронзовая медаль**",
      content: "## Результаты\n**Томская область**\n\n• Александр Будько — 3-е место.\n• Другие участники\n\n3. *Место*\n5. Участник\n\n[Ссылка](javascript:alert(1)) <script>alert(1)</script>"
    })],
    eventRows: [event(10), city]
  }));
  const article = await readFile(join(output, "news/16/index.html"), "utf8");
  const calendar = await readFile(join(output, "calendar/event/11/index.html"), "utf8");
  assert.match(article, /content="Бронзовая медаль"/);
  assert.match(article, /<h2>Результаты<\/h2><p><strong>Томская область<\/strong><\/p><ul><li>Александр Будько — 3-е место\.<\/li>/);
  assert.match(article, /<ol start="3"><li><em>Место<\/em><\/li><li value="5">Участник<\/li>/);
  assert.doesNotMatch(article, /href="javascript:|<script>alert/);
  assert.match(article, /&lt;script&gt;alert/);
  assert.match(calendar, /<em>Местное время<\/em>/);
  assert.match(calendar, /<details class="event-program"[^>]*><summary>[^<]+<\/summary>(?:<dl class="event-times">[\s\S]*?<\/dl>)?<section class="competition-schedule">[\s\S]*<section><h2>О соревновании<\/h2>/);
  assert.match(calendar, /<a href="https:\/\/example\.org\/rules">Положение<\/a>/);
  assert.match(calendar, /2026-12-19[\s\S]*08:00[\s\S]*2026-12-20[\s\S]*Время начала уточняется/);
  assert.match(calendar, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(calendar, /<img src=x/);
  assert.doesNotMatch(await readFile(join(output, "calendar/event/10/index.html"), "utf8"), /class="competition-schedule"/);
});

test("static event phases and completed priority; only confirmed admission even in a static snapshot", async t => {
  const dir = await tempDirectory(t);
  const completed = event(11, {start_date:"2001-02-01",results:[{id:13,published:true,news_id:17}]});
  const base = fixture({eventRows:[completed,event(12,{start_date:"2099-12-01",eligibility_note:"Из положения <условия>"}),
      event(14,{start_date:"2099-12-02",status_override:"postponed"}),event(15,{start_date:"2099-12-03",status_override:"cancelled"}),
      event(16,{start_date:"2099-12-04",category_label:"Чемпионат",eligibility_note:"   "}),
      event(18,{start_date:null, date_precision:"exact"})],
    newsRows:[news(17)],albumRows:[{id:7,published:true,event_id:11,title:"Альбом"}]});
  await buildPublicPages(join(dir,"site"),base);
  const html = async (id,folder="site")=>readFile(join(dir,folder,"calendar/event",String(id),"index.html"),"utf8");
  const done=await html(11);
  assert.match(done,/Завершено[\s\S]*Результаты<\/a>[\s\S]*Новость ·[\s\S]*Фотоальбом ·[\s\S]*<details class="event-program"><summary>Архивная программа/);
  assert.doesNotMatch(done,/Добавить в календарь/);
  assert.match(await html(12),/Предстоит[\s\S]*Кто допускается<\/dt><dd>Из положения &lt;условия&gt;[\s\S]*Добавить в календарь/);
  const unconfirmed = await html(16);
  assert.match(unconfirmed,/Предстоит[\s\S]*Категория соревнования<\/dt><dd>Чемпионат[\s\S]*Группы участников/);
  assert.doesNotMatch(unconfirmed,/Кто допускается|Уточните допуск у организатора/);
  for (const [id,label] of [[14,"Перенесено"],[15,"Отменено"],[18,"Дата уточняется"]]) {
    const page=await html(id);assert(page.includes(label));assert(!page.includes("Добавить в календарь"));
  }
  await buildPublicPages(join(dir,"legacy"),async (u,r)=>{
    if (u.pathname.endsWith("/competition_events")) {
      const field=["status_override","eligibility_note"].find(f=>u.searchParams.get("select").includes(f));
      if(field) return Response.json({code:"42703",message:"column competition_events."+field+" does not exist"},{status:400});
    }
    const response = await base(u,r);
    if (!u.pathname.endsWith("/competition_events")) return response;
    return Response.json((await response.json()).map(({ status_override, eligibility_note, ...item }) => item));
  });
  assert.match(await html(11,"legacy"),/Архивная программа/);
  assert.match(await html(12,"legacy"),/Предстоит/);
  assert.doesNotMatch(await html(12,"legacy"),/Кто допускается|Уточните допуск у организатора/);
});
test("partner cards render for published archived events and the build tolerates an unapplied migration", async t => {
  const dir = await tempDirectory(t);
  const partner = (id, name, website_url) => ({ partner: {
    id, name, website_url, sort_order: id, logo_path: `test/logos/${id}.png`
  } });
  const archived = event(8, { start_date: "2025-11-28", partners: [
    partner(2, "Без ссылки", "javascript:alert(1)"), partner(1, "<Партнёр>", "https://example.org/")
  ] });
  const mock = fixture({ eventRows: [archived, event(10)] });
  const newSite = join(dir, "current");
  const updated = await buildPublicPages(newSite, mock);
  const page = await readFile(join(newSite, "calendar/event/8/index.html"), "utf8");
  assert.match(page, /Партнёры соревнований[\s\S]*https:\/\/example\.org\/[\s\S]*&lt;Партнёр&gt;[\s\S]*Без ссылки/);
  assert.match(page, /\/storage\/v1\/object\/public\/partner-logos\/test\/logos\/1\.png/);
  assert.doesNotMatch(page, /javascript:alert/);
  assert.doesNotMatch(await readFile(join(newSite, "calendar/event/10/index.html"), "utf8"), /class="event-partners"/);

  const before = join(dir, "before");
  const previous = fixture({ eventRows: [event(8), event(10)] });
  const old = await buildPublicPages(before, async (url, request) => {
    if (url.searchParams.get("select")?.includes("competition_event_partners")) {
      return Response.json({ code: "PGRST200", message: "No relationship found for competition_event_partners" }, { status: 400 });
    }
    return previous(url, request);
  });
  assert.notEqual(updated.hash, old.hash);
  assert.doesNotMatch(await readFile(join(before, "calendar/event/8/index.html"), "utf8"), /class="event-partners"/);
});

test("build keeps photo placement and semantic table in block articles, but preserves legacy galleries", async t => {
  const validPath = "fixture-user/additional/in-text.webp";
  const orphanPath = "fixture-user/additional/other.webp";
  const storage = "https://niyxpscxjqundylwzycv.supabase.co/storage/v1/object/public/news-images/";
  const photos = [
    { id: 21, image_path: validPath, image_url: storage + validPath, caption: "Подпись **жирным**", alt_text: "Описание кадра", sort_order: 0 },
    { id: 22, image_path: orphanPath, image_url: storage + orphanPath, caption: "ORPHAN_CAPTION", sort_order: 1 }
  ];
  const draft = news(2, { published: false, summary: "DRAFT_NOT_VISIBLE" });
  const doc = { version: 1, blocks: [
    { type: "text", text: "## Начало протокола" },
    { type: "photos", paths: [validPath] },
    { type: "table", caption: "Фактические места", headers: ["Ранг","ФИО"], rows: [["3","Один"],["3","Другой"]] },
    { type: "text", text: "Итоговый абзац" }
  ] };
  const dir = join(await tempDirectory(t), "site");
  await buildPublicPages(dir, fixture({ newsRows: [
    news(1, { image_url:photo, content_blocks:doc, photos, content:"Совместимый текст" }),
    news(3, { content_blocks:null, photos, content:"Обычная **новость**" }), draft
  ] }));
  const blockMarkup = await readFile(join(dir, "news/1/index.html"), "utf8");
  const legacyMarkup = await readFile(join(dir, "news/3/index.html"), "utf8");
  assert.match(blockMarkup, /Начало протокола[\s\S]*news-block-photos[\s\S]*Подпись <strong>жирным<\/strong>[\s\S]*<caption>Фактические места<\/caption>[\s\S]*Итоговый абзац/);
  assert.match(blockMarkup, /<th scope="col">Ранг<\/th>/);
  assert.equal((blockMarkup.match(/<td>3<\/td>/g)||[]).length,2);
  assert.equal((blockMarkup.match(/data-photo-view>/g)||[]).length,2);
  assert.doesNotMatch(blockMarkup, /news-detail-gallery|ORPHAN_CAPTION|Совместимый текст|DRAFT_NOT_VISIBLE/);
  assert.match(legacyMarkup, /Обычная <strong>новость<\/strong>/);
  assert.match(legacyMarkup, /news-detail-gallery[\s\S]*ORPHAN_CAPTION/);
});

test("build retries both optional news columns on older APIs", async t => {
  const base = fixture({ newsRows: [news(1)] });
  const warnings = [];
  const dir = join(await tempDirectory(t), "site");
  await buildPublicPages(dir, async (url, opts) => {
    if (url.pathname.endsWith("/news")) {
      for (const column of ["cover_position","content_blocks"]) {
        if (url.searchParams.get("select").split(",").includes(column)) {
          warnings.push(column);
          return Response.json({code:"42703",message:"column "+column+" not found"},{status:400});
        }
      }
    }
    return base(url, opts);
  });
  assert.deepEqual(warnings,["cover_position","content_blocks"]);
  const html = await readFile(join(dir,"news/1/index.html"),"utf8");
  assert.match(html,/Полный текст новости 1/);
});

test("Pages artifact excludes local demonstrations, fixture servers and developer data", async (t) => {
  const output = join(await tempDirectory(t), "site");
  // This build uses only the in-process empty public API fixture, never a live API.
  const result = await buildPublicPages(output, fixture());
  assert.equal(result.news, 0);
  assert.equal(result.events, 0);
  const files = await readdir(output, { recursive: true });
  for (const path of files) {
    assert.doesNotMatch(path, /^(?:tools|tests|docs|supabase|__local__|demo-api|demo-assets|\.github)(?:\/|$)/i);
    assert.doesNotMatch(path, /(?:^|\/)(?:Start-[^/]+\.command|admin\/requests|gallery\/comparison)(?:\/|$)/i);
    assert.doesNotMatch(path, /(?:^|\/)[^/]*(?:fixture|synthetic|mock|snapshot|demo|comparison-preview)[^/]*(?:\/|$)/i);
    if (/\.(?:html|css|m?js)$/.test(path)) {
      const text = await readFile(join(output, path), "utf8");
      assert.doesNotMatch(text, /ffto-preview\.invalid|local-preview-no-credentials-public|ffto_demo_admin|demo-authorised|\/demo-api\/|\/demo-assets\/|\/__local__\/|\/admin\/requests\/|(?:["'\x60])\/(?:tools|tests)\//i, path);
    }
  }
  for (const publicPath of ["index.html", "start/index.html", "gallery/index.html", "admin/index.html",
    "js/supabase-config.js", "publication-build.json", ".nojekyll"]) {
    assert.ok(files.includes(publicPath), publicPath);
  }
  assert.deepEqual(await readFile(join(output, "js/supabase-config.js")), await readFile(new URL("../js/supabase-config.js", import.meta.url)));
});

test("news partner cards use published explicit event/result links and are appended once after article content", async t => {
  const dir=join(await tempDirectory(t),"partner-links");
  const link=(id,name,url)=>({partner:{id,name,website_url:url,sort_order:id,logo_path:"test/logos/"+id+".png"}});
  const his=link(1,"HIS STORY","https://hisstorytomsk.ru/"), other=link(2,"Другой","https://example.org/"), secret=link(3,"HIDDEN PARTNER","https://example.net/");
  await buildPublicPages(dir,fixture({newsRows:[news(17,{content:"Конец материала"}),news(18),news(19)],eventRows:[
    event(11,{results:[{id:13,news_id:17,published:true},{id:14,news_id:17,published:true}],partners:[his]}),
    event(12,{results:[{id:15,news_id:17,published:true}],partners:[his,other]}),
    event(13,{results:[{id:16,news_id:18,published:false}],partners:[secret]}),
    event(14,{results:[{id:17,news_id:17,published:true}],partners:[secret],published:false}),
  ]}));
  const article=await readFile(join(dir,"news/17/index.html"),"utf8");
  assert.match(article,/Конец материала[\s\S]*class="event-partners"[\s\S]*hisstorytomsk\.ru[\s\S]*Другой[\s\S]*<\/section><\/article>/);
  assert.equal((article.match(/class="event-partners"/g)||[]).length,1);
  assert.equal((article.match(/href="https:\/\/hisstorytomsk\.ru\/"/g)||[]).length,1);
  assert.doesNotMatch(article,/HIDDEN PARTNER|<span>HIS STORY<\/span>/);
  for(const file of ["news/18/index.html","news/19/index.html","index.html","news/index.html","calendar/index.html"]) {
    assert.doesNotMatch(await readFile(join(dir,file),"utf8"),/class="event-partners"/);
  }
});

test("gallery canonical pages, ordered cover, published-only snapshots and updated rebuild", async t=>{
  const dir=await tempDirectory(t),path=join(dir,"album");
  const cover="https://niyxpscxjqundylwzycv.supabase.co/storage/v1/object/public/gallery-images/example.webp";
  const draft={id:10,title:"PRIVATE_ALBUM_SENTINEL",published:false,photos:[{id:4,image_url:cover}]};
  const item={id:9,title:"Праздник & друзья",published:true,event_id:null,description:"Новогодний праздник",event_date:"2026-12-27",photos:[
    {id:3,sort_order:2,image_url:"https://example.test/foreign.webp"},
    {id:2,sort_order:1,image_url:photo},
    {id:1,sort_order:0,image_url:cover,cover_position:[30,20]}
  ]};
  const r=await buildPublicPages(path,fixture({albumRows:[item,draft]}));
  assert.equal(r.albums,1);
  const html=await readFile(join(path,"gallery/9/index.html"),"utf8");
  checkMarkup(html,"/gallery/9/","Праздник &amp; друзья","Новогодний праздник");
  assert.match(html,/property="og:description" content="Новогодний праздник"/);
  assert.ok(html.includes('property="og:image" content="'+cover+'"'));
  assert.match(html,/property="og:image:type" content="image\/webp"/);
  assert.match(html,/href="\/gallery\/">← Все альбомы/);
  assert.doesNotMatch(html,/foreign\.webp|Ссылка для MAX|PRIVATE_ALBUM_SENTINEL/);
  assert.equal((html.match(/class="gallery-photo-frame" href=/g)||[]).length,2);
  assert.ok(html.indexOf('href="'+cover+'"')<html.indexOf('href="'+origin+photo+'"'));
  const list=await readFile(join(path,"gallery/index.html"),"utf8");
  assert.match(list,/class="gallery-album-card" href="\/gallery\/9\/"/);
  assert.match(list,/data-cover-position="30,20"/);
  assert.doesNotMatch(list,/PRIVATE_ALBUM_SENTINEL|shutova2026\/shutova2026\.webp/);
  await assert.rejects(readFile(join(path,"gallery/10/index.html")),{code:"ENOENT"});
  assert.match(await readFile(join(path,"sitemap.xml"),"utf8"),/gallery\/9\//);
  const next=join(dir,"next");
  const changed=await buildPublicPages(next,fixture({albumRows:[{...item,published:false},{...draft,published:true,title:"Новый альбом"}]}));
  assert.notEqual(changed.hash,r.hash);await assert.rejects(readFile(join(next,"gallery/9/index.html")),{code:"ENOENT"});
  assert.match(await readFile(join(next,"gallery/10/index.html"),"utf8"),/Новый альбом/);
});
