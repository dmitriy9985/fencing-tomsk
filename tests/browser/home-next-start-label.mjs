// Offline browser test. Optional previously fetched public snapshot, no live API calls.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const root=new URL("../../",import.meta.url),origin="https://ffto-home.invalid";
const supplied=process.env.FFTO_HOME_PUBLIC_SNAPSHOT?JSON.parse(await readFile(process.env.FFTO_HOME_PUBLIC_SNAPSHOT,"utf8")):null;
const row=(id,date,category_label)=>({id,title:"Synthetic public event "+id,start_date:date,date_precision:"exact",published:true,location:"Томск, тестовый зал",category_label,participant_groups:[]});
const rows=supplied?.datasets?.competition_events??[row(12,"2026-12-26",""),row(13,"2027-01-16","Первенство СФО")];
const first=rows.find(r=>r.id===12),second=rows.find(r=>r.id===13);
assert.ok(first&&second&&!first.category_label&&second.category_label);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
 for(const width of [1440,768,390,320]){
  let events=rows;
  const page=await browser.newPage({viewport:{width,height:844},hasTouch:width<500,isMobile:width<500});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date("2026-12-24T00:00:00Z"));
  await page.route("**/*",async route=>{
   const u=new URL(route.request().url());assert.equal(route.request().method(),"GET");
   if(u.hostname==="cdn.jsdelivr.net"&&u.pathname.includes("@supabase/supabase-js"))return route.fulfill({contentType:"application/javascript",body:`
     window.supabase={createClient:()=>({from(table){const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:()=>q,then:r=>r({data:table==="home_content"?null:[],error:null})};return q}})};`});
   if(u.origin!==origin)return route.abort();
   if(u.pathname==="/js/supabase-config.js")return route.fulfill({contentType:"application/javascript",body:"window.SUPABASE_CONFIG={url:location.origin,anonKey:'synthetic-anonymous-key'}"});
   if(u.pathname==="/rest/v1/competition_events"){assert.equal(u.searchParams.get("published"),"eq.true");return route.fulfill({json:events});}
   const path=u.pathname.endsWith("/")?u.pathname+"index.html":u.pathname;
   const mime={html:"text/html",js:"application/javascript",mjs:"application/javascript",css:"text/css",webp:"image/webp",png:"image/png",svg:"image/svg+xml",jpg:"image/jpeg",jpeg:"image/jpeg"}[path.split(".").at(-1)];
   if(!mime)return route.abort();
   try{return route.fulfill({contentType:mime,body:await readFile(new URL("."+path,root))});}catch{return route.abort();}
  });
  const card=page.locator("#home-next-start-content"),event=card.locator(".event-row");
  await page.goto(origin+"/");await card.waitFor();
  assert.equal(await card.locator(".kicker").textContent(),"Ближайший старт");
  assert.equal(await event.locator(".event-category").count(),0);
  assert.equal(await event.locator("a[data-event-id]").getAttribute("data-event-id"),String(first.id));
  assert.equal(await event.locator("h3 a").textContent(),first.title);
  assert.equal(await event.locator(".event-date").evaluate(e=>getComputedStyle(e).backgroundColor),"rgb(211, 34, 50)");
  assert.ok(await event.locator(".event-date span").isVisible());
  assert.equal(await page.locator(".home-next-start .quick-nav a:visible").count(),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  // Genuine category remains on home when its event is nearest.
  events=[second];await page.reload();await card.waitFor();
  assert.equal(await event.locator(".event-category").textContent(),"Категория: "+second.category_label);
  assert.equal(await event.locator("h3 a").textContent(),second.title);
  // Empty state retains the prior design: no start, all three quick links.
  events=[];await page.reload();await page.locator("#calendar-list .empty-state").waitFor({state:"attached"});
  assert.equal(await card.isVisible(),false);assert.equal(await page.locator(".home-next-start .quick-nav a:visible").count(),3);
  // Separate calendar archive retains its existing meet-card rendering.
  events=rows;await page.goto(origin+"/calendar/");
  const archive=page.locator(".event-row").filter({has:page.locator('a[data-event-id="12"]')});
  await archive.waitFor();assert.equal(await archive.locator(".meet-body h4 a").textContent(),first.title);
  assert.equal(await archive.locator(".event-category").count(),0);
  const next=page.locator(".meet-card").filter({has:page.locator('a[data-event-id="13"]')});
  await next.waitFor();assert.match(await next.locator(".meet-meta").textContent(),new RegExp(second.category_label));
  assert.deepEqual(errors,[]);await page.close();console.log("PASS",width,supplied?"public snapshot":"synthetic fixture");
 }
}finally{await browser.close();}
