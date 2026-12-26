/* Final owner feedback: actual local HTTP/PGlite, synthetic only. */
import assert from "node:assert/strict";
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||"playwright/test");
const origin=process.env.T3_FIXTURE_URL||"http://127.0.0.1:8885";
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
 for(const width of [1440,768,390,320]){
  const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<500,isMobile:width<500});
  const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{if(new URL(r.request().url()).origin!==origin){external.push(r.request().url());return r.abort()}return r.continue()});
  const read=table=>page.evaluate(async table=>(await(await fetch("/api/fixture?table="+table)).json()).data,table);
  const snapshot=async()=>Object.fromEntries(await Promise.all(["competition_events","competition_results","competition_event_news","news","gallery_albums","gallery_photos","competition_event_partners","competition_partners"].map(async k=>[k,await read(k)])));
  const mark=kind=>page.locator(`[data-material-requirement="${kind}"]`);
  const eventTitle="Тестовый турнир — подтверждённый ФФТО";
  await page.goto(origin+"/admin/#tournament/103");await expect(page.locator("#tournament-content")).toContainText(eventTitle);await expect(mark("news")).toHaveText("Отметить необязательными");await expect(mark("album")).toHaveText("Отметить необязательными");
  const before=await snapshot(),otherBefore=(await read("competition_event_material_requirements")).filter(x=>x.event_id!==103);
  assert.equal(await page.locator("#tournament-content a.button").first().evaluate(x=>getComputedStyle(x).textDecorationLine),"none");
  const fault=await page.evaluate(async()=>await(await fetch("/api/fault",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:"lost-requirement"})})).json());assert.equal(fault.ok,true);
  await mark("news").click();await expect(mark("news")).toHaveText("Проверить сохранение отметки");
  const uncertain=(await read("competition_event_material_requirements")).find(x=>x.event_id===103);assert.equal(uncertain.news_optional,true);assert.equal(uncertain.album_optional,false);
  await page.reload();await expect(mark("news")).toHaveText("Проверить сохранение отметки");await mark("news").click();await expect(mark("news")).toHaveText("Сделать обязательными");
  assert.deepEqual((await read("competition_event_material_requirements")).find(x=>x.event_id===103),uncertain);
  await mark("album").click();await expect(mark("album")).toHaveText("Сделать обязательными");await expect(mark("news")).toHaveText("Сделать обязательными");
  const other=await browser.newPage();await other.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await other.goto(origin+"/admin/#tournament/103");await expect(other.locator('[data-material-requirement="news"]')).toHaveText("Сделать обязательными");await expect(other.locator('[data-material-requirement="album"]')).toHaveText("Сделать обязательными");await other.close();
  await page.evaluate(()=>location.hash="#desk");await expect(page.locator("#desk-content")).toContainText("Незавершённые задачи");
  const taskCard=page.locator("#desk-content .t3-card").filter({has:page.getByRole("heading",{name:"Незавершённые задачи · проверить комплект"})});await expect(taskCard).not.toContainText(eventTitle);
  await page.evaluate(()=>location.hash="#tournament/103");await expect(mark("news")).toHaveText("Сделать обязательными");await mark("news").click();await expect(mark("news")).toHaveText("Отметить необязательными");await expect(mark("album")).toHaveText("Сделать обязательными");
  await page.evaluate(()=>location.hash="#desk");await expect(taskCard).toContainText(eventTitle);const row=taskCard.locator(".t3-row").filter({hasText:eventTitle});await expect(row).toContainText("нет опубликованной новости");await expect(row).not.toContainText("нет опубликованного альбома");
  await page.evaluate(()=>location.hash="#tournament/103");await expect(mark("album")).toHaveText("Сделать обязательными");await mark("album").click();await expect(mark("album")).toHaveText("Отметить необязательными");
  assert.deepEqual(await snapshot(),before);assert.deepEqual((await read("competition_event_material_requirements")).filter(x=>x.event_id!==103),otherBefore);
  await page.keyboard.press("Meta+k");await expect(page.locator("#admin-search-dialog")).toBeVisible();const input=page.locator("#admin-search-input");
  for(const [query,title] of [["календарь 2026-12-22",eventTitle],["протокол 2026-12-21","Тестовый выезд"],["новость статья","Учебная новость"],["альбом фото","Учебный альбом А"],["партнер логотип","Учебный партнёр"]]){await input.fill(query);const result=page.locator(".t3-search-result").filter({hasText:title});await expect(result).toBeVisible();const desc=await result.locator("small").textContent();assert(!/\d{4}-\d{2}-\d{2}|турнир соревнование|протокол результат|новость статья|альбом фото|партнер логотип/.test(desc),desc);const dates=desc.match(/\d{2}\.\d{2}\.\d{4}/g)||[];assert.equal(new Set(dates).size,dates.length,desc);}
  await page.keyboard.press("Escape");assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await page.close();console.log(`Acceptance ${width}px PASS: button style, five search types/aliases, independent optional flags, lost receipt+reload, second context, desk completeness, unchanged legacy snapshot`);
 }
}finally{await browser.close();}
