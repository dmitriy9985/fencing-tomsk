/* Run with Node and Playwright installed. All routes, including the public API, are local fixtures. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = new URL("../../", import.meta.url);
const origin = "https://results-fixture.invalid";
const entry = (place, participant_name, participant_city, extra = {}) => ({
  place, participant_name, participant_city, weapon: "Шпага", age_category: "До 15 лет",
  competition_format: "individual", team_members: [], ...extra
});
const result = (id, result_scope, entries, extra = {}) => ({
  id, result_scope, entries, competition_date: "2026-10-10", title: "Турнир " + id,
  city: "Город проведения", ...extra
});
const all = Array.from({ length: 300 }, (_, i) => entry(i + 1, "Спортсмен " + (i + 1), i % 2 ? "Омск" : "Томск"));
all[3].place = 3; // shared bronze; no place 4
all[289].participant_name = "Фёдоров";
all[35].participant_name = "Синицын Фёдор";
const currentEvent = {id: 1, title: "Кубок ФФТО", date_precision: "exact", start_date: "2026-10-10"};
const data = [
  result(11, "ffto", all, {event_id: 1, event: currentEvent}),
  result(12, "ffto", [entry(18, "Команда Сокол", "Омск", {
    weapon: "Сабля", age_category: "Юниоры", competition_format: "team", team_members: ["Тестов Д."]
  })], {event_id: 1, event: currentEvent}),
  result(20, "ffto", [entry(2, "Первый состав", "Томск", {
    weapon: "Сабля", age_category: "Юниоры", competition_format: "team", team_members: ["Фёдор Синицын", "Кирилл Чужаков"]
  }), entry(11, "Второй состав", "Томск", {
    weapon: "Сабля", age_category: "Юниоры", competition_format: "team", team_members: ["Фёдор Синицын"]
  })], {event_id: 1, event: currentEvent}),
  result(13, "away", [entry(21, "Выездной Томич", "  г.ТОМСК  "), entry(22, "Выездной тест", "г Томск"),
    entry(23, "Выездной пример", "город Томск"), entry(1, "Чужой победитель", "Уфа"),
    entry(2, "Без города", null), entry(3, "Не тот город", "Томск-7"),
    entry(4, "Выездной регион скрыт", "Томская область"), entry(5, "Выездная смешанная скрыта", "Томск / Омск")],
    {result_text: "Скрытый текст", other_participants: "Скрытое имя"}),
  result(14, null, [], {competition_date: "2016-10-10", result_text: "Архивный протокол", other_participants: "Архивов"}),
  result(15, "away", [entry(4, "Непубличный участник", "Самара")]),
  result(16, "ffto", [entry(34, "Граница июля", "Омск")], {competition_date: "2026-07-30"}),
  result(17, "ffto", [entry(35, "Межсезонье", "Томск")], {competition_date: "2026-07-31"}),
  result(18, "ffto", [entry(36, "По дате события", "Омск")], {
    event_id: 8, event: {id: 8, title: "Турнир из календаря", date_precision: "exact",
      start_date: "2026-07-29", end_date: "2026-07-30"}
  }),
  result(19, "ffto", [entry(37, "Старт сезона", "Томск"),
    entry(38, "Спортсмен из области", "ТОМСКАЯ   ОБЛАСТЬ"),
    entry(39, "Смешанная региональная", "Томская область / Иркутская область", {competition_format: "team"}),
    entry(40, "Смешанная городская", "Томск / Иркутск", {competition_format: "team"}),
    entry(41, "Не точная метка", "Томский район"), entry(42, "Другой регион", "Красноярский край")
  ], {competition_date: "2026-08-01"}),
];
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE});
try {
  for (const width of [1440,390,320]) {
    const page = await browser.newPage({viewport: {width, height: 900}, reducedMotion: "reduce", hasTouch: width < 500, isMobile: width < 500});
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date("2026-12-20T15:00:00Z"));
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(rows => {
      const stub = { eq() { return this; }, order() { return this; },
        select(q) { window.fixtureQuery = q; return this; }, data: rows };
      if (location.search === "?offline") { stub.data = null; stub.error = {message: "offline fixture"}; }
      window.supabase = {createClient: () => ({from: () => stub})};
    }, data);
    await page.route("**/*", async r => {
      const {pathname, origin: source} = new URL(r.request().url());
      if (source !== origin) return r.abort();
      if (pathname === "/js/supabase-config.js") return r.fulfill({ contentType:"application/javascript",
        body:"window.SUPABASE_CONFIG={url:location.origin,anonKey:'fixture'};"});
      const path = pathname.endsWith("/") ? pathname + "index.html" : pathname;
      if (!/\.(html|js|css)$/.test(path)) return r.abort();
      return r.fulfill({body:await readFile(new URL("." + path, root)), contentType: {
        html:"text/html",js:"application/javascript",css:"text/css"}[path.split(".").at(-1)]});
    });
    await page.goto(origin + "/results/");
    const list = page.locator("#results-list");
    const count = page.locator("#results-count");
    await page.waitForFunction(() => document.getElementById("results-count").textContent.includes("Найдено: 3"));
    const season = page.locator("#results-season");
    assert.equal(await season.inputValue(), "2026/2027");
    const chips = page.locator("#results-filter-chips");
    assert.equal(await chips.getByRole("button", {name:"Снять фильтр «Сезон: 2026/2027»"}).count(),1);

    assert.match(await page.evaluate(() => window.fixtureQuery), /date_year,date_month/);
    assert.deepEqual(await list.locator("article h3").allTextContents(), ["Кубок ФФТО", "Турнир 13", "Турнир 19"]);
    assert.equal(await list.locator(".result-highlights").count(), 0);
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    const grouped = list.locator("article").first();
    assert.deepEqual(await grouped.locator(".result-format-group h4").allTextContents(), ["Личные зачёты", "Командные зачёты"]);
    assert.equal(await grouped.getByRole("link", {name: "Карточка соревнований"}).getAttribute("href"), "/calendar/event/?id=1");
    assert.match(await page.evaluate(() => window.fixtureQuery), /participant_city/);
    assert.match(await page.evaluate(() => window.fixtureQuery), /result_scope/);
    assert(!/Чужой победитель|Без города|Скрытый текст|Скрытое имя|Не тот город|Непубличный участник|Выездной регион скрыт|Выездная смешанная скрыта/.test(await list.textContent()));
    assert.equal(await list.locator("#result-13 .result-section .result-city-tomsk").count(), 3);
    const originFilter = page.getByLabel("Город / регион участника");
    const more = page.locator("#results-extra-filters");
    assert.equal(await more.evaluate(el => el.open), width > 700);
    if (width <= 700) await more.locator("summary").click();
    assert.deepEqual(new Set(await originFilter.locator("option").allTextContents()), new Set([
      "Все города и регионы", "Томск и Томская область", "Иркутск", "Иркутская область", "Красноярский край", "Омск", "Томск", "Томская область", "Томский район"
    ]));
    const quickTomsk = page.getByRole("button", {name: "Томск и Томская область", exact: true});
    await quickTomsk.click();
    assert.equal(await quickTomsk.getAttribute("aria-pressed"), "true");
    assert.equal(await originFilter.locator("option:checked").innerText(), "Томск и Томская область");
    assert.deepEqual(await list.locator("#result-19 .result-section b").allTextContents(), [
      "Старт сезона", "Спортсмен из области", "Смешанная региональная", "Смешанная городская"
    ]);
    assert(!/Выездной регион скрыт|Выездная смешанная скрыта/.test(await list.textContent()));
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    await chips.getByRole("button", {name:"Снять фильтр «Город / регион: Томск и Томская область»"}).click();
    assert.equal(await quickTomsk.getAttribute("aria-pressed"), "false");
    assert.equal(await season.inputValue(), "2026/2027");
    await originFilter.selectOption("Томская область");
    assert.deepEqual(await list.locator("#result-19 .result-section b").allTextContents(), ["Спортсмен из области", "Смешанная региональная"]);
    assert.deepEqual(await list.locator("#result-19 .result-section .result-city-tomsk").allTextContents(), ["ТОМСКАЯ   ОБЛАСТЬ"]);
    await originFilter.selectOption("Иркутская область");
    assert.equal(await list.locator(".result-section .result-entry-city").textContent(), "Томская область / Иркутская область");
    assert.equal(await list.locator(".result-section .result-city-tomsk").count(), 0);
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    await list.locator(".result-section > summary").click();
    assert.equal(await list.locator(".result-section .result-place").innerText(), "39-е место");
    await originFilter.selectOption("Иркутск");
    assert.equal(await list.locator(".result-section .result-entry-city").textContent(), "Томск / Иркутск");
    await list.locator(".result-section > summary").click();
    assert.equal(await list.locator(".result-section .result-place").innerText(), "40-е место");
    await originFilter.selectOption("Томский район");
    assert.equal(await list.locator(".result-section .result-city-tomsk").count(), 0);
    await originFilter.selectOption("Красноярский край");
    assert.equal(await list.locator(".result-section .result-entry-city").textContent(), "Красноярский край");
    await page.locator("#results-reset").click();
    const section = page.locator('[data-result-section="result-11"]');
    assert.equal(await section.count(), 1);
    await page.locator('[data-result-section="result-11"] > summary').click();
    assert.equal(await section.locator(".result-places > li").count(), 25);
    assert.equal(await section.locator(".place-3").count(), 2);
    assert.equal(await section.locator(".result-city-tomsk").count(), 13);
    const next = section.getByRole("button", {name: "Далее"});
    for (let i=1;i<12;i++) await next.click();
    assert.match(await section.locator(".result-pagination").textContent(), /276–300 из 300/);
    assert.equal(await section.locator(".result-place").last().innerText(), "300-е место");
    assert.equal(await next.isDisabled(), true);
    await section.getByRole("button", {name: "Назад"}).click();
    assert.equal(await section.locator(".result-place").first().innerText(), "251-е место");
    const search = page.locator("#results-search");
    for (const fullName of ["Синицын", "Фёдор СИНИЦЫН", "Синицын   федор"]) {
      await search.fill(fullName);
      assert.match(await count.innerText(), /Личных записей: 1 · Командных записей: 2/);
      const positions = await list.locator(".result-section[open] .result-place").allTextContents();
      assert.deepEqual(new Set(positions), new Set(["36-е место", "2-е место", "11-е место"]));
      assert.equal(await list.locator("details.team-members[open]").count(), 2);
    }
    await search.fill("Фёдор Чужаков");
    assert.match(await count.innerText(), /Личных записей: 0 · Командных записей: 0/);
    assert.match(await list.innerText(), /фильтрам результатов нет/);
    await search.fill("Первый состав");
    assert.match(await count.innerText(), /Личных записей: 0 · Командных записей: 1/);
    assert.equal(await list.locator(".result-section[open] .result-place").innerText(), "2-е место");
    assert.equal(await list.locator("details.team-members[open]").count(), 0);
    await search.fill("федоров");
    assert.equal(await list.locator(".result-section .result-place").innerText(), "290-е место");
    await page.locator("#results-city").selectOption("Омск");
    await page.locator("#results-age").selectOption("До 15 лет");
    await page.locator("#results-format").selectOption("individual");
    await season.selectOption("2026/2027");
    await page.locator("#results-weapon").selectOption("Шпага");
    assert.equal(await list.locator(".result-section b").innerText(), "Фёдоров");
    await page.locator("#results-city").selectOption("Томск");
    await more.locator("summary").click();
    assert.match(await list.innerText(), /фильтрам результатов нет/);
    assert.match(await chips.innerText(), /Город \/ регион: Томск/);
    await chips.getByRole("button", {name:"Снять фильтр «Город / регион: Томск»"}).click();
    assert.equal(await list.locator(".result-section .result-place").innerText(), "290-е место");
    assert.equal(await search.inputValue(), "федоров");
    assert.equal(await page.locator("#results-format").inputValue(), "individual");
    await page.locator("#results-reset").click();
    await more.locator("summary").click();
    await search.fill("команда сок");
    assert.equal(await list.locator(".result-section .result-place").innerText(), "18-е место");
    assert.equal(await list.getByText("Состав команды").isVisible(), true);
    assert.equal(await list.locator("details.team-members[open]").count(), 0);
    await search.fill("тестов");
    assert.equal(await list.locator("details.team-members[open] li").innerText(), "Тестов Д.");
    assert.equal(await list.locator(".result-section .result-place").innerText(), "18-е место");
    await search.fill("");
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    await season.selectOption("2016/2017");
    assert.match(page.url(), /season=2016%2F2017/);
    await search.fill("Архивов");
    assert.match(await list.innerText(), /Архивов/);
    assert.doesNotMatch(await list.innerText(), /-е место/);
    await page.evaluate(() => { location.hash = "result-12"; });
    await page.waitForFunction(() => document.querySelector('#result-12')?.open);
    assert.equal(await search.inputValue(), "");
    assert.equal(await season.inputValue(), "2026/2027");
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    assert.deepEqual(errors, []);
    assert.match(await count.innerText(), /Найдено: 3/);
    await season.selectOption("2025/2026");
    assert.deepEqual(await list.locator("article h3").allTextContents(), ["Турнир 16", "Турнир 18"]);
    await page.reload();
    await page.waitForFunction(() => document.getElementById("results-season").value === "2025/2026");
    assert.equal(await list.locator("article").count(), 2);
    await season.selectOption("unknown");
    assert.deepEqual(await list.locator("article h3").allTextContents(), ["Турнир 17"]);
    await season.selectOption("all");
    assert.equal(await list.locator("article").count(), 7);
    await page.goto(origin + "/results/?year=2016");
    await page.waitForFunction(() => document.getElementById("results-season").value === "year:2016");
    assert.deepEqual(await list.locator("article h3").allTextContents(), ["Турнир 14"]);
    await page.goto(origin + "/results/#result-18");
    await page.waitForFunction(() => document.getElementById("results-season").value === "2025/2026");
    assert.equal(await list.locator("#result-18 .result-place").innerText(), "36-е место");
    if (width <= 700) await more.locator("summary").click();
    await page.locator("#results-city").selectOption("Омск");
    await page.evaluate(() => { location.hash = "result-11"; });
    await page.waitForFunction(() => document.querySelector('#result-11')?.open);
    assert.equal(await season.inputValue(), "2026/2027");
    assert.equal(await page.locator("#results-city").inputValue(), "Омск");
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    assert.deepEqual(errors, []);
    await page.goto(origin + "/results/?season=2026%2F2027#result-19");
    await page.waitForFunction(() => document.querySelectorAll('#result-19 .result-section[open]').length === 1);
    assert.equal(await list.locator("#result-19 .result-section").count(), 2);
    assert.equal(await list.locator('#result-19 .result-section[open] .result-place').first().innerText(), "37-е место");
    assert.equal(await list.locator(".result-section[open]").count(), 1);
    await chips.getByRole("button", {name:"Снять фильтр «Сезон: 2026/2027»"}).click();
    assert.equal(await season.inputValue(), "all");
    assert.match(page.url(), /season=all/);
    assert.equal(await chips.getByRole("button", {name:/Снять фильтр «Сезон:/}).count(), 0);
    await page.goto(origin + "/results/?offline");
    await page.waitForFunction(()=>document.querySelector("#results-count").textContent.includes("Не удалось загрузить"));
    assert.equal(await page.locator("#results-list article, #results-list li").count(),0);
    assert.equal(await page.locator("#results-filters").isVisible(),false);
    assert(!/result-tournament-grouped|class="result-places"/.test(await readFile(new URL("results/index.html",root),"utf8")));
    await page.close();
    console.log("OK: public results, " + width + "px, 300 participants, compact groups, sports seasons, cities/regions and legacy links");
  }
} finally { await browser.close(); }
