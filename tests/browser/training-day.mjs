import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { chromium, expect } = await import(process.env.PLAYWRIGHT_TEST_MODULE || "playwright/test");

const origin = "https://training-fixture.invalid";
const root = new URL("../../", import.meta.url);
const preview = "Тренировки отменены\n\nПонедельник, 7 декабря.\n• 08:00–09:15";
const publicSlots = [
  { id: "morning-1", weekdays: [1, 2, 3, 4, 5], starts_at: "08:00", ends_at: "09:15" },
  { id: "morning-2", weekdays: [1, 2, 3, 4, 5], starts_at: "09:00", ends_at: "10:30" },
];
const publicChanges = [
  ...publicSlots.map(({id}) => ({ slot_id: id, original_date: "2026-12-07", status: "cancelled",
    reason: "Выходной после соревнований" })),
  { slot_id: "morning-1", original_date: "2026-12-08", status: "cancelled", reason: "Зал занят" },
  { slot_id: "morning-2", original_date: "2026-12-09", status: "moved", moved_date: "2026-12-10", moved_time: "15:00" },
  { slot_id: "morning-1", original_date: "2026-12-09", status: "cancelled", reason: "Зал занят" },
  { slot_id: "morning-1", original_date: "2026-12-10", status: "cancelled", reason: "Зал занят" },
  { slot_id: "morning-2", original_date: "2026-12-10", status: "cancelled", reason: "Зал занят" },
  { slot_id: "morning-1", original_date: "2026-12-15", status: "cancelled", reason: "Зал занят" },
];
const types = { css: "text/css", js: "text/javascript", html: "text/html" };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });

