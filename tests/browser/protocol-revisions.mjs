import assert from "node:assert/strict";
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||"playwright/test");
const origin=process.env.T4_FIXTURE_URL||"http://127.0.0.1:8890";
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{
 for(const width of [1440,768,390,320]){
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
  const errors=[],external=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.accept());
  await page.route("**/*",r=>{if(new URL(r.request().url()).origin!==origin){external.push(r.request().url());return r.abort()}return r.continue()});
  const get=table=>page.evaluate(async t=>(await(await fetch("/api/fixture?table="+t)).json()).data,table);
  const title="Синтетический A4 "+width+" "+Date.now();
  await page.goto(origin+"/admin/#results/new?event=103");await expect(page.locator("#results-title")).toBeVisible();
  await page.fill("#results-title",title);await page.fill("#results-date","2026-12-22");await page.selectOption("#results-news",String((await get("news")).find(x=>x.title==="Учебная новость").id));
  if(width===320){
    await page.locator("#results-import-file").setInputFiles({name:"synthetic.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n% synthetic")});
    await expect(page.locator("#results-import-pdf-fields")).toBeVisible();await page.check("#results-import-pdf-approval");
    await page.fill("#results-import-pdf-text","--- PAGE 1 ---\nМесто\tУчастник\tГород\tОружие\n3\tУчебный А\tТомск\tШпага\n3\tУчебный Б\tТомск\tШпага\n8\tОтсутствующий\tТомск\tШпага");
    await page.click("#results-import-pdf-check");await expect(page.locator("#results-import-output")).toContainText("Готово к добавлению: 3");await page.click("#results-import-apply");
  }else for(const [name,place] of [["Учебный А",3],["Учебный Б",3],["Отсутствующий",8]]){
   await page.click("#results-add-entry");await page.locator('[data-entry-field="participant_name"]').last().fill(name);
   await page.locator('[data-entry-field="participant_city"]').last().fill("Томск");await page.locator('[data-entry-field="place"]').last().fill(String(place));
  }
  await expect(page.locator("#results-save-button")).toBeEnabled();await page.click("#results-save-button");await expect(page.locator("#tournament-content")).toContainText(title);
  const old=(await get("competition_results")).find(x=>x.title===title);assert.equal(old.entries.length,3);
  await page.evaluate(id=>location.hash="#results/"+id,old.id);
  await expect(page.locator("#protocol-revision-file")).toBeVisible();await expect(page.locator("#protocol-revision-history")).toContainText("Истории");
  const csv=Buffer.from("Место;Участник;Город;Оружие\n2;Учебный А;Томск;Шпага\n3;Учебный Б;Томск;Шпага");
  await page.check("#protocol-revision-approval");
  await page.locator("#protocol-revision-file").setInputFiles({name:"synthetic.csv",mimeType:"text/csv",buffer:csv});
  await expect(page.locator("#protocol-revision-output")).toContainText("Изменения: 1");await expect(page.locator("#protocol-revision-output")).toContainText("сохранены: 1");
  assert.equal((await get("competition_result_protocol_versions")).filter(v=>v.result_id===old.id).length,0);
  await page.click("#protocol-revision-apply");await expect(page.locator("#results-save-button")).toBeEnabled();await page.click("#results-save-button");
  await expect(page.locator("#results-editor")).toBeHidden();
  const current=(await get("competition_results")).find(r=>r.id===old.id),versions=(await get("competition_result_protocol_versions")).filter(v=>v.result_id===old.id);
  assert.equal(versions.length,1);assert.equal(current.entries.length,3);assert.deepEqual(current.entries.map(r=>r.id),old.entries.map(r=>r.id));assert.deepEqual(current.entries.map(r=>r.place),[2,3,8]);
  await page.evaluate(id=>location.hash="#desk",old.id);await expect(page.locator("#desk-title")).toBeVisible();await page.evaluate(id=>location.hash="#results/"+id,old.id);await expect(page.locator("#protocol-revision-history")).toContainText("Версия 1");
  await page.check("#protocol-revision-approval");await page.locator("#protocol-revision-file").setInputFiles({name:"synthetic.csv",mimeType:"text/csv",buffer:csv});await expect(page.locator("#protocol-revision-output")).toContainText("0 изменений");
  if(width===1440){
   await page.check("#protocol-revision-approval");
   // PDF bytes remain local; extracted text must be reviewed explicitly.
   const pdf=Buffer.from("%PDF-1.4\n% synthetic fixture; native extraction covered separately\n");
   await page.locator("#protocol-revision-file").setInputFiles({name:"synthetic.pdf",mimeType:"application/pdf",buffer:pdf});
   await expect(page.locator("#protocol-pdf-fields")).toBeVisible();
   await page.fill("#protocol-pdf-text","Неоднозначный текст");await page.click("#protocol-revision-check");
   await expect(page.locator("#protocol-revision-output")).toContainText("неоднозначный");
   await expect(page.locator("#protocol-revision-apply")).toBeHidden();
   await page.fill("#protocol-pdf-text","--- PAGE 2 ---\nМесто\tУчастник\tГород\tОружие\n3\tУчебный А\tОмск\tШпага\n3\tУчебный Б\tТомск\tШпага");
   await page.click("#protocol-revision-check");await expect(page.locator("#protocol-revision-output")).toContainText("Спорные: 1");
   await page.locator(".protocol-diff select").selectOption(String(current.entries[0].id));
   await expect(page.locator("#protocol-revision-output")).toContainText("Изменения: 1");await page.click("#protocol-revision-apply");await expect(page.locator("#results-save-button")).toBeEnabled();
   await page.click("#results-save-button");await expect(page.locator("#results-editor")).toBeHidden();
   const second=(await get("competition_result_protocol_versions")).filter(v=>v.result_id===old.id).find(v=>v.version_no===2);assert.equal(second.source_format,"pdf");assert.equal(second.provenance[0].page,2);assert.equal(second.provenance[0].manual,true);
  }else await page.click("#results-close-button");
  await page.evaluate(id=>location.hash="#news/"+id,old.news_id);await expect(page.locator("#news-protocol-warning")).toContainText("Проверьте расхождения");
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log("T4 "+width+" PASS one replacement, absent kept, duplicate file zero, immutable history, news warning, no outbound");
  await page.close();
 }
}finally{await browser.close();}
