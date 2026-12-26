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
    entry(9, "Выездной регион", "Томская область"), entry(5, "Выездная смешанная скрыта", "Томск / Омск")],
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
  for (const width of [1440,768,390,320]) {
    const page = await browser.newPage({viewport: {width, height: 900}, reducedMotion: "reduce", hasTouch: width < 500, isMobile: width < 500});
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date("2026-12-20T15:00:00Z"));
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(rows => {
      const stub = { eq() { return this; }, order() { return this; },
        select(q) { window.fixtureQuery = q; return this; }, data: rows };
      if (location.search === "?offline") { stub.data = null; stub.error = {message: "offline fixture"}; }
      if (location.search === "?medals") {
        stub.data = rows.filter(row => row.id === 11 || row.id === 13);
        stub.data[1] = {...stub.data[1], entries:[...stub.data[1].entries,
          {...stub.data[1].entries[0], place:3, participant_name:"Призовой пример", age_category:"Юниоры"},
          {...stub.data[1].entries[0], place:2, participant_name:"Призовая команда", competition_format:"team", age_category:"Юниоры"},
          {...stub.data[1].entries[0], place:1, participant_city:"Томск / Омск", participant_name:"Смешанная призовая", age_category:"Взрослые", competition_format:"team"},
          {...stub.data[1].entries[0], place:8, participant_name:"Восьмое место", age_category:"Взрослые", competition_format:"team"},
          {...stub.data[1].entries[0], place:2, participant_city:null, participant_name:"Неизвестный призёр"},
          {...stub.data[1].entries[0], place:1, participant_city:"Томская область", participant_name:"Региональный призёр"}]};
      }
      if (location.search === "?legacy") {
        const item = (id, scope, city, origin, place, extra={}) => ({
          ...rows[1],id,title:"Архив "+id,event_id:null,event:null,result_scope:scope,city,
          entries:[{...rows[1].entries[0],place,participant_city:origin,participant_name:"Архивная запись "+id}],
          ...extra
        });
        stub.data = [
          item(101,null,"Уфа","Томская область",1),
          item(102,null,"","Томск",2,{event_id:102,event:{id:102,location:"г. Новосибирск, ул. Гаранина, 2",start_date:"2026-10-10",date_precision:"exact"}}),
          item(103,"ffto","Уфа","Томская область",1),
          item(104,null,"","Томск",1,{title:"Уфа — только название"}),
          item(105,null,"Новосибирск","Томск / Омск",1),
          item(106,null,"Новосибирск",null,1),
          item(107,null,"Новосибирск","Омск",1),
          item(108,null,"Новосибирск","Томская область",8),
          item(109,null,"", "Томск",1,{event_id:109,event:{id:109,location:"площадка Новосибирск",start_date:"2026-10-10",date_precision:"exact"}}),
          item(110,null,"Омск","Томск",1,{event_id:110,event:{id:110,location:"Новосибирск",start_date:"2026-10-10",date_precision:"exact"}}),
          item(111,null,"Новосибирск","Томская область",9)
        ];
      }
      if (location.search === "?preview") {
        const row = (place, participant_name, participant_city, extra={}) => ({...rows[0].entries[0],place,participant_name,participant_city,...extra});
        const item = (id, result_scope, entries, extra={}) => ({...rows[0],id,title:"Превью "+id,event_id:null,event:null,result_scope,entries,...extra});
        stub.data = [
          // Actual shape: three eligible city/region entries, only 3rd is top eight.
          item(201,"away", [row(3,"Пример мастер","Томск"),row(15,"Пятнадцатый","Томская область"),row(50,"Пятидесятый","Томск")]),
          item(202,"away", [row(1,"Первый","Томск"),row(8,"Восьмой","Томская область"),...Array.from({length:32},(_,i)=>row(i+9,"Нижний "+(i+9),"Томск")),
            row(1,"Чужой","Омск"),row(2,"Неизвестный",null),row(3,"Смешанный","Томск / Омск")]),
          item(203,"away", [row(1,"Команда первая","Томск",{competition_format:"team",team_members:["Первый состав"]}),row(9,"Команда девятая","Томская область",{competition_format:"team",team_members:["Нижний командный участник"]})]),
          item(204,"away", [row(1,"Только лучший","Томск"),row(8,"Только восьмой","Томская область")]),
          item(205,"away", [row(9,"Девятый","Томск"),row(10,"Десятый","Томская область")]),
          item(206,"ffto", [row(1,"Домашний победитель","Томск"),row(9,"Домашний девятый","Омск")]),
          item(207,null, [row(8,"Архивный восьмой","Томская область"),row(9,"Архивный девятый","Томск"),row(1,"Архивный смешанный","Томск / Омск"),row(2,"Архивный неизвестный",null)],{city:"Уфа"})
        ];
      }
      if (location.search === "?home-preview") {
        const row = (place, name, category, origin = "Томская область") => ({...rows[0].entries[0],place,participant_name:name,participant_city:origin,age_category:category});
        const group = (count, label) => Array.from({length:count}, (_,i)=>row(i===3?3:i+1, `${label} ${i+1}`,label,i===1?"Омск":"Томская область"));
        const item = (id, entries, city="Томск") => ({...rows[0],id,title:"Домашний "+id,event_id:null,event:null,result_scope:"ffto",city,entries});
        stub.data = [item(301,[...group(21,"Мужчины"),...group(9,"Женщины")]), item(302,group(41,"Крупный")),item(303,group(40,"Граница")),item(304,group(9,"Не дома"),"Омск")];
      }
      if (location.search === "?regions-preview") {
        const row = (place, name, category, origin) => ({...rows[0].entries[0],place,participant_name:name,participant_city:origin,age_category:category});
        const item = (id, scope, entries, city) => ({...rows[0],id,title:"Регион "+id,event_id:null,event:null,result_scope:scope,city,entries});
        stub.data = [
          item(401,"ffto",[row(1,"Единый первый","Мужчины","Томск"),row(9,"Единый девятый","Мужчины","Томская область"),row(1,"Женский первый","Женщины","Томская область"),row(9,"Женский девятый","Женщины","г. Томск")],"Томск"),
          item(402,"away",[row(1,"Выездной первый","Мужчины","г. Томск"),row(9,"Выездной девятый","Мужчины","Томская область"),row(2,"Чужой не публикуется","Мужчины","Омск")],"Новосибирск"),
          item(403,"ffto",[row(1,"Смешанный первый","Мужчины","Томск"),row(9,"Смешанный девятый","Мужчины","Омск")],"Томск"),
          item(404,"ffto",[row(1,"Неизвестный первый","Мужчины","Томск"),row(9,"Неизвестный девятый","Мужчины",null)],"Томск")
        ];
      }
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
    // The agreed design does not duplicate the default season as a removable chip.
    assert.equal(await chips.getByRole("button", {name:"Снять фильтр «Сезон: 2026/2027»"}).count(),0);

    assert.match(await page.evaluate(() => window.fixtureQuery), /date_year,date_month/);
    assert.deepEqual(await list.locator("article h3").allTextContents(), ["Кубок ФФТО", "Турнир 13", "Турнир 19"]);
    assert.equal(await list.locator(".result-highlights").count(), 0);
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    const grouped = list.locator("article").first();
    assert.deepEqual(await grouped.locator(".result-format-group h4").allTextContents(), ["Личные зачёты", "Командные зачёты"]);
    assert.equal(await grouped.getByRole("link", {name: "Карточка соревнований"}).getAttribute("href"), "/calendar/event/?id=1");
    assert.match(await page.evaluate(() => window.fixtureQuery), /participant_city/);
    assert.match(await page.evaluate(() => window.fixtureQuery), /result_scope/);
    assert(!/Чужой победитель|Без города|Скрытый текст|Скрытое имя|Не тот город|Непубличный участник|Выездная смешанная скрыта/.test(await list.textContent()));
    assert.equal(await list.locator("#result-13 .result-section .result-entry-city").count(), 0);
    assert.match(await list.locator("#result-13 .result-section-region").textContent(), /Томская область/);
    assert.match(await list.textContent(), /Выездной регион/);
    const originFilter = page.getByLabel("Регион участника");
    const more = page.locator("#results-extra-filters");
    assert.equal(await more.evaluate(el => el.open), false);
    await more.locator("summary").click();
    assert.deepEqual(await originFilter.locator("option").allTextContents(), [
      "Все регионы", "Иркутская область", "Красноярский край", "Омская область", "Томская область", "Томский район"
    ]);
    const quickTomsk = page.getByRole("button", {name: "Томск и Томская область", exact: true});
    await quickTomsk.click();
    assert.equal(await quickTomsk.getAttribute("aria-pressed"), "true");
    assert.equal(await originFilter.inputValue(), "Томская область");
    assert.deepEqual(await list.locator("#result-19 .result-section b").allTextContents(), [
      "Старт сезона", "Спортсмен из области", "Смешанная региональная", "Смешанная городская"
    ]);
    assert(!/Выездная смешанная скрыта/.test(await list.textContent()));
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    await chips.getByRole("button", {name:"Снять фильтр «Регион: Томская область»"}).click();
    assert.equal(await quickTomsk.getAttribute("aria-pressed"), "false");
    assert.equal(await season.inputValue(), "2026/2027");
    await originFilter.selectOption("Томская область");
    assert.equal(await quickTomsk.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await list.locator("#result-19 .result-section .result-city-tomsk").allTextContents(), ["Томск", "ТОМСКАЯ   ОБЛАСТЬ"]);
    await originFilter.selectOption("Иркутская область");
    assert.deepEqual(await list.locator(".result-section .result-entry-city").allTextContents(), ["Томская область / Иркутская область", "Томск / Иркутск"]);
    assert.equal(await list.locator(".result-section[open]").count(), 0);
    await list.locator(".result-section > summary").click();
    assert.deepEqual(await list.locator(".result-section .result-place").allTextContents(), ["39-е место", "40-е место"]);
    await originFilter.selectOption({label:"Томский район"});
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
    await page.locator("#results-city").selectOption("Омская область");
    await page.locator("#results-age").selectOption("До 15 лет");
    await page.locator("#results-format").selectOption("individual");
    await season.selectOption("2026/2027");
    await page.locator("#results-weapon").selectOption("Шпага");
    assert.equal(await list.locator(".result-section b").innerText(), "Фёдоров");
    await page.locator("#results-city").selectOption("Томская область");
    await more.locator("summary").click();
    assert.match(await list.innerText(), /фильтрам результатов нет/);
    assert.match(await chips.innerText(), /Регион: Томская область/);
    await chips.getByRole("button", {name:"Снять фильтр «Регион: Томская область»"}).click();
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
    assert.equal(await chips.getByRole("button", {name:"Снять фильтр «Сезон: 2025/2026»"}).count(),1);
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
    await more.locator("summary").click();
    await page.locator("#results-city").selectOption("Омская область");
    await page.evaluate(() => { location.hash = "result-11"; });
    await page.waitForFunction(() => document.querySelector('#result-11')?.open);
    assert.equal(await season.inputValue(), "2026/2027");
    assert.equal(await page.locator("#results-city").inputValue(), "Омская область");
    assert(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    assert.deepEqual(errors, []);
    await page.goto(origin + "/results/?season=2026%2F2027#result-19");
    await page.waitForFunction(() => document.querySelectorAll('#result-19 .result-section[open]').length === 1);
    assert.equal(await list.locator("#result-19 .result-section").count(), 2);
    assert.equal(await list.locator('#result-19 .result-section[open] .result-place').first().innerText(), "37-е место");
    assert.equal(await list.locator(".result-section[open]").count(), 1);
    assert.equal(await chips.getByRole("button", {name:"Снять фильтр «Сезон: 2026/2027»"}).count(),0);
    await season.selectOption("all");
    assert.equal(await season.inputValue(), "all");
    assert.match(page.url(), /season=all/);
    assert.equal(await chips.getByRole("button", {name:/Снять фильтр «Сезон:/}).count(), 0);
    await page.goto(origin + "/results/?medals");
    await page.waitForFunction(() => document.querySelectorAll("#result-13 .result-section").length === 4);
    const medalGroups=list.locator("#result-13 .result-section[open]");
    assert.equal(await medalGroups.count(),4);
    assert.match(await medalGroups.allTextContents().then(x=>x.join(" ")),/Региональный призёр/);
    assert.match(await medalGroups.allTextContents().then(x=>x.join(" ")),/Восьмое место/);
    assert.equal(await list.locator('[data-result-section="result-11"][open]').count(),0);
    assert.doesNotMatch(await list.textContent(), /Смешанная призовая|Неизвестный призёр/);
    const juniorPersonal=list.locator("#result-13 .result-format-group").filter({has:page.getByRole("heading",{name:"Личные зачёты",exact:true})}).locator(".result-section").filter({has:page.locator("summary").filter({hasText:"Юниоры"})});
    assert.equal(await juniorPersonal.evaluate(el=>el.open),true);
    // Check synchronously in the same task as native click (before any timer).
    const recordedClose = await juniorPersonal.locator("summary").evaluate(summary => {
      summary.click();
      return history.state?.fftoResultsView?.closedSections?.some(s=>s.endsWith("Личные зачёты") && s.includes("Юниоры"));
    });
    assert.equal(recordedClose,true);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#result-13 .result-section").length === 4);
    assert.equal(await medalGroups.count(),3);
    assert.equal(await juniorPersonal.evaluate(el=>el.open),false);
    await juniorPersonal.locator("summary").press("Space");
    assert.equal(await juniorPersonal.evaluate(el=>el.open),true);
    await juniorPersonal.locator("summary").click();
    await page.reload(); // immediate pointer activation: no wait or sleep
    await page.waitForFunction(() => document.querySelectorAll("#result-13 .result-section").length === 4);
    assert.equal(await juniorPersonal.evaluate(el=>el.open),false);
    await search.fill("Восьмое место");
    assert.equal(await medalGroups.locator(".result-place").innerText(),"8-е место");
    await search.fill("");
    assert.equal(await medalGroups.count(),4);
    await page.goto(origin + "/results/?legacy");
    await page.waitForFunction(() => document.querySelectorAll(".result-tournament").length === 11);
    assert.deepEqual(await list.locator(".result-section[open]").evaluateAll(nodes=>nodes.map(el=>el.dataset.resultSection)),["result-101","result-102","result-108"]);
    assert.match(await list.textContent(),/Томск \/ Омск/);
    assert.match(await list.textContent(),/Архивная запись 106/);
    assert.match(await list.textContent(),/Архивная запись 107/);
    assert.equal(await list.locator("#result-101 .result-scope-note").count(),0);
    await list.locator('[data-result-section="result-101"] > summary').press("Enter");
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll(".result-tournament").length === 11);
    assert.deepEqual(await list.locator(".result-section[open]").evaluateAll(nodes=>nodes.map(el=>el.dataset.resultSection)),["result-102","result-108"]);
    await search.fill("Архивная запись 105");
    assert.equal(await list.locator('.result-section[open]').count(),1);
    await search.fill("");
    assert.equal(await list.locator('.result-section[open]').count(),3);
    await page.goto(origin + "/results/?preview");
    await page.waitForFunction(() => document.querySelectorAll(".result-tournament").length === 7);
    const master=list.locator("#result-201 .result-section");
    const large=list.locator("#result-202 .result-section");
    const team=list.locator("#result-203 .result-section");
    const best=list.locator("#result-204 .result-section");
    const noTop=list.locator("#result-205 .result-section");
    const home=list.locator("#result-206 .result-section");
    const legacy=list.locator("#result-207 .result-section");
    const places=section=>section.locator(".result-place").allTextContents();
    assert.deepEqual(await places(master),["3-е место"]);
    assert.equal(await master.locator(".result-section-count").textContent(),"3");
    assert.deepEqual(await places(large),["1-е место","8-е место"]);
    assert.deepEqual(await places(team),["1-е место"]);
    assert.deepEqual(await places(best),["1-е место","8-е место"]);
    assert.equal(await best.locator(".result-preview-toggle").count(),0);
    assert.equal(await noTop.evaluate(el=>el.open),false);
    assert.equal(await home.evaluate(el=>el.open),false);
    await noTop.locator(":scope > summary").click();
    assert.deepEqual(await places(noTop),["9-е место","10-е место"]);
    assert.equal(await noTop.locator(".result-preview-toggle").count(),0);
    await home.locator(":scope > summary").click();
    assert.deepEqual(await places(home),["1-е место","9-е место"]);
    assert.equal(await home.locator(".result-preview-toggle").count(),0);
    assert.deepEqual(await places(legacy),["8-е место"]);
    assert.doesNotMatch(await large.textContent(), /Чужой|Неизвестный|Смешанный/);
    await legacy.getByRole("button",{name:"Показать все результаты",exact:true}).click();
    assert.deepEqual(await places(legacy),["1-е место","2-е место","8-е место","9-е место"]);
    await legacy.getByRole("button",{name:"Свернуть до первых 8 мест",exact:true}).click();
    assert.deepEqual(await places(legacy),["8-е место"]);
    await master.getByRole("button",{name:"Показать все результаты",exact:true}).click();
    assert.deepEqual(await places(master),["3-е место","15-е место","50-е место"]);
    assert.equal(await master.locator(".result-preview-toggle").getAttribute("aria-expanded"),"true");
    await page.reload(); // show-all selection saved synchronously
    await page.waitForFunction(() => document.querySelectorAll(".result-tournament").length === 7);
    assert.deepEqual(await places(master),["3-е место","15-е место","50-е место"]);
    await search.fill("Пятидесятый");
    assert.deepEqual(await places(master),["50-е место"]);
    assert.equal(await master.locator(".result-preview-toggle").count(),0);
    await search.fill("");
    assert.deepEqual(await places(master),["3-е место","15-е место","50-е место"]);
    await master.getByRole("button",{name:"Свернуть до первых 8 мест",exact:true}).click();
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll(".result-tournament").length === 7);
    assert.deepEqual(await places(master),["3-е место"]);
    await search.fill("Пятнадцатый");
    assert.deepEqual(await places(master),["15-е место"]);
    await search.fill("");
    assert.deepEqual(await places(master),["3-е место"]);
    await team.locator(".result-preview-toggle").click();
    assert.deepEqual(await places(team),["1-е место","9-е место"]);
    await search.fill("Нижний командный участник");
    assert.deepEqual(await places(team),["9-е место"]);
    assert.equal(await team.locator("details.team-members[open]").count(),1);
    await search.fill("");
    assert.deepEqual(await places(team),["1-е место","9-е место"]);
    await team.locator(".result-preview-toggle").click();
    assert.deepEqual(await places(team),["1-е место"]);
    await large.locator(".result-preview-toggle").click();
    assert.equal(await large.locator(".result-places > li").count(),25);
    await large.getByRole("button",{name:"Далее",exact:true}).click();
    assert.equal(await large.locator(".result-places > li").count(),9);
    assert.equal((await places(large)).at(-1),"40-е место");
    await large.locator(".result-preview-toggle").click();
    assert.deepEqual(await places(large),["1-е место","8-е место"]);
    assert.equal(await large.locator(".result-pagination").count(),0);
    assert.ok(await master.locator(".result-preview-toggle").evaluate(el=>el.getBoundingClientRect().height>=44));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.goto(origin + "/results/?home-preview");
    await page.waitForFunction(()=>document.querySelectorAll(".result-tournament").length===4);
    const compact=list.locator("#result-301");
    const men=compact.locator(".result-section").filter({hasText:"Мужчины"});
    const women=compact.locator(".result-section").filter({hasText:"Женщины"});
    assert.equal(await men.evaluate(el=>el.open),true);
    assert.equal(await women.evaluate(el=>el.open),true);
    assert.deepEqual(await places(men),["1-е место","2-е место","3-е место","3-е место","5-е место","6-е место","7-е место","8-е место"]);
    assert.deepEqual(await places(women),await places(men));
    const geometry=await compact.evaluate(el=>{
      const sections=[...el.querySelectorAll('.result-section')],r=sections.map(x=>x.getBoundingClientRect());
      return {columns: Math.abs(r[0].y-r[1].y)<3?2:1, font:[...el.querySelectorAll('.result-places b')].map(e=>parseFloat(getComputedStyle(e).fontSize)), overflow:document.documentElement.scrollWidth>innerWidth+1};
    });
    assert.equal(geometry.columns,width>=1000?2:1);
    assert.ok(geometry.font.every(size=>size>=15));
    assert.equal(geometry.overflow,false);
    assert.match(await men.textContent(),/Омск/); // no origin restriction for home
    assert.equal(await list.locator("#result-302 .result-section").evaluate(el=>el.open),false);
    assert.equal(await list.locator("#result-303 .result-section").evaluate(el=>el.open),true);
    assert.equal(await list.locator("#result-304 .result-section").evaluate(el=>el.open),false);
    await men.getByRole("button",{name:"Показать все результаты"}).click();
    assert.equal((await places(men)).length,21);
    await women.getByRole("button",{name:"Показать все результаты"}).click();
    assert.equal((await places(women)).length,9);
    await men.getByRole("button",{name:"Свернуть до первых 8 мест"}).click();
    assert.equal((await places(men)).length,8);
    await search.fill("Мужчины 21");
    assert.deepEqual(await places(men),["21-е место"]);
    await search.fill("");
    assert.equal((await places(men)).length,8);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.goto(origin + "/results/?regions-preview");
    await page.waitForFunction(()=>document.querySelectorAll(".result-tournament").length===4);
    const same=list.locator("#result-401"),awaySame=list.locator("#result-402"),mixed=list.locator("#result-403"),unknown=list.locator("#result-404");
    assert.equal(await same.locator(".result-section-region").count(),2);
    assert.equal(await same.locator(".result-entry-city").count(),0);
    assert.ok(await same.locator(".result-section-count").evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).whiteSpace==="nowrap")));
    assert.equal(await awaySame.locator(".result-section-region").count(),1);
    assert.equal(await awaySame.locator(".result-entry-city").count(),0);
    assert.equal(await mixed.locator(".result-section-region").count(),0);
    assert.equal(await unknown.locator(".result-section-region").count(),0);
    assert.equal(await mixed.locator(".result-entry-city").textContent(),"Томск");
    await mixed.getByRole("button",{name:"Показать все результаты"}).click();
    assert.deepEqual(await mixed.locator(".result-entry-city").allTextContents(),["Томск","Омск"]);
    await search.fill("Смешанный первый");
    assert.equal(await mixed.locator(".result-section-region").count(),0);
    assert.equal(await mixed.locator(".result-entry-city").textContent(),"Томск");
    await search.fill("Единый девятый");
    assert.deepEqual(await same.locator(".result-place").allTextContents(),["9-е место"]);
    assert.equal(await same.locator(".result-section-region").count(),1);
    assert.equal(await same.locator(".result-entry-city").count(),0);
    await search.fill("");
    await awaySame.getByRole("button",{name:"Показать все результаты"}).click();
    assert.deepEqual(await awaySame.locator(".result-place").allTextContents(),["1-е место","9-е место"]);
    assert.equal(await awaySame.locator(".result-entry-city").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.goto(origin + "/results/?offline");
    await page.waitForFunction(()=>document.querySelector("#results-count").textContent.includes("Не удалось загрузить"));
    assert.equal(await page.locator("#results-list article, #results-list li").count(),0);
    assert.equal(await page.locator("#results-filters").isVisible(),false);
    assert(!/result-tournament-grouped|class="result-places"/.test(await readFile(new URL("results/index.html",root),"utf8")));
    await page.close();
    console.log("OK: public results, " + width + "px, 300 participants, compact groups, sports seasons, cities/regions and legacy links");
  }
} finally { await browser.close(); }
