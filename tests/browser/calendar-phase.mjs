/* Offline browser: no network or production writes. Optional previews use a local copy of already-public metadata. */
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const root=new URL("../../",import.meta.url), origin="https://ffto-calendar.invalid";
const event=(id,day,extra={})=>({id,title:"Соревнование "+id,start_date:day,date_precision:"exact",published:true,location:"Томск",...extra});
const rows=[event(11,"2026-12-19",{end_date:"2026-12-20",description:"Программа соревнований",results:[{id:13,news:{id:17,title:"Итоги турнира"}}],albums:[{id:7,title:"Фотографии"}]}),
  event(12,"2026-12-26",{category_label:"Чемпионат",eligibility_note:"Согласно положению",participant_groups:[{label:"Взрослые"}]}),
  event(13,"2026-12-21"),event(14,"2026-12-22",{status_override:"cancelled"}),
  event(15,"2026-12-20",{status_override:"postponed"}),
  event(16,null,{date_precision:"month",date_year:2026,date_month:12})];
const preview=process.env.FFTO_EVENT_PREVIEW_JSON?JSON.parse(await readFile(process.env.FFTO_EVENT_PREVIEW_JSON,"utf8")):null;
const output=process.env.FFTO_EVENT_SCREENSHOTS;
if(output)await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
  for(const width of [1440,390,320]){
    const page=await browser.newPage({viewport:{width,height:width>500?900:844},hasTouch:width<500,isMobile:width<500,reducedMotion:"reduce"});
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-20T19:00:00Z")); // 21 December in Tomsk
    let events=rows,legacy=false,failures=0;
    await page.route("**/*",async route=>{
      const u=new URL(route.request().url());
      assert.equal(route.request().method(),"GET");
      if(u.origin!==origin)return route.abort();
      if(u.pathname==="/js/supabase-config.js")return route.fulfill({contentType:"application/javascript",body:"window.SUPABASE_CONFIG={url:location.origin,anonKey:'synthetic-anonymous-key-for-tests'}"});
      if(u.pathname==="/rest/v1/competition_events"){
        assert.equal(u.searchParams.get("published"),"eq.true");
        if(legacy&&u.searchParams.get("select").includes("status_override")) {failures++;return route.fulfill({status:400,json:{code:"42703",message:"column competition_events.status_override does not exist"}});}
        const id=u.searchParams.get("id"),list=events.filter(e=>!id||id==="eq."+e.id);
        return route.fulfill({json:legacy?list.map(({eligibility_note,status_override,...e})=>e):list});
      }
      const path=u.pathname.endsWith("/")?u.pathname+"index.html":u.pathname;
      const mime={html:"text/html",js:"application/javascript",mjs:"application/javascript",css:"text/css",webp:"image/webp",png:"image/png",svg:"image/svg+xml"}[path.split(".").at(-1)];
      if(!mime)return route.abort();
      return route.fulfill({contentType:mime,body:await readFile(new URL("."+path,root))});
    });
    const checkWidth=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"no overflow at "+width);
    const visit=async id=>{await page.goto(origin+"/calendar/event/?id="+id);await page.locator("#event-detail .event-phase").waitFor();await checkWidth();};
    await page.goto(origin+"/calendar/");
    const badge=(group,id)=>page.locator(group+" .event-row").filter({has:page.locator('a[data-event-id="'+id+'"]')}).locator(".event-phase");
    for(const [group,id,label] of [["#calendar-list",12,"Предстоит"],["#calendar-list",13,"Идёт"],["#calendar-past",11,"Завершено"],["#calendar-changed",14,"Отменено"],["#calendar-changed",15,"Перенесено"],["#calendar-undated",16,"Дата уточняется"]]){
      assert.equal(await badge(group,id).textContent(),label);
    }
    await page.locator("#calendar-past summary").click();
    await page.locator('a[data-event-id="11"]').click();
    const modal=page.locator("#calendar-dialog .tournament-card"), card=page.locator("#event-detail");
    async function completed(area){
      assert.equal(await area.locator(".event-phase").textContent(),"Завершено");
      assert.deepEqual(await area.locator("nav a").evaluateAll(els=>els.map(e=>e.getAttribute("href"))),["/results/#result-13","/news/?id=17","/gallery/#album-7"]);
      assert(await area.evaluate(el=>Boolean(el.querySelector("nav").compareDocumentPosition(el.querySelector(".event-program"))&Node.DOCUMENT_POSITION_FOLLOWING)));
      assert(!await area.locator(".event-program").evaluate(el=>el.open));
      const program=area.locator(".event-program");
      await program.locator("summary").click();
      assert(await program.getByText("Программа соревнований",{exact:true}).isVisible());
      await program.locator("summary").click();
      assert.equal(await area.locator(".event-calendar-options").count(),0);
    }
    await completed(modal);await visit(11);await completed(card);
    await visit(12);assert.equal(await card.locator(".event-calendar-options").count(),1);assert.match(await card.innerText(),/Кто допускается\s+Согласно положению/);
    await visit(14);assert.equal(await card.locator(".event-calendar-options").count(),0);
    legacy=true;
    await visit(12);assert.match(await card.innerText(),/Уточните допуск у организатора/);assert(! (await card.innerText()).includes("Согласно положению"));
    await page.goto(origin+"/calendar/");await badge("#calendar-list",12).waitFor();assert(failures>=2);
    if(output&&preview&&width!==320){
      legacy=false;events=preview;
      await visit(11);
      await page.screenshot({path:output+"/calendar-completed-"+width+".png"});
      await visit(12);
      await page.screenshot({path:output+"/calendar-upcoming-"+width+".png"});
    }
    assert.deepEqual(errors,[]);await page.close();console.log("Calendar phases/links/admission/legacy read "+width+"px: OK");
  }
}finally{await browser.close();}
