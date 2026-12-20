/* Standalone local browser test. No production services; route every resource to fixtures. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = new URL("../../", import.meta.url);
const origin = "https://calendar-fixture.invalid";
const event = (id, day, extra = {}) => ({
  id, title: "Турнир " + id, start_date: day, date_precision: "exact", published: true, ...extra
});
const rows = [
  ...Array.from({ length: 247 }, (_, i) => event(1000+i, "2024-12-01")),
  event(1, "2026-03-10"), event(2, "2026-07-31"), event(3, "2026-10-10"),
  event(4, "2026-12-19", {end_date:"2026-12-21"}), event(5, null, {date_precision:"month",date_year:2027,date_month:1}),
  event(6, null), event(7, "2027-01-03", {published:false})
];
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE});
try {
  for (const width of [1440,390,320]) {
    const page = await browser.newPage({viewport:{width,height:800},reducedMotion:"reduce",isMobile:width<500});
    const errors = [], offsets = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-20T05:00:00Z"));
    await page.route("**/*", async r => {
      const url = new URL(r.request().url()), {pathname} = url;
      if (url.origin !== origin) return r.abort();
      if (pathname === "/js/supabase-config.js") return r.fulfill({contentType:"application/javascript",
        body:"window.SUPABASE_CONFIG={url:location.origin,anonKey:'fixture-public-anonymous-key'};"});
      if (pathname === "/rest/v1/competition_events") {
        assert.equal(url.searchParams.get("published"), "eq.true");
        const id = url.searchParams.get("id");
        if (id) return r.fulfill({json:rows.filter(row=>"eq."+row.id===id)});
        const n = Number(url.searchParams.get("offset")), size=Number(url.searchParams.get("limit"));
        assert(size > 0);
        offsets.push(n);
        return r.fulfill({json:rows.slice(n,n+size)});
      }
      const path = pathname.endsWith("/") ? pathname + "index.html" : pathname;
      const type = {html:"text/html",js:"application/javascript",mjs:"application/javascript",css:"text/css"}[path.split(".").at(-1)];
      if (!type) return r.abort();
      return r.fulfill({body:await readFile(new URL("."+path,root)), contentType:type});
    });
    const select=page.locator("#calendar-season"), past=page.locator("#calendar-past");
    const ids = section => page.locator(section + " a[data-event-id]").evaluateAll(els=>els.map(e=>Number(e.dataset.eventId)));
    await page.goto(origin+"/calendar/?from=test#main-content");
    await select.waitFor();
    assert.equal(await select.inputValue(),"2026/2027");
    assert.deepEqual(offsets,[0,250]);
    assert.deepEqual(await ids("#calendar-list"),[4,5]);
    assert.deepEqual(await ids("#calendar-past"),[3]);
    assert.equal(await page.locator("#calendar-undated").isVisible(),false);
    assert.deepEqual(await page.locator("#calendar-season option").evaluateAll(els=>els.map(e=>e.value)),
      ["2026/2027","2025/2026","2024/2025","unknown","all"]);
    const link=page.locator('#calendar-list a[data-event-id="4"]');
    assert.match(await link.getAttribute("href"),/\/calendar\/event\/\?id=4$/);
    await link.click();
    assert.equal(await page.locator("#calendar-dialog").isVisible(),true);
    await page.locator("#calendar-dialog button[aria-label]").click();
    await page.locator("#calendar-dialog").waitFor({state:"hidden"});
    await select.selectOption("2025/2026");
    assert.deepEqual(await ids("#calendar-past"),[1]);
    assert.equal(await past.evaluate(el=>el.open),true);
    assert.match(page.url(), /from=test.*season=2025%2F2026#main-content$/);
    await select.selectOption("unknown");
    assert.deepEqual(await ids("#calendar-undated"),[6]);
    assert.deepEqual(await ids("#calendar-past"),[2]);
    assert.equal(await page.locator("#calendar-undated").isVisible(),true);
    await page.goBack();
    assert.equal(await select.inputValue(),"2025/2026");
    await page.goto(origin + "/calendar/?year=2026");
    await select.waitFor();
    assert.equal(await select.inputValue(),"year:2026");
    assert.deepEqual(await ids("#calendar-past"),[3,2,1]);
    await select.selectOption("all");
    assert.deepEqual(await ids("#calendar-list"),[4,5]);
    assert.equal((await ids("#calendar-past")).length,250);
    assert.equal(await page.locator('a[data-event-id="7"]').count(),0);
    assert(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth));
    assert.deepEqual(errors,[]);
    await page.close();
    console.log("OK: public calendar seasons, archive, undated, year link, pagination and dialog (" + width + "px)");
  }
} finally { await browser.close(); }
