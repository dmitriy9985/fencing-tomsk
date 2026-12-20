import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE || "playwright/test");
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const home="http://fixture.test";
try {
  for (const width of [1440,390]) {
    const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.calls=[];
      window.SiteAdmin={
        registerSection: (_,v)=>{window.resultSection=v;},
        createElement(tag,{text,className}={}){const e=document.createElement(tag);e.className=className||"";e.textContent=text||"";return e;},
        createStateBlock:text=>Object.assign(document.createElement("p"),{textContent:text}),
        confirmDiscard:()=>true,todayAsInputValue:()=>"2026-12-20",formatDate:x=>x,setDirty(){},setSectionBusy(){},
        hideMessage(){},showMessage(text){document.getElementById("message").textContent=text;},readableError:e=>e.message,
        getClient:()=>({from:()=>({select(){return this;},order(){return this;},data:[]}),
          rpc(name,args){window.calls.push({name,args});return Promise.resolve({error:null});}})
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
        (tag,src)=>/(?:results|results-import|results-batch)\.js(?:\?|$)/.test(src)?tag:"");
      await route.fulfill({contentType:type,body:data});
    });
    await page.goto(home+"/admin/");
    await page.evaluate(async()=>{
      document.getElementById("dashboard").hidden=false;
      document.querySelectorAll("[data-admin-section]").forEach(s=>s.hidden=s.dataset.adminSection!=="results");
      await window.resultSection.activate();
    });
    await page.click("#results-add-button");
    await page.fill("#results-title","Тестовый протокол");
    await page.selectOption("#results-scope","away");
    const header="Место;Участник;Город\n";
    const upload=async content=>page.locator("#results-import-file").setInputFiles({
      name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from(header+content)});
    await upload("3;Пример;Томск\n6;Пример;г. Томск");
    await expect(page.locator("#results-import-output")).toContainText("дубликат");
    await expect(page.locator("#results-import-apply")).toBeHidden();
    await expect(page.locator(".result-entry-editor")).toHaveCount(0);
    await upload(Array.from({length:300},(_,i)=>(i===1||i===2?3:i+1)+";Участник "+i+";"+(i%2?"Томск":"Омск")).join("\n"));
    await expect(page.locator("#results-import-output")).toContainText("видны: 150");
    await page.click("#results-import-output button:last-child");
    await expect(page.locator("#results-import-output")).toContainText("Участник 10");
    await page.click("#results-import-apply");
    await expect(page.locator(".result-entry-editor")).toHaveCount(10);
    await expect(page.locator("#results-entry-nav")).toContainText("из 300");
    await page.fill("#results-entry-search","Участник 299");
    await expect(page.locator(".result-entry-editor")).toHaveCount(1);
    await expect(page.locator('[data-entry-field="place"]')).toHaveValue("300");
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), "mobile overflow");
    await page.click("#results-save-button");
    await expect(page.locator("#results-editor")).toBeHidden();
    const [call]=await page.evaluate(()=>window.calls);
    assert.equal(call.name,"save_competition_result");assert.equal(call.args.p_result.result_scope,"away");
    assert.equal(call.args.p_entries.length,300);
    assert.deepEqual(call.args.p_entries.slice(1,3).map(x=>x.place),[3,3]);
    assert.deepEqual(call.args.p_entries.slice(0,2).map(x=>x.participant_city),["Омск","Томск"]);
    assert.deepEqual(errors,[]);
    console.log(`OK admin: ${width}px, import errors, 300 preview/150 visible, paging, true ranks and single save`);
    await page.close();
  }
} finally {await browser.close();}
