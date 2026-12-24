// Only GET/HEAD to the local preview and public read-only data. No production writes.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join, resolve, extname, sep } from "node:path";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const base = new URL(process.env.SITE_URL ?? "http://127.0.0.1:8882/");
assert.equal(base.hostname, "127.0.0.1", "Tests must use the local preview");
const previewDir=process.env.PREVIEW_DIR ? resolve(process.env.PREVIEW_DIR) : null;
function localAsset(route,url) {
  const local=resolve(previewDir,"."+decodeURIComponent(url.pathname)+(url.pathname.endsWith("/")?"index.html":""));
  assert(local.startsWith(previewDir+sep),"Local asset must stay inside preview");
  const contentType=({".html":"text/html; charset=utf-8",".js":"application/javascript",".mjs":"application/javascript",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".webp":"image/webp",".jpg":"image/jpeg",".jpeg":"image/jpeg"})[extname(local)];
  return route.fulfill({path:local,...(contentType?{contentType}:{})});
}
const output = process.env.PARTNER_SCREENSHOTS;
if (output) await mkdir(output,{recursive:true});
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const partner = ".event-partners";
const pages = [
  ["event", "/calendar/event/11/", "#event-detail", "/rest/v1/competition_events"],
  ["news", "/news/17/", ".news-detail-article", "/rest/v1/competition_results"],
  ["results", "/results/#result-13", ".result-tournament:is(#result-13,:has(#result-13))", "/rest/v1/competition_results"],
  ["album", "/gallery/#album-7", "#album-7", "/rest/v1/gallery_albums"],
];
try {
  for (const width of (process.env.WIDTHS??"1440,768,390,320").split(",").map(Number)) {
    const context=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,reducedMotion:"reduce"});
    const page=await context.newPage();
    await page.route("**/*",route=>{
      const req=route.request(),u=new URL(req.url());
      if (!["GET","HEAD","OPTIONS"].includes(req.method())) throw Error("Unexpected write: "+req.method());
      if(previewDir&&u.origin===base.origin)return localAsset(route,u);
      if(u.origin===base.origin||u.hostname==="niyxpscxjqundylwzycv.supabase.co"||u.hostname==="cdn.jsdelivr.net"||(u.hostname==="fencing-tomsk.ru"&&u.pathname.startsWith("/images/"))) return route.continue();
      if(u.origin==="https://hisstorytomsk.ru") return route.fulfill({contentType:"text/html",body:"<title>Confirmed target</title>"});
      return route.abort();
    });
    let errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    if(process.env.DEBUG_PARTNERS) {
      page.on("response",r=>{if(r.url().includes("/rest/v1/"))console.log("response",new URL(r.url()).pathname,r.status(),r.url().includes("competition_event_partners"));});
      page.on("console",m=>{if(m.type()==="warning"||m.type()==="error") console.log("console",m.text().slice(0,200));});
      page.on("requestfailed",r=>console.log("failed",new URL(r.url()).hostname,r.failure()?.errorText));
    }
    for (const [label, path, selector, api] of pages) {
      let loaded=page.waitForResponse(r=>r.url().includes(api)&&r.url().includes("competition_event_partners")&&r.ok(),{timeout:20000});
      await page.goto(new URL(path,base).href,{waitUntil:"domcontentloaded"});
      await loaded;
      const scope=page.locator(selector);
      const card=scope.locator(partner);
      await card.waitFor({state:"visible",timeout:20000});
      assert.equal(await card.count(),1,label+" block");
      assert.equal(await card.locator("li").count(),1,label+" one partner");
      const a=card.locator("a");
      const img=a.locator("img");
      assert.equal(await a.getAttribute("href"),"https://hisstorytomsk.ru/");
      assert.equal(await a.getAttribute("aria-label"),"HIS STORY");
      assert.equal(await img.getAttribute("alt"),"HIS STORY");
      assert.equal(await a.textContent(),"");
      await card.scrollIntoViewIfNeeded();
      await img.evaluate(el=>el.decode());
      assert.equal(await img.evaluate(el=>el.naturalWidth),1663);
      assert.equal(await img.evaluate(el=>el.naturalHeight),308);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+" overflow");
      if (label!=="event") assert(await card.evaluate(node=>node===node.parentElement.lastElementChild),label+" at end of related content");
      assert.equal(await a.evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(255, 255, 255)",label+" logo readable on any background");
      const box = await a.boundingBox();
      assert(box.width<=180.5 && box.width>=130 && box.height>=69 && box.height<=72,label+" compact card");
      const list=await card.locator("ul").boundingBox();
      assert(Math.abs(box.x-list.x)<1,label+" left aligned");
      assert.equal(await img.evaluate(el=>getComputedStyle(el).objectFit),"contain");

      if(label==="news"||label==="album") assert.equal(await card.locator("h2").evaluate(el=>getComputedStyle(el).color),"rgb(255, 255, 255)");
      if (output && (width===1440||width===390)) {
        // The article and album contain lazy photos; centre the block once their
        // layout has settled to obtain useful contextual screenshots.
        for(let i=0;i<4;i++){
          await card.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
          await page.waitForTimeout(400);
          const rect=await card.boundingBox();
          if(rect&&rect.y>=80&&rect.y+rect.height<=880)break;
        }
        const rect=await card.boundingBox();
        if(rect&&rect.y>=70&&rect.y+rect.height<=900) await page.screenshot({path:join(output,label+"-"+width+".png"),animations:"disabled"});
        else await card.screenshot({path:join(output,label+"-"+width+".png"),animations:"disabled"});
      }
      if(width===1440||width===390){
        await a.click();
        await page.waitForURL("https://hisstorytomsk.ru/");
      }
      console.log("PASS",label,width,"one accessible logo, exact link, no overflow");
    }
    await page.goto(new URL("/calendar/event/10/",base).href,{waitUntil:"domcontentloaded"});
    await page.locator("#event-detail h1").waitFor();
    assert.equal(await page.locator(partner).count(),0);
    for(const path of ["/","/calendar/","/news/"]){
      await page.goto(new URL(path,base).href,{waitUntil:"domcontentloaded"});
      assert.equal(await page.locator(partner).count(),0,path+" has no partner blocks");
    }
    await page.goto(new URL("/gallery/",base).href,{waitUntil:"domcontentloaded"});
    await page.locator(".gallery-album-list").waitFor();
    assert.equal(await page.locator(partner).filter({visible:true}).count(),0);
    assert.deepEqual(errors,[]);
    await context.close();
  }
  for(const path of ["/calendar/event/11/","/news/17/"]){
    const context = await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:900}});
    const page=await context.newPage();await page.goto(new URL(path,base).href);
    assert.equal(await page.locator(partner).count(),1);
    assert.equal(await page.locator(partner+" a").getAttribute("href"),"https://hisstorytomsk.ru/");
    await context.close();
  }
  console.log("PASS news/event static markup with JavaScript disabled");
} finally { await browser.close(); }
