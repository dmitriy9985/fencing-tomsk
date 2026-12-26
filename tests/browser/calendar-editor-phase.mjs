/* Actual calendar editor and markup, isolated data adapter, no remote access. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const root=new URL("../../",import.meta.url),file=path=>readFile(new URL(path,root),"utf8");
const html=await file("admin/index.html");
const section=html.slice(html.indexOf('<section class="admin-section" data-admin-section="calendar"'),html.indexOf('<section class="admin-section" data-admin-section="partners"'));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
  for(const legacy of [false,true]){
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.route("**/*",r=>r.abort());
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">'+section.replace(' hidden>','>'));
    await page.clock.setFixedTime(new Date("2026-12-20T19:00:00Z"));
    await page.evaluate(legacy=>{
      let row={id:12,title:"Турнир",date_precision:"exact",start_date:"2026-12-26",category_label:"Чемпионат",participant_groups:[{label:"Взрослые"}],published:true};
      const make=(tag,{text,className}={})=>{const el=document.createElement(tag);if(text)el.textContent=text;if(className)el.className=className;return el;};
      const client={from(name){if(name!=="competition_events")throw Error("unexpected table");let patch,fields;
        const q={select(f){fields=f;return q;},order(){return q;},eq(col,id){if(col!=="id"||id!==12)throw Error("wrong id");return q;},update(p){patch=p;return q;},
          single(){window.lastPayload=patch;row={...row,...patch};return Promise.resolve({data:{id:12}});},
          then(resolve){return resolve(legacy&&fields.includes("eligibility_note")?{error:{code:"42703",message:"column competition_events.eligibility_note does not exist"}}:{data:[row]});}};
        return q;
      }};
      window.FFTOTextPreview=(el,x)=>{el.textContent=x;};
      window.SiteAdmin={registerSection:(n,h)=>{window.calendarModule=h;},getClient:()=>client,createElement:make,createStateBlock:text=>make("p",{text}),confirmDiscard:()=>true,
        hideMessage(){},showMessage(x,type){if(type==="error")throw Error(x);},readableError:e=>String(e),setDirty(){},setSectionBusy(){},clearDraft(){},saveRevision:async(section,table,existing,payload)=>{assertMock(table,existing);window.lastPayload=payload;row={...row,...payload};return{id:12};},showConflict:async()=>false};
      function assertMock(table,existing){if(table!=="competition_events"||existing.id!==12)throw Error("wrong revision target");}
    },legacy);
    for(const f of ["js/editor-markdown.js","js/competition-schedule.js","js/sports-season.js","admin/calendar-filter.js","admin/calendar.js"])await page.addScriptTag({content:await file(f)});
    await page.evaluate(()=>window.calendarModule.activate());
    const edit=page.getByRole("button",{name:"Изменить",exact:true}),status=page.locator("#calendar-status-override"),admission=page.locator("#calendar-eligibility");
    await edit.click();
    assert.equal(await status.isDisabled(),legacy);assert.equal(await admission.isDisabled(),legacy);
    if(!legacy){
      await status.selectOption("postponed");
      await admission.fill("По утверждённому положению");
      assert.equal(await page.locator("#calendar-preview-event-status").textContent(),"Перенесено");
      assert.match(await page.locator("#calendar-preview-eligibility").textContent(),/утверждённому/);
    }else{
      assert(await page.locator("#calendar-meta-unavailable").isVisible());
      await page.locator("#calendar-short-label").fill("Короткая метка");
    }
    await page.locator("#calendar-save-button").click();
    await page.waitForFunction(()=>window.lastPayload);
    const payload=await page.evaluate(()=>window.lastPayload);
    assert.deepEqual(payload.participant_groups,[{label:"Взрослые"}]);assert.equal(payload.category_label,"Чемпионат");
    if(legacy){assert(!Object.hasOwn(payload,"status_override"));assert(!Object.hasOwn(payload,"eligibility_note"));}
    else{
      assert.equal(payload.status_override,"postponed");assert.equal(payload.eligibility_note,"По утверждённому положению");
      await page.locator("#calendar-period").selectOption("changed");await edit.click();
      assert.equal(await status.inputValue(),"postponed");assert.equal(await admission.inputValue(),payload.eligibility_note);
      await status.selectOption("");await admission.fill("");await page.locator("#calendar-save-button").click();
      await page.waitForFunction(()=>window.lastPayload.status_override===null&&window.lastPayload.eligibility_note===null);
    }
    await page.close();console.log("Calendar editor: "+(legacy?"pre-migration":"new metadata")+" OK");
  }
}finally{await browser.close();}
