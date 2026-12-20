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
const data = [
  result(11, "ffto", all, {event_id: 1, event: {id: 1, title: "Кубок ФФТО"}}),
  result(12, "ffto", [entry(18, "Команда Сокол", "Омск", {
    weapon: "Сабля", age_category: "Юниоры", competition_format: "team", team_members: ["Тестов Д."]
  })], {event_id: 1}),
  result(13, "away", [entry(21, "Выездной Томич", "  г.ТОМСК  "), entry(22, "Выездной тест", "г Томск"),
    entry(23, "Выездной пример", "город Томск"), entry(1, "Чужой победитель", "Уфа"),
    entry(2, "Без города", null), entry(3, "Не тот город", "Томск-7")],
    {result_text: "Скрытый текст", other_participants: "Скрытое имя"}),
  result(14, null, [], {competition_date: "2016-10-10", result_text: "Архивный протокол", other_participants: "Архивов"}),
  result(15, "away", [entry(4, "Непубличный участник", "Самара")]),
];
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE});
try {
  for (const width of [1440,390,320]) {
    const page = await browser.newPage({viewport: {width, height: 900}, reducedMotion: "reduce", hasTouch: width < 500, isMobile: width < 500});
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
    assert.match(await page.evaluate(() => window.fixtureQuery), /participant_city/);
    assert.match(await page.evaluate(() => window.fixtureQuery), /result_scope/);
    assert(!/Чужой победитель|Без города|Скрытый текст|Скрытое имя|Не тот город|Непубличный участник/.test(await list.textContent()));
    assert.equal(await list.locator("#result-13 .result-section .result-city-tomsk").count(), 3);
    assert.deepEqual(await page.locator("#results-city option").allTextContents(), ["Все города", "Омск", "Томск"]);
    const section = page.locator('[data-result-section="result-11"]');
    await section.locator(":scope > summary").click();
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
    await search.fill("федор");
    assert.equal(await list.locator(".result-section .result-place").innerText(), "290-е место");
    await page.locator("#results-city").selectOption("Омск");
    await page.locator("#results-age").selectOption("До 15 лет");
    await page.locator("#results-format").selectOption("individual");
    await page.locator("#results-year").selectOption("2026");
    await page.locator("#results-weapon").selectOption("Шпага");
    assert.equal(await list.locator(".result-section b").innerText(), "Фёдоров");
    await page.locator("#results-city").selectOption("Томск");
    assert.match(await list.innerText(), /фильтрам результатов нет/);
    await page.locator("#results-reset").click();
    await search.fill("команда сок");
    assert.equal(await list.locator(".result-section .result-place").innerText(), "18-е место");
    assert.equal(await list.getByText("Состав команды").isVisible(), true);
    await search.fill("Архивов");
    assert.match(await list.innerText(), /Архивов/);
    assert.doesNotMatch(await list.innerText(), /-е место/);
    await page.evaluate(() => { location.hash = "result-12"; });
    await page.waitForFunction(() => document.querySelector('#result-12')?.open);
    assert.equal(await search.inputValue(), "");
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    assert.deepEqual(errors, []);
    assert.match(await count.innerText(), /Найдено: 3/);
    await page.goto(origin + "/results/?offline");
    await page.waitForFunction(()=>document.querySelector("#results-count").textContent.includes("Не удалось загрузить"));
    assert.equal(await page.locator("#results-list article, #results-list li").count(),0);
    assert.equal(await page.locator("#results-filters").isVisible(),false);
    assert(!/result-tournament-grouped|class="result-places"/.test(await readFile(new URL("results/index.html",root),"utf8")));
    await page.close();
    console.log("OK: public results, " + width + "px, 300 participants");
  }
} finally { await browser.close(); }
