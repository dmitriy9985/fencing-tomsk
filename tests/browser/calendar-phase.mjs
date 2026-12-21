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
      if(u.hostname==="cdn.jsdelivr.net"&&u.pathname.includes("@supabase/supabase-js")){
        return route.fulfill({contentType:"application/javascript",body:`window.supabase={createClient:()=>({from:table=>{
          const query={select:()=>query,eq:()=>query,order:()=>query,limit:()=>query,maybeSingle:()=>query,
            then:resolve=>resolve({data:table==="home_content"?{hero_title:"Фехтование в Томске",hero_subtitle:"Соревнования",about_text:""}:[],error:null})};return query;
        }})};`});
      }
      if(u.origin!==origin)return route.abort();
      if(u.pathname==="/js/supabase-config.js")return route.fulfill({contentType:"application/javascript",body:"window.SUPABASE_CONFIG={url:location.origin,anonKey:'synthetic-anonymous-key-for-tests'}"});
      if(u.pathname==="/rest/v1/competition_events"){
        assert.equal(u.searchParams.get("published"),"eq.true");
        if(legacy&&u.searchParams.get("select").includes("status_override")) {failures++;return route.fulfill({status:400,json:{code:"42703",message:"column competition_events.status_override does not exist"}});}
        const id=u.searchParams.get("id"),list=events.filter(e=>!id||id==="eq."+e.id);
        assert.equal(u.searchParams.get("select").includes("eligibility_note"),Boolean(id&&!legacy));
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
    const row=(group,id)=>page.locator(group+" .event-row").filter({has:page.locator('a[data-event-id="'+id+'"]')});
    await row("#calendar-list",12).waitFor();
    await page.locator("#calendar-past summary").click();
    await checkWidth();
    for(const [group,id,label] of [["#calendar-list",12,null],["#calendar-list",13,"Идёт"],["#calendar-past",11,null],["#calendar-changed",14,"Отменено"],["#calendar-changed",15,"Перенесено"],["#calendar-undated",16,"Дата уточняется"]]){
      const badge=row(group,id).locator(".event-phase");
      if(label)assert.equal(await badge.textContent(),label);
      else assert.equal(await badge.count(),0);
      assert.doesNotMatch(await row(group,id).innerText(),/Кто допускается|Согласно положению|Уточните допуск/);
    }
    assert.match(await row("#calendar-list",12).innerText(),/Категория: Чемпионат/iu);
    assert.match(await row("#calendar-list",12).innerText(),/Взрослые/);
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
    await completed(modal);
    await page.getByRole("button",{name:"Закрыть карточку"}).click();
    await page.locator("#calendar-dialog").waitFor({state:"hidden"});
    const upcomingLink=page.locator('a[data-event-id="12"]');
    if(width<500)await upcomingLink.tap();else await upcomingLink.click();
    await modal.locator(".event-phase").waitFor();
    assert.equal(await modal.locator(".event-phase").textContent(),"Предстоит");
    assert.match(await modal.innerText(),/Кто допускается\s+Согласно положению/);
    await visit(11);await completed(card);
    const phaseOnDetail=async (id,phase)=>{
      await visit(id);
      assert.equal(await card.locator(".event-phase").textContent(),phase);
    };
    await phaseOnDetail(12,"Предстоит");assert.equal(await card.locator(".event-calendar-options").count(),1);
    assert.match(await card.innerText(),/Категория соревнования\s+Чемпионат\s+Кто допускается\s+Согласно положению\s+Группы участников\s+Взрослые/);
    await phaseOnDetail(13,"Идёт");assert.doesNotMatch(await card.innerText(),/Кто допускается|Уточните допуск/);
    for (const [id,label] of [[14,"Отменено"],[15,"Перенесено"],[16,"Дата уточняется"]]) {
      await phaseOnDetail(id,label);
      assert.equal(await card.locator(".event-calendar-options").count(),0);
    }
    await page.goto(origin+"/");
    await row("#calendar-list",12).waitFor();
    assert.doesNotMatch(await row("#calendar-list",12).innerText(),/Предстоит|Кто допускается|Согласно положению|Уточните допуск/);
    events=[rows[2],...rows.filter(e=>e.id!==13)];
    await page.reload();await row("#calendar-list",13).waitFor();
    assert.equal(await row("#calendar-list",13).locator(".event-phase").textContent(),"Идёт");
    events=rows;
    legacy=true;
    await phaseOnDetail(12,"Предстоит");assert.doesNotMatch(await card.innerText(),/Кто допускается|Согласно положению|Уточните допуск/);
    await page.goto(origin+"/calendar/");await row("#calendar-list",12).waitFor();assert(failures>=2);
    if(output&&preview&&width!==320){
      legacy=false;events=preview;
      await page.goto(origin+"/calendar/");
      await row("#calendar-list",12).waitFor();
      await page.locator("#calendar-past summary").click();
      await checkWidth();
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({fullPage:true,path:output+"/calendar-list-"+width+".png"});
      await visit(11);
      await page.screenshot({path:output+"/calendar-completed-"+width+".png"});
      await visit(12);
      await page.screenshot({path:output+"/calendar-upcoming-"+width+".png"});
    }
    assert.deepEqual(errors,[]);await page.close();console.log("Calendar phases/links/admission/legacy read "+width+"px: OK");
  }
}finally{await browser.close();}
