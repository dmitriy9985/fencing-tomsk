import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE || "playwright/test");
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const home="http://fixture.test";
try {
  for (const width of [1440,390]) {
    const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
    await page.clock.setFixedTime(new Date("2026-12-20T05:30:00Z"));
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.calls=[];
      window.sections={};
      const events=[
        {id:8,title:"Архивный турнир",date_precision:"approximate",start_date:"2026-07-29",end_date:"2026-07-30",published:true},
        {id:9,title:"Июль без дня",date_precision:"month",date_month:7,date_year:2026,published:false},
        {id:10,title:"Проходит сегодня",date_precision:"exact",start_date:"2026-12-19",end_date:"2026-12-20",published:true},
        {id:11,title:"Январские соревнования",date_precision:"month",date_month:1,date_year:2027,published:false}
      ];
      const parents = [
        {id:90,competition_date:"2026-08-03",event_id:8,title:"Архивный зачёт"},
        {id:92,competition_date:"2026-12-03",title:"Текущий зачёт"},
        {id:93,competition_date:"2026-07-31",title:"Результат без сезона"}
      ];
      window.SiteAdmin={
        registerSection: (name,v)=>{window.sections[name]=v;},
        createElement(tag,{text,className}={}){const e=document.createElement(tag);e.className=className||"";e.textContent=text||"";return e;},
        createStateBlock:text=>Object.assign(document.createElement("p"),{textContent:text}),
        confirmDiscard:()=>true,todayAsInputValue:()=>"2026-12-20",formatDate:x=>x,setDirty(){},setSectionBusy(){},
        clearDraft(){},saveOperation:async(scope,operation,payload)=>{window.calls.push({name:"save_admin_operation",args:{p_operation:operation,p_payload:payload}});return{id:999};},showConflict:async()=>false,hideMessage(){},showMessage(text){document.getElementById("message").textContent=text;},readableError:e=>e.message,
        getClient:()=>({from:(table)=>({select(){return this;},order(){return this;},
          data:table==="competition_events"?events:table==="competition_results"?parents:[]}),
          rpc(name,args){
            if(name==='preview_competition_result_scope'){
              const scope=args.p_result.result_scope,published=args.p_result.published;
              const rows=args.p_entries.map((r,index)=>({index,id:r.id,public:published&&(scope!=="away"||window.FFTOResultEditor.isTomsk(r.participant_city)),reason:!published?"draft":scope==="away"?(window.FFTOResultEditor.isTomsk(r.participant_city)?"confirmed_tomsk":"other_region"):"all_participants"}));
              return Promise.resolve({data:{effective_scope:scope,source:"manual",conflict:null,total:rows.length,public_count:rows.filter(r=>r.public).length,hidden_count:rows.filter(r=>!r.public).length,rows,archive:[],requires_confirmation:false,confirmation_token:null},error:null});
            }
            window.calls.push({name,args});return Promise.resolve({error:null});}})
      };
    });
    await page.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==home)return route.abort();
      const f=url.pathname.endsWith("/")?url.pathname+"index.html":url.pathname;
      const type={html:"text/html",js:"text/javascript",css:"text/css"}[f.split(".").at(-1)];
      if(!type)return route.fulfill({status:404,body:""});
      let data=await readFile(new URL("../.."+f,import.meta.url),"utf8");
      if(f==="/admin/index.html")data=data.replace(/<script[^>]+src="([^"]+)"[^>]*><\/script>/g,
        (tag,src)=>/(?:results|results-import|results-batch|sports-season|calendar|calendar-filter|competition-schedule|editor-markdown|text-format)\.js(?:\?|$)/.test(src)?tag:"");
      await route.fulfill({contentType:type,body:data});
    });
    await page.goto(home+"/admin/");
    const open = name => page.evaluate(async name=>{
      document.getElementById("dashboard").hidden=false;
      document.querySelectorAll("[data-admin-section]").forEach(s=>s.hidden=s.dataset.adminSection!==name);
      await window.sections[name].activate();
    },name);
    await open("calendar");
    await expect(page.locator("#calendar-season")).toHaveValue("2026/2027");
    await expect(page.locator("#calendar-list")).toContainText("Проходит сегодня");
    await expect(page.locator("#calendar-list")).not.toContainText("Архивный турнир");
    await page.selectOption("#calendar-season","2025/2026");
    await expect(page.locator("#calendar-list")).toContainText("Завершённые");
    await expect(page.locator("#calendar-list")).toContainText("Архивный турнир");
    await page.selectOption("#calendar-publication","draft");
    await expect(page.locator("#calendar-list")).not.toContainText("Архивный турнир");
    await page.selectOption("#calendar-season","unknown");
    await expect(page.locator("#calendar-list")).toContainText("Июль без дня");
    await page.click("#calendar-add-button");
    await page.fill("#calendar-start-date","2026-07-31");
    await expect(page.locator("#calendar-preview-season")).toHaveText("Сезон уточняется");
    await page.fill("#calendar-start-date","2026-08-01");
    await expect(page.locator("#calendar-preview-season")).toHaveText("Сезон 2026/2027");
    await page.click("#calendar-cancel-button");
    await open("results");
    await expect(page.locator("#results-season")).toHaveValue("2026/2027");
    await expect(page.locator("#results-list")).toContainText("Текущий зачёт");
    await expect(page.locator("#results-list")).not.toContainText("Архивный зачёт");
    await page.selectOption("#results-season","2025/2026");
    await expect(page.locator("#results-list")).toContainText("Архивный зачёт");
    await page.selectOption("#results-season","unknown");
    await expect(page.locator("#results-list")).toContainText("Результат без сезона");
    await page.click("#results-add-button");
    await expect(page.locator("#results-preview-season")).toHaveText("Сезон 2026/2027");
    await expect(page.locator("#results-scope")).toHaveValue("");
    await expect(page.locator("#results-save-button")).toBeDisabled();
    await page.selectOption("#results-event","8");
    await expect(page.locator("#results-preview-season")).toHaveText("Сезон 2025/2026");
    await page.selectOption("#results-event","");
    await page.fill("#results-title","Тестовый протокол");
    await page.selectOption("#results-scope","away");
    const header="Место;Участник;Город\n";
    const upload=async (content, templateHeader=header)=>page.locator("#results-import-file").setInputFiles({
      name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from(templateHeader+content)});
    await upload("3;Пример;Томск\n6;Пример;г. Томск");
    await expect(page.locator("#results-import-output")).toContainText("дубликат");
    await expect(page.locator("#results-import-apply")).toBeHidden();
    await expect(page.locator(".result-entry-editor")).toHaveCount(0);
    const origins = new Map([[2, "Томская область"], [4, "Томская область / Иркутская область"]]);
    await upload(Array.from({length:300},(_,i)=>(i===1||i===2?3:i+1)+";Участник "+i+";"+(origins.get(i) || (i%2?"Томск":"Омск"))).join("\n"),
      "Место;Участник;Город / регион\n");
    await expect(page.locator("#results-import-output")).toContainText("видны: 151");
    assert.equal(await page.evaluate(()=>window.FFTOResultEditor.isTomsk("ТОМСКАЯ   ОБЛАСТЬ")),true);
    assert.equal(await page.evaluate(()=>window.FFTOResultEditor.isTomsk("Томск / Томская область")),false);
    await expect(page.locator("#results-import-output li").filter({hasText: "Участник 4"})).toContainText("Томская область / Иркутская область · личные · только для администратора");
    await page.click("#results-import-output button:last-child");
    await expect(page.locator("#results-import-output")).toContainText("Участник 10");
    await page.click("#results-import-apply");
    await expect(page.locator(".result-entry-editor")).toHaveCount(10);
    await expect(page.getByLabel("Город / регион участника или команды").nth(2)).toHaveValue("Томская область");
    await expect(page.locator("#results-entry-nav")).toContainText("из 300");
    await page.fill("#results-entry-search","Участник 299");
    await expect(page.locator(".result-entry-editor")).toHaveCount(1);
    await expect(page.locator('[data-entry-field="place"]')).toHaveValue("300");
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), "mobile overflow");
    await expect(page.locator("#results-scope-count")).toContainText("Всего: 300. Публичных: 0. Скрытых: 300.");
    await expect(page.locator("#results-save-button")).toBeEnabled();
    await page.click("#results-save-button");
    await expect(page.locator("#results-editor")).toBeHidden();
    const [call]=await page.evaluate(()=>window.calls);
    assert.equal(call.name,"save_admin_operation");assert.equal(call.args.p_operation,"result");assert.equal(call.args.p_payload.p_result.result_scope,"away");
    assert.equal(call.args.p_payload.p_entries.length,300);
    assert.deepEqual(call.args.p_payload.p_entries.slice(1,3).map(x=>x.place),[3,3]);
    assert.deepEqual(call.args.p_payload.p_entries.slice(0,5).map(x=>x.participant_city),
      ["Омск","Томск","Томская область","Томск","Томская область / Иркутская область"]);
    assert.deepEqual(errors,[]);
    console.log(`OK admin: ${width}px, calendar/results seasons, filters and previews; import errors, 300 preview/151 visible, paging, true ranks and single save`);
    await page.close();
  }
} finally {await browser.close();}
