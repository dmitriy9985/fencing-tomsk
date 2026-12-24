import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
const { chromium, expect } = await import(process.env.PLAYWRIGHT_TEST_MODULE || "playwright/test");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const base = new URL("../../", import.meta.url);
const origin = "https://ffto-training.invalid";
const types = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml",
  webp: "image/webp", png: "image/png", woff2: "font/woff2", jpg: "image/jpeg" };
const shots = process.env.FFTO_TRAINING_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const monday = "2026-12-21", tuesday = "2026-12-22", sunday = "2026-12-20";
const slots = [
  { id: "morning-1", weekdays: [1,2,3,4,5], starts_at: "08:00", ends_at: "09:15" },
  { id: "morning-2", weekdays: [1,2,3,4,5], starts_at: "09:00", ends_at: "10:30" },
  { id: "afternoon", weekdays: [1,2,3,4,5], starts_at: "15:00", ends_at: "16:30" },
  { id: "monday-evening", weekdays: [1], starts_at: "16:30", ends_at: "18:30" },
  { id: "evening", weekdays: [2,3,4,5], starts_at: "17:00", ends_at: "19:00" }
];
try {
  for (const width of [1440,390,320]) {
    const page = await browser.newPage({ viewport: { width, height: width < 400 ? 844 : 960 },
      isMobile: width < 400, hasTouch: width < 400, timezoneId: "America/Los_Angeles" });
    await page.clock.setFixedTime(new Date("2026-12-20T19:38:00Z")); // 02:38 Monday in Tomsk
    let scenario = "full", requests = [];
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async r => {
      const url = new URL(r.request().url()), path = url.pathname;
      if (url.origin !== origin || r.request().method() !== "GET") return r.abort();
      if (path === "/js/supabase-config.js") return r.fulfill({ contentType: types.js,
        body: "window.SUPABASE_CONFIG={url:location.origin,anonKey:'fixture'};" });
      if (path.startsWith("/rest/v1/")) {
        requests.push({ path, range: url.searchParams.get("or") });
        if (path.endsWith("training_slots")) return r.fulfill({ json: scenario === "empty-slots" ? [] : slots });
        if (scenario === "offline") return r.fulfill({ status: 503, body: "" });
        let rows = [];
        if (scenario === "full") rows = slots.filter(s => s.weekdays.includes(1)).map(s => ({
          slot_id: s.id, original_date: monday, status: "cancelled", reason: "Проверка отмены" }));
        if (scenario === "partial") rows = [
          { slot_id: "morning-1", original_date: monday, status: "cancelled" },
          { slot_id: "morning-2", original_date: monday, status: "moved", moved_date: tuesday, moved_time: "15:00" },
          { slot_id: "evening", original_date: tuesday, status: "moved", moved_date: monday, moved_time: "11:30" },
          { slot_id: "afternoon", original_date: monday, status: "regular" }
        ];
        if (scenario === "unknown") rows = [{ slot_id: "absent", original_date: monday, status: "cancelled" }];
        return r.fulfill({ json: rows });
      }
      const file = path.endsWith("/") ? path + "index.html" : path;
      try { return await r.fulfill({ contentType: types[file.split(".").at(-1)], body: await readFile(new URL("." + file, base)) }); }
      catch { return r.fulfill({ status: 404, body: "" }); }
    });
    const main = page.getByRole("main"), summary = page.locator("[data-training-summary]");
    const status = page.locator("[data-training-status]");
    const changesLabel = page.locator("[data-training-changes-label]");
    const refresh = () => main.getByRole("button", { name: "Обновить" }).click();
    const fit = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const capture = async name => {
      if (shots && width !== 320) await page.screenshot({path: resolve(shots, name + "-" + width + ".png"), fullPage: true});
    };
    await page.goto(origin + "/training/");
    await expect(main.getByText("Все тренировки отменены")).toBeVisible();
    await expect(summary).toBeHidden();
    await expect(status).toHaveText("Отменены все занятия на сегодня.");
    await expect(changesLabel).toBeVisible();
    assert(requests.at(-1).range.includes("original_date.gte." + monday + ",original_date.lte." + monday));
    scenario = "partial"; await refresh();
    const hours = summary.locator(".training-today-hours");
    await expect(hours).toHaveText("11:30–13:3015:00–16:3016:30–18:30");
    await expect(main.getByText("Перенос", {exact:true})).toHaveCount(2);
    await expect(status).toHaveText("На сегодня опубликованы изменения.");
    await expect(changesLabel).toBeVisible();
    assert((await status.boundingBox()).y < (await summary.boundingBox()).y);
    scenario = "offline"; await refresh();
    await expect(status).toContainText("Расписание не подтверждено");
    await expect(changesLabel).toBeHidden();
    await expect(summary).toBeHidden();
    await expect(main.getByText("На сегодня изменений не опубликовано.")).toHaveCount(0);
    for (const kind of ["empty-slots","unknown"]) {
      scenario = kind; await refresh();
      await expect(status).toContainText("Расписание не подтверждено");
      await expect(changesLabel).toBeHidden();
      await expect(summary).toBeHidden();
    }
    scenario = "normal"; await refresh();
    await expect(status).toHaveText("На сегодня изменений не опубликовано.");
    await expect(changesLabel).toBeHidden();
    await expect(hours).toContainText("08:00–09:15");
    assert((await status.boundingBox()).y < (await summary.boundingBox()).y);
    if(width===390) assert((await summary.boundingBox()).y < 844);
    await fit(); await capture("training");
    await main.getByRole("button", { name: "Ближайшие 14 дней" }).click();
    await expect(status).toHaveText("На ближайшие 14 дней изменений нет.");
    await expect(changesLabel).toBeHidden();
    await main.getByRole("button", { name: "Сегодня" }).click();
    await expect(status).toContainText("На сегодня");
    await page.clock.setFixedTime(new Date("2026-12-20T16:59:00Z"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator("[data-training-date]")).toHaveValue(sunday);
    await expect(summary).toContainText("Боевая практика: время уточните");
    await page.clock.setFixedTime(new Date("2026-12-20T17:01:00Z"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator("[data-training-date]")).toHaveValue(monday);
    await page.goto(origin + "/start/#enrollment");
    await expect(main.locator("#enrollment")).toBeVisible();
    await page.goto(origin + "/start/");
    await expect(main.getByRole("link", { name: "Позвонить: 8 (983) 341-03-27" })).toHaveAttribute("href","tel:+79833410327");
    await expect(main.getByRole("link", { name: "Найти зал на карте" })).toHaveAttribute("href","https://yandex.ru/maps/org/akvatika/1042771631/");
    await expect(main.locator("#first-visit")).toContainText("Чистую сменную обувь");
    await expect(main.getByText("Перед первым визитом позвоните в федерацию: вам помогут подобрать подходящую группу и время тренировки.",{exact:false})).toBeVisible();
    await expect(main.getByText("есть ли место",{exact:false})).toHaveCount(0);
    await fit(); await capture("first-visit");
    await main.getByRole("link", { name: "Обычное расписание и изменения на сегодня" }).click();
    await expect(main.getByRole("heading", { name: "Сегодня в зале" })).toBeVisible();
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(width + " px: day range, cancellations, moves in/out, reinstatement, offline/empty/unknown, weekday/weekend, date rollover, first visit, links and overflow");
  }
} finally { await browser.close(); }
