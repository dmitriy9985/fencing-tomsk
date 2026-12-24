import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "http://127.0.0.1:41732";
const views = [1440, 1100, 1081, 1080, 920, 390, 320];
const expected = new Map([
  ["Расписание", "/training/"],
  ["Календарь", "/calendar/"],
  ["Где заниматься", "/organizations/"]
]);
const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg" };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE,
  args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"] });
try {
  for (const width of views) {
    const mobile = width <= 1080;
    const context = await browser.newContext({ viewport: { width, height: width <= 390 ? (width === 390 ? 844 : 568) : 900 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce", serviceWorkers: "block" });
    await context.route("**/*", async r => {
      const url = new URL(r.request().url());
      if (url.origin !== origin || r.request().method() !== "GET") return r.abort();
      const p = resolve(root, "." + decodeURIComponent(url.pathname) + (url.pathname.endsWith("/") ? "index.html" : ""));
      if (!p.startsWith(root + sep)) return r.abort();
      try {
        await r.fulfill({ contentType: mime[extname(p)] || "application/octet-stream", body: await readFile(p) });
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
        await r.fulfill({ status:404 });
      }
    });
    const page = await context.newPage();
    await page.goto(origin+"/");
    const nav = page.locator("#site-nav");
    const menu = page.locator("#mobile-menu");

    if (mobile) {
      assert(await menu.isVisible());
      await menu.tap();
      assert.equal(await menu.getAttribute("aria-expanded"), "true");
    } else {
      assert(!(await menu.isVisible()));
      const geometry=await nav.evaluate(el=>Array.from(el.children).map(n=>n.getBoundingClientRect()).map(r=>[r.top+r.height/2,r.left,r.right]));
      assert(geometry.every(g=>Math.abs(g[0]-geometry[0][0])<2&&g[1]>=0&&g[2]<=width+1),"approved desktop navigation alignment");
      const bounds = await nav.boundingBox();
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, JSON.stringify({ width, bounds }));
    }
    const group = nav.getByText("Другие разделы", { exact:true });
    await group.click();
    for (const [label,link] of expected) {
      const candidate = nav.getByRole("link", { name:label, exact:true });
      await candidate.waitFor({ state:"visible" });
      assert.equal(await candidate.getAttribute("href"),link);
      const rect = await candidate.boundingBox();
      assert(rect.height >= 44 && rect.x >= 0 && rect.x + rect.width <= width + 1, JSON.stringify({width,label,rect}));
    }
    await page.keyboard.press("Escape");
    assert.equal(await nav.locator("details.nav-more").getAttribute("open"),null);
    if (mobile) {
      await page.keyboard.press("Escape");
      assert.equal(await menu.getAttribute("aria-expanded"),"false");
    }
    for (const [label, target] of [
      ["Расписание", "/training/"],
      ["Календарь", "/calendar/"],
    ]) {
      if (mobile) await menu.tap();
      const link = nav.getByRole("link", { name: label, exact: true });
      await Promise.all([page.waitForURL(origin + target), mobile ? link.tap() : link.click()]);
      const active = nav.locator('a[aria-current="page"]');
      await active.waitFor({state: "attached"});
      assert.equal(await active.getAttribute("href"), target);
      assert.equal(await active.textContent(), label);
      await page.goto(origin + "/");
    }
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(()=>document.activeElement?.className),"skip-link");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(()=>document.activeElement?.id),"main-content");
    if (width <= 390) {
      await page.evaluate(()=>scrollTo(0,0));
      const hero = await page.locator("#hero-image").evaluate(img => ({
        frameHeight: img.parentElement.getBoundingClientRect().height,
        imageHeight: img.getBoundingClientRect().height,
        imageWidth: img.getBoundingClientRect().width,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        fit: getComputedStyle(img).objectFit,
        position: getComputedStyle(img).objectPosition,
      }));
      assert(hero.frameHeight >= hero.imageHeight - 1);
      assert(hero.naturalWidth > 0 && hero.naturalHeight > 0);
      assert(Math.abs(hero.imageHeight / hero.imageWidth - hero.naturalHeight / hero.naturalWidth) < .02);
      assert.equal(hero.fit, "contain");
      const cta = await page.locator(".hero-start").boundingBox();
      const height = await page.evaluate(()=>innerHeight);
      assert(cta && cta.y >= 0 && cta.y + cta.height <= height, JSON.stringify({width,cta,height}));
      const dest = await page.locator(".hero-start").getAttribute("href");
      assert.equal(dest,"/start/");
    }
    await page.goto(origin+"/organizations/");
    const title = await page.getByRole("heading",{level:1}).textContent();
    assert.equal(title,"Где заниматься");
    for (const control of await page.locator("#aquatika .venue-links a").all()) assert((await control.boundingBox()).height >= 44);
    if (width <= 390) {
      await page.goto(origin+"/equipment/");
      for (const control of await page.locator(".resource-faq summary, .equipment-credits summary").all())
        assert((await control.boundingBox()).height >= 44);
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));

    if (process.env.FFTO_NAV_SHOTS && [1440,390].includes(width)) {
      await mkdir(process.env.FFTO_NAV_SHOTS,{recursive:true,mode:0o700});
      await page.goto(origin+"/");
      if (width===1440) await page.locator("#site-nav summary").click();
      await page.screenshot({path:resolve(process.env.FFTO_NAV_SHOTS,"navigation-"+width+".png"),animations:"disabled"});
      if (width===390) {
        await menu.tap();
        await page.locator("#site-nav summary").tap();
        await page.screenshot({path:resolve(process.env.FFTO_NAV_SHOTS,"menu-390.png"),animations:"disabled"});
      }
    }
    await context.close();
    console.log("Public navigation, keyboard, click areas and original routes:",width,"px");
  }
} finally { await browser.close(); }
