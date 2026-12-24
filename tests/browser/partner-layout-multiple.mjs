// Synthetic partner fixtures are injected only into browser responses of the local preview.
// The database is never modified. The real HIS STORY association is retained.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join, resolve, extname, sep } from "node:path";
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE??"playwright");
const base=new URL(process.env.SITE_URL??"http://127.0.0.1:8882/");
assert.equal(base.hostname,"127.0.0.1");
const previewDir=process.env.PREVIEW_DIR ? resolve(process.env.PREVIEW_DIR) : null;
function localAsset(route,url) {
  const local=resolve(previewDir,"."+decodeURIComponent(url.pathname)+(url.pathname.endsWith("/")?"index.html":""));
  assert(local.startsWith(previewDir+sep),"Local asset must stay inside preview");
  const contentType=({".html":"text/html; charset=utf-8",".js":"application/javascript",".mjs":"application/javascript",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".webp":"image/webp",".jpg":"image/jpeg",".jpeg":"image/jpeg"})[extname(local)];
  return route.fulfill({path:local,...(contentType?{contentType}:{})});
}
const output=process.env.PARTNER_SCREENSHOTS;
if(output)await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const pages=[["event","/calendar/event/11/","#event-detail"],["news","/news/17/",".news-detail-article"],["results","/results/#result-13",".result-tournament:is(#result-13,:has(#result-13))"],["album","/gallery/#album-7","#album-7"]];
const fixtures=[2,3,4].map((id,i)=>({partner:{id:9000+id,name:"Тестовый партнёр "+(i+1),website_url:"https://example.org/partner-"+(i+1),sort_order:id,logo_path:"fixture/logos/test-"+(i+1)+".png"}}));
try {
  for(const width of (process.env.WIDTHS??"1440,390,320").split(",").map(Number)){
    const context=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,reducedMotion:"reduce"});
    const page=await context.newPage();
    const errors=[];page.on("pageerror",error=>errors.push(error.message));
    await page.route("**/*",async route=>{
      const req=route.request(),u=new URL(req.url());
      assert(["GET","HEAD","OPTIONS"].includes(req.method()),"Read-only test");
      if(u.hostname==="niyxpscxjqundylwzycv.supabase.co"&&u.pathname.startsWith("/rest/v1/")&&u.searchParams.get("select")?.includes("competition_event_partners")){
        const response=await route.fetch();
        const json=await response.json();
        if(Array.isArray(json))for(const row of json){
          const event=u.pathname.endsWith("/competition_events")?row:row.event;
          if(event?.id===11)event.partners=[...(event.partners??[]),...fixtures];
        }
        return route.fulfill({response,json});
      }
      if(u.hostname==="niyxpscxjqundylwzycv.supabase.co"&&u.pathname.includes("/partner-logos/fixture/logos/test-")){
        const n=Number(u.pathname.match(/test-(\d)\.png/)[1]);
        const dimensions=[[180,60],[70,70],[220,90]][n-1];
        return route.fulfill({contentType:"image/svg+xml",body:`<svg xmlns="http://www.w3.org/2000/svg" width="${dimensions[0]}" height="${dimensions[1]}" viewBox="0 0 ${dimensions[0]} ${dimensions[1]}"><rect x="1" y="1" rx="8" width="${dimensions[0]-2}" height="${dimensions[1]-2}" fill="#eef1f7"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#22376b">ТЕСТ ${n}</text></svg>`});
      }
      if(previewDir&&u.origin===base.origin)return localAsset(route,u);
      if(u.origin===base.origin||u.hostname==="niyxpscxjqundylwzycv.supabase.co"||u.hostname==="cdn.jsdelivr.net"||(u.hostname==="fencing-tomsk.ru"&&u.pathname.startsWith("/images/")))return route.continue();
      if(u.origin==="https://example.org")return route.fulfill({contentType:"text/html",body:"<title>Fixture target</title>"});
      return route.abort();
    });
    for(const [label,path,scope] of pages){
      await page.goto(new URL(path,base).href,{waitUntil:"domcontentloaded"});
      const block=page.locator(scope+" .event-partners");
      await block.locator("li").nth(3).waitFor({state:"visible",timeout:20000});
      assert.equal(await block.locator("li").count(),4);
      await block.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
      await block.locator("img").evaluateAll(async images=>Promise.all(images.map(i=>i.decode())));
      await page.waitForTimeout(300);
      const positions=await block.locator("li > a").evaluateAll(anchors=>anchors.map(a=>{const b=a.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,link:a.href,fit:getComputedStyle(a.querySelector("img")).objectFit};}));
      const list=await block.locator("ul").boundingBox();
      assert.equal(positions.length,4);
      for(const p of positions){
        assert(p.w<=180.5&&p.w>=139.5&&p.h>=69.5&&p.h<=76,label+" box size");
        assert(p.x>=list.x-.5&&p.x+p.w<=list.x+list.width+.5,label+" block overflow");
        assert.equal(p.fit,"contain");
      }
      assert(Math.abs(positions[0].x-list.x)<1,label+" alignment");
      if(width===1440)assert(positions[1].x>positions[0].x&&Math.abs(positions[1].y-positions[0].y)<1,label+" horizontal row");
      if(width<500)assert(positions[3].y>positions[0].y,label+" wraps");
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+" document overflow");
      assert.equal(positions[0].link,"https://hisstorytomsk.ru/");
      assert.equal(positions[1].link,"https://example.org/partner-1");
      if(output&&label==="news"&&width!==320){
        await block.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
        await page.waitForTimeout(300);
        await block.screenshot({path:join(output,"multi-"+width+".png"),animations:"disabled"});
      }
      console.log("PASS",label,width,"four compact cards; fixture only");
    }
    await page.locator("#album-7 .event-partners li > a").nth(1).click();
    await page.waitForURL("https://example.org/partner-1");
    assert.deepEqual(errors,[]);
    await context.close();
  }
}finally{await browser.close();}