try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width === 390,
      hasTouch: width === 390, timezoneId: "America/Los_Angeles" });
    await page.clock.setFixedTime(new Date("2026-12-06T16:59:00Z"));
    const publicReads = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(previewText => {
      window.trainingCalls = [];
      const day = "2026-12-07";
      const lesson = { slot_id: "morning-1", original_date: day };
      const individual = { slot_id: "morning-2", original_date: day, status: "cancelled", revision: 1 };
      let cancelled = false;
      window.SiteAdmin = {
        readLocal:key=>JSON.parse(sessionStorage.getItem(key)),writeLocal:(key,value)=>{value===null?sessionStorage.removeItem(key):sessionStorage.setItem(key,JSON.stringify(value));return true;},
        registerSection(_, section) { window.trainingSection = section; },
        getUser: () => ({ id: "fictional-admin" }),
        setSectionBusy() {},
        showMessage() {},
        getClient: () => ({
          from: table => ({ select() {
            return table === "training_slots" ? { data: window.FFTOTraining.regularSlots }
              : { or: () => ({ data: [individual, ...(cancelled ? [{ ...lesson, status: "cancelled", revision: 1 }] : [])] }) };
          } }),
          rpc(name, args) {
            window.trainingCalls.push({ name, args });
            if (name === "training_day_batches") {
              return { data: cancelled ? [{ day, restorable: true, members: [lesson] }] : [] };
            }
            if (!args.p_request) {
              const message = args.p_action === "restore" ? "Тренировки восстановлены" : previewText;
              return { data: { expected: { day, action: args.p_action }, message } };
            }
            cancelled = args.p_action === "cancel";
            return { data: { saved: true, queued: cancelled } };
          }
        })
      };
    }, preview);
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      if (path === "/js/supabase-config.js") {
        return route.fulfill({ contentType: types.js,
          body: "window.SUPABASE_CONFIG={url:location.origin,anonKey:'fixture'};" });
      }
      if (path.startsWith("/rest/v1/")) {
        publicReads.push({ path, range: url.searchParams.get("or") });
        return route.fulfill({ json: path.endsWith("training_slots") ? publicSlots : publicChanges });
      }
      const file = path.endsWith("/") ? path + "index.html" : path;
      const type = types[file.split(".").at(-1)];
      if (!type) return route.fulfill({ status: 404, body: "" });
      let body = await readFile(new URL("." + file, root), "utf8");
      if (path === "/admin/") {
        // Keep the actual form, styles and training scripts. Replace authentication and network.
        body = body.replace(/<script[^>]+src="([^"]+)"[^>]*><\/script>/g,
          (tag, src) => /training.*\.js/.test(src) ? tag : "");
      }
      return route.fulfill({ body, contentType: type });
    });
    const date = page.locator("[data-training-date]");
    const dayCards = page.locator(".training-day");
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    const activate = () => page.evaluate(() => {
      document.querySelector("#dashboard").hidden = false;
      document.querySelector('[data-admin-section="news"]').hidden = true;
      document.querySelector('[data-admin-section="training"]').hidden = false;
      return window.trainingSection.activate();
    });
    await page.goto(origin + "/admin/?date=2026-11-24#training");
    await activate();
    await expect(date).toHaveValue("2026-12-06");
    assert.equal(new URL(page.url()).searchParams.has("date"), false);
    await page.getByRole("button", { name: "Предыдущая неделя" }).click();
    await expect(date).toHaveValue("2026-11-29");
    await page.getByRole("button", { name: "Обновить", exact: true }).click();
    assert.equal(await page.evaluate(() => window.trainingCalls.at(-1).args.p_from), "2026-11-23");
    await page.getByRole("button", { name: "Сегодня" }).click();
    await expect(date).toHaveValue("2026-12-06");
    await page.clock.setFixedTime(new Date("2026-12-06T17:01:00Z"));
    await activate();
    // T3 preserves the chosen week on re-entry; only the explicit Today action moves it.
    await expect(date).toHaveValue("2026-12-06");
    await page.getByRole("button", { name: "Сегодня" }).click();
    await expect(date).toHaveValue("2026-12-07");
    assert.equal(await page.evaluate(() => window.trainingCalls.at(-1).args.p_from), "2026-12-07");
    const monday = dayCards.first();
    await expect(monday).toContainText("7 декабря");
    assert(await noOverflow());

    await monday.getByRole("button", { name: "Отменить", exact: true }).first().click();
    const single = page.locator("#training-dialog");
    await single.locator("textarea").fill("Выходной после соревнований");
    await expect(single.locator(".training-message")).toHaveText(
      "❌ Тренировка отменена\nЗанятие: Понедельник, 7 декабря, 08:00–09:15\n"
      + "Причина: Выходной после соревнований\nРасписание: https://fencing-tomsk.ru/training/");
    await single.getByRole("button", { name: "Назад" }).click();

    await monday.getByRole("button", { name: "Отменить все тренировки" }).click();
    const dialog = page.locator("#training-day-dialog");
    const reason = dialog.getByRole("textbox", { name: "Общая причина отмены" });
    const confirm = dialog.getByRole("button", { name: "Подтвердить отмену" });
    await expect(confirm).toBeDisabled();
    await reason.fill("Турнир");
    await dialog.getByRole("button", { name: "Предпросмотр" }).click();
    await expect(dialog.locator(".training-message")).toHaveText(preview);
    await expect(confirm).toBeEnabled();
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await reason.fill("Зал занят");
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("button", { name: "Предпросмотр" }).click();
    await confirm.click();
    await expect(dialog).toBeHidden();
    assert.equal(await page.evaluate(() => window.trainingCalls.filter(c => c.args.p_request).length), 1);
    await expect(monday.getByRole("button", { name: "Вернуть по расписанию" })).toHaveCount(1);
    await monday.getByRole("button", { name: "Восстановить все тренировки" }).click();
    await expect(dialog.locator(".training-message")).toHaveText("Тренировки восстановлены");
    await dialog.getByRole("button", { name: "Подтвердить восстановление" }).click();
    await expect(monday.getByRole("button", { name: "Отменить все тренировки" })).toBeVisible();

    await page.clock.setFixedTime(new Date("2026-12-06T16:59:00Z"));
    await page.goto(origin + "/training/");
    await expect(date).toHaveValue("2026-12-06");
    await expect(page.locator("[data-training-range]")).toContainText("Воскресенье, 6 декабря");
    await expect(page.locator("[data-training-summary]")).toContainText("время уточните");
    await expect(page.locator("[data-training-status]")).toHaveText("На сегодня изменений не опубликовано.");
    assert.match(publicReads.filter(row => row.range).at(-1).range, /original_date.gte.2026-12-06,original_date.lte.2026-12-06/);
    await page.getByRole("button", { name: "Ближайшие" }).click();
    await expect(page.locator("[data-training-range]")).toContainText("Ближайшие 14 дней");
    await expect(page.locator(".training-change-all")).toHaveCount(1);
    await expect(page.locator(".training-change-all")).toContainText("Выходной после соревнований");
    await expect(page.locator(".training-change-group").filter({ hasText: "7 декабря" }).locator(".training-change")).toHaveCount(1);
    await expect(page.locator(".training-change-group").filter({ hasText: "8 декабря" }).locator(".training-change-hours")).toHaveText("08:00–09:15");
    await expect(page.locator(".training-change-group").filter({ hasText: "9 декабря" }).locator(".training-change")).toHaveCount(2);
    await expect(page.locator(".training-change-group").filter({ hasText: "10 декабря" }).locator(".training-change")).toHaveCount(2);
    await expect(page.locator(".training-change-group").filter({ hasText: "15 декабря" })).toHaveCount(1);
    assert.match(publicReads.filter(row => row.range).at(-1).range, /2026-12-06.*2026-12-19/);
    await date.fill("2026-12-15");
    await expect(page.locator("[data-training-range]")).toContainText("Неделя");
    await page.getByRole("button", { name: "Обновить", exact: true }).click();
    await expect(page.locator(".training-change-group")).toHaveCount(1);
    assert.match(publicReads.filter(row => row.range).at(-1).range, /2026-12-14.*2026-12-20/);
    await page.getByRole("button", { name: "Ближайшие" }).click();
    await expect(page.locator("[data-training-range]")).toContainText("Ближайшие 14 дней");
    await page.getByRole("button", { name: "Сегодня" }).click();
    await expect(date).toHaveValue("2026-12-06");
    assert(await noOverflow());
    await page.goto(origin + "/training/?date=2026-11-24");
    await expect(date).toHaveValue("2026-11-24");
    assert.deepEqual(errors, []);
    console.log(width + " px: Tomsk date, week reload, direct links, day preview, undo and layout");
    await page.close();
  }
} finally {
  await browser.close();
}
