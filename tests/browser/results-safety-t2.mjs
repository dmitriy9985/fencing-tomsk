/* T2 result editor through real local exact SQL fixture. No production network. */
import assert from "node:assert/strict";
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||"playwright/test");
const origin=process.env.T2_FIXTURE_URL||"http://127.0.0.1:8886";
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
 for(const width of [1440,768,390,320]){
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
  const errors=[],external=[],dialogs=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{if(new URL(r.request().url()).origin!==origin){external.push(r.request().url());return r.abort()}return r.continue();});
  page.on("dialog",d=>{dialogs.push(d.message());d.accept();});
  const title="T2 test "+width;
  await page.goto(origin+"/admin/#results");await expect(page.locator("#results-list")).toContainText("Тестовый выезд");
  const add=page.locator("#results-add-button"), format=page.locator('[data-entry-field="competition_format"]'),members=page.locator('[data-entry-field="team_members"]');
  const save=page.locator("#results-save-button"),scope=page.locator("#results-scope"),confirm=page.locator("#results-scope-confirm");
  await add.click();await page.fill("#results-title",title);await page.selectOption("#results-event","102");
  await expect(scope).toHaveValue("away");await page.click("#results-add-entry");
  await page.locator('[data-entry-field="participant_name"]').fill("Тестовая команда");
  await page.locator('[data-entry-field="participant_city"]').fill("Томск");
  await format.selectOption("team");await members.fill("Member A\nMember B");
  await format.selectOption("individual");await expect(members).toBeHidden();await expect(page.locator(".result-entry-editor")).toContainText("Состав сохранён");
  await format.selectOption("team");await expect(members).toHaveValue("Member A\nMember B");
  await format.selectOption("individual");await format.selectOption("team");await expect(members).toHaveValue("Member A\nMember B");
  assert.equal(dialogs.length,0);
  await page.locator("#results-import-file").setInputFiles({name:"fixture.csv",mimeType:"text/csv",buffer:Buffer.from("Место;Участник;Город / регион\n3;Второй тестовый участник;Томская область\n")});
  await expect(page.locator("#results-import-output")).toContainText("Готово к добавлению: 1");
  await page.click("#results-cancel-button");
  await add.click();await page.getByRole("button",{name:"Восстановить",exact:true}).click();
  await expect(page.locator("#results-title")).toHaveValue(title);await expect(members).toHaveValue("Member A\nMember B");
  await expect(page.locator("#results-import-output")).toContainText("Готово к добавлению: 1");
  await page.click("#results-import-apply");await expect(page.locator(".result-entry-editor")).toHaveCount(2);
  await page.reload();await expect(page.locator("#results-list")).toContainText("Тестовый выезд");
  await add.click();await page.getByRole("button",{name:"Восстановить",exact:true}).click();
  await expect(page.locator("#results-title")).toHaveValue(title);await expect(members.first()).toHaveValue("Member A\nMember B");
  await expect(page.locator(".result-entry-editor")).toHaveCount(2);await expect(confirm).not.toBeChecked();
  await expect(save).toBeEnabled();
  // A successful server commit with a lost response must be replayed, not duplicated.
  await page.evaluate(async()=>{const r=await fetch("/api/fault",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:"lost-result"})});if(!r.ok)throw Error("test fault unavailable")});
  await save.click();await expect(page.locator("#message")).toContainText("ответ потерян");
  await expect(page.locator("#results-editor")).toBeVisible();
  const saved=()=>page.evaluate(async title=>((await(await fetch("/api/fixture?table=competition_results")).json()).data).filter(x=>x.title===title),title);
  assert.equal((await saved()).length,1);
  await expect(save).toBeEnabled();await save.click();
  await expect(page.locator("#results-editor")).toBeHidden();
  const records=await saved();assert.equal(records.length,1);assert.equal(records[0].entries.length,2);
  assert.deepEqual(records[0].entries[0].team_members,["Member A","Member B"]);assert.equal(records[0].result_scope,"away");
  // Separate contexts, two snapshots; local editor must retain data and show server.
  const second=await browser.newPage({viewport:{width:1440,height:900}});
  try{
   await second.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   await second.goto(origin+"/admin/#results");
   const row=p=>p.locator("#results-list article").filter({hasText:title});
   await row(page).getByRole("button",{name:"Изменить",exact:true}).click();
   await row(second).getByRole("button",{name:"Изменить",exact:true}).click();
   await page.locator("#results-title").fill(title+" local");
   await second.locator("#results-title").fill(title+" server");
   await expect(second.locator("#results-save-button")).toBeEnabled();await second.locator("#results-save-button").click();
   await expect(second.locator("#results-editor")).toBeHidden();
   await expect(save).toBeEnabled();await save.click();
   await expect(page.locator(".t2-conflict")).toContainText(title+" server");
   await expect(page.locator(".t2-conflict")).toContainText(title+" local");
   assert.equal(await page.locator("#results-title").inputValue(),title+" local");
   await expect(members.first()).toHaveValue("Member A\nMember B");
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }finally{await second.close();}
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log("T2 results "+width+"px PASS: format x2, pending import, draft restore/reload, exact receipt retry, two-client CAS and no duplicate");
  await page.close();
 }
}finally{await browser.close();}
