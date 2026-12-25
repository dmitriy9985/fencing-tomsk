/* Actual local admin through T3 PGlite fixture. Synthetic data only. */
import assert from "node:assert/strict";
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||"playwright/test");
const origin=process.env.T3_FIXTURE_URL||"http://127.0.0.1:8888";
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==","base64");
const run=String(Date.now()).slice(-6);
try{
 for(const width of [1440,768,390,320]){
  const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<500,isMobile:width<500});
  const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.accept());
  await page.route("**/*",r=>{if(new URL(r.request().url()).origin!==origin){external.push(r.request().url());return r.abort()}return r.continue()});
  const hash=async value=>page.evaluate(v=>location.hash=v,value);
  const get=table=>page.evaluate(async table=>(await(await fetch("/api/fixture?table="+table)).json()).data,table);
  const title="Турнир T3 "+width+" "+run+" — длинное тестовое название соревнования";
  await page.goto(origin+"/admin/");await expect(page.locator("#desk-title")).toBeVisible();await expect(page.locator("#desk-content")).toContainText("Черновики");
  assert(!/финансы|реестр спортсменов/i.test(await page.locator("#desk-content").textContent()));
  await page.locator("#desk-content").getByRole("link",{name:"Создать событие",exact:true}).click();
  await expect(page.locator("#calendar-title")).toBeVisible();await page.fill("#calendar-title",title);
  await page.fill("#calendar-start-date","2026-12-29");await page.fill("#calendar-end-date","2026-12-30");await page.fill("#calendar-location","Томск");
  await page.locator("#calendar-copy-program summary").click();await page.selectOption("#calendar-program-source","103");
  await page.click("#calendar-program-copy");
  const date=page.locator("#calendar-schedule-rows input[name='date']"),time=page.locator("#calendar-schedule-rows input[name='start_time']");
  await expect(date).toHaveValue("");await expect(time).toHaveValue("10:30");await expect(page.locator("#calendar-zone")).toHaveValue("Asia/Tomsk");
  await date.fill("2026-12-30");await page.click("#calendar-save-button");
  await expect(page.locator("#tournament-content")).toContainText(title);
  const event=(await get("competition_events")).find(e=>e.title===title);assert(event?.id);assert.equal(event.time_zone,"Asia/Tomsk");assert.equal(event.schedule[0].date,"2026-12-30");assert.equal(event.schedule[0].start_time,"10:30");assert.equal(event.published,false);
  await expect(page.locator("#tournament-content")).toContainText("Протоколы ещё не добавлены");
  // Independent news before the first protocol, no guessed event/date.
  await page.locator("#tournament-content").getByRole("link",{name:"+ Новая новость",exact:true}).click();
  await expect(page.locator("#news-title")).toHaveValue(title);
  assert.notEqual(await page.locator("#news-date").inputValue(),"2026-12-29");
  const newsTitle="Учебная новость "+width+" "+run;
  await page.fill("#news-title",newsTitle);await page.fill("#news-summary","Синтетика");await page.fill("#news-content","Синтетический текст");
  await page.locator("#news-image").setInputFiles({name:"fixture.png",mimeType:"image/png",buffer:png});
  await page.click("#save-button");await expect(page.locator("#tournament-content")).toContainText(newsTitle);
  await expect(page.locator("#tournament-content")).toContainText("прямая связь сама по себе не публикуется");
  const createdNews=(await get("news")).find(n=>n.title===newsTitle);assert.equal(createdNews.published,false);
  assert.equal((await get("competition_event_news")).filter(x=>x.event_id===event.id&&x.news_id===createdNews.id).length,1);
  for(let i=1;i<=2;i++){
   await page.locator("#tournament-content").getByRole("link",{name:"+ Новый протокол",exact:true}).click();
   await expect(page.locator("#results-event")).toHaveValue(String(event.id));await expect(page.locator("#results-title")).toHaveValue(title);await expect(page.locator("#results-date")).toHaveValue("");
   await page.fill("#results-date","2026-12-30");await page.fill("#results-title","Протокол T3 "+width+"-"+i+" "+run);
   const scope=page.locator("#results-scope");if(i===1)await scope.selectOption("ffto");else{await expect(scope).toHaveValue("ffto");await expect(scope).toBeDisabled();}
   // Same one article linked by two protocols must appear once in workspace.
   await page.selectOption("#results-news",String(createdNews.id));await page.click("#results-add-entry");
   await page.locator('[data-entry-field="participant_name"]').fill("Учебный участник "+i);
   await page.locator('[data-entry-field="participant_city"]').fill("Томск");
   await expect(page.locator("#results-save-button")).toBeEnabled();
   await page.click("#results-save-button");await expect(page.locator("#tournament-content")).toContainText("Протокол T3 "+width+"-"+i+" "+run);
  }
  assert.equal((await get("competition_results")).filter(r=>r.event_id===event.id).length,2);
  // Continue the same event through an actual reviewed version, not a separate seeded event.
  const firstProtocol=(await get("competition_results")).find(r=>r.event_id===event.id&&r.title==="Протокол T3 "+width+"-1 "+run);
  assert(firstProtocol?.entries.length===1);
  await hash("#results/"+firstProtocol.id);await expect(page.locator("#protocol-revision-file")).toBeVisible();
  await page.check("#protocol-revision-approval");
  await page.locator("#protocol-revision-file").setInputFiles({name:"tournament-revision.csv",mimeType:"text/csv",buffer:Buffer.from("Место;Участник;Город;Оружие\n2;Учебный участник 1;Томск;Шпага")});
  await expect(page.locator("#protocol-revision-output")).toContainText("Изменения: 1");
  await page.click("#protocol-revision-apply");await expect(page.locator("#results-save-button")).toBeEnabled();await page.click("#results-save-button");
  await expect(page.locator("#results-editor")).toBeHidden();
  const corrected=(await get("competition_results")).find(r=>r.id===firstProtocol.id),version=(await get("competition_result_protocol_versions")).filter(v=>v.result_id===firstProtocol.id);
  assert.equal(corrected.entries[0].id,firstProtocol.entries[0].id);assert.equal(corrected.entries[0].place,2);assert.equal(version.length,1);
  await hash("#news/"+createdNews.id);await expect(page.locator("#news-protocol-warning")).toContainText("Проверьте расхождения");await expect(page.locator("#news-content")).toHaveValue("Синтетический текст");
  await page.click("#cancel-button");await hash("#tournament/"+event.id);await expect(page.locator("#tournament-content")).toContainText(title);
  const newsCard=page.locator("#tournament-content .t3-card").filter({has:page.getByRole("heading",{name:"Новости · 1",exact:true})});
  await expect(newsCard.locator(".t3-row")).toHaveCount(1);
  await expect(newsCard).toContainText("Протокол №");
  await page.locator("#tournament-content").getByRole("link",{name:"+ Новый альбом",exact:true}).click();
  await expect(page.locator("#gallery-album-title")).toHaveValue(title);await expect(page.locator("#gallery-album-event")).toHaveValue(String(event.id));
  await page.fill("#gallery-album-title","Альбом T3 "+width+" "+run);await page.click("#gallery-album-save-button");
  await expect(page.locator("#gallery-selected-title")).toHaveText("Альбом T3 "+width+" "+run);await expect(page.locator("#gallery-upload-button")).toContainText("Альбом T3 "+width+" "+run);
  await page.locator(".t3-album-return").click();await expect(page.locator("#tournament-content")).toContainText("Альбом T3 "+width+" "+run);
  const pcard=page.locator("#tournament-content .t3-card").filter({has:page.locator("h3").filter({hasText:"Партнёры ·"})});
  const initial=(await get("competition_event_partners")).filter(x=>x.partner_id===1).map(x=>x.event_id).sort((a,b)=>a-b);
  await pcard.getByLabel("Привязать существующего партнёра").selectOption("1");
  await pcard.getByRole("button",{name:"Привязать",exact:true}).click();await expect(pcard).toContainText("Учебный партнёр");
  const attached=(await get("competition_event_partners")).filter(x=>x.partner_id===1).map(x=>x.event_id).sort((a,b)=>a-b);
  assert.deepEqual(attached,[...initial,event.id].sort((a,b)=>a-b));
  await pcard.getByRole("button",{name:"Снять связь",exact:true}).click();await expect(pcard).not.toContainText("Единая запись партнёра");
  assert.deepEqual((await get("competition_event_partners")).filter(x=>x.partner_id===1).map(x=>x.event_id).sort((a,b)=>a-b),initial);
  // Direct deep link refreshes current form without a manual global refresh.
  await hash("#calendar/"+event.id);await expect(page.locator("#calendar-title")).toHaveValue(title);await expect(page.locator("#calendar-zone")).toHaveValue("Asia/Tomsk");await expect(time).toHaveValue("10:30");await expect(date).toHaveValue("2026-12-30");
  await page.click("#calendar-cancel-button");await hash("#calendar");await expect(page.locator("#calendar-list")).toBeVisible();await page.selectOption("#calendar-period","all");await page.selectOption("#calendar-season","all");
  await hash("#desk");await expect(page.locator("#desk-content")).toContainText("Черновики");
  await hash("#calendar");await expect(page.locator("#calendar-period")).toHaveValue("all");await expect(page.locator("#calendar-season")).toHaveValue("all");
  await hash("#training");const picker=page.locator("[data-training-date]");await picker.fill("2027-01-04");await picker.dispatchEvent("change");
  await hash("#desk");await expect(page.locator("#desk-title")).toBeVisible();await hash("#training");await expect(picker).toHaveValue("2027-01-04");
  // Search via keyboard from another section, exact record target, no hidden athlete index.
  await page.keyboard.press("Meta+k");await expect(page.locator("#admin-search-dialog")).toBeVisible();await expect(page.locator("#admin-search-input")).toBeFocused();
  await page.locator("#admin-search-input").fill(title);await expect(page.locator("#admin-search-results")).toContainText(title);
  await page.keyboard.press("Enter");await expect(page.locator("#tournament-content")).toContainText(title);
  if(width<500){await expect(page.locator("#admin-current-section")).toHaveText("Материалы турнира");await page.click("#admin-nav-toggle");await expect(page.locator("#admin-nav-toggle")).toHaveAttribute("aria-expanded","true");await page.locator("#admin-sections-nav").getByRole("link",{name:"Рабочий стол",exact:true}).click();await expect(page.locator("#desk-title")).toBeVisible();await expect(page.locator("#admin-nav-toggle")).toHaveAttribute("aria-expanded","false");}
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"horizontal overflow");
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.close();console.log("T3 "+width+"px PASS: new event/copy zone, independent news, two result links deduped, same-event corrected version and news warning, album ID, one partner link, direct routes, filters/week, keyboard search and mobile menu");
 }
}finally{await browser.close();}
