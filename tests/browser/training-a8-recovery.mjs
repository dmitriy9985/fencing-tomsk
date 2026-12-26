/* Actual disposable local PGlite RPC, never a production endpoint. */
import assert from 'node:assert/strict';
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||'playwright/test');
const origin=process.env.A8_FIXTURE_URL||'http://127.0.0.1:8887';assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{for(const [i,width] of [1440,768,390,320].entries()){
 const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
 const errors=[],external=[],writes=[];let fail=false,dropStatus=false;
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==origin){external.push(u.origin);return r.abort();}
   if(u.pathname==='/api/rpc'&&r.request().method()==='POST'){
     const {name,args}=r.request().postDataJSON();
     if(name==='training_day_change'&&args.p_request){writes.push(args);if(fail&&writes.length===1){const res=await r.fetch();assert.equal((await res.json()).data.saved,true);return r.abort();}if(fail&&writes.length===2)return r.fulfill({json:{data:null,error:{code:'40001',message:'Синтетический конфликт'}}});}
     if(name==='training_day_request_status'&&dropStatus)return r.fulfill({json:{data:null,error:{message:'Offline status mock'}}});
   }return r.continue();});
 await page.goto(origin+'/admin/#results');await expect(page.locator('#results-list')).toContainText('Архивный тестовый протокол');await page.locator('#results-add-button').click();
 const help=page.locator('#results-scope-help');await expect(help).toBeVisible();assert.equal(await help.getAttribute('open'),null);await help.locator('summary').click();await expect(help.locator('p')).toBeVisible();await expect(help.locator('p')).toContainText('Место проведения не определяет организатора');await expect(page.locator('#results-save-button')).toBeDisabled();await page.locator('#results-cancel-button').click();
 await page.goto(origin+'/admin/#training');await expect(page.locator('[data-training-list] .training-day').first()).toBeVisible();
 for(let j=0;j<=i;j++){await page.getByRole('button',{name:'Следующая неделя'}).click();await expect(page.locator('[data-training-multi-date]').first()).toBeVisible();}
 const choices=page.locator('[data-training-multi-date]');assert(await choices.count()>=3);const days=[];for(let j=0;j<3;j++){days.push(await choices.nth(j).getAttribute('data-training-multi-date'));await choices.nth(j).check();}
 await page.locator('#training-multi-open').click();const dialog=page.locator('#training-multi-dialog');await dialog.locator('[name=reason]').fill('Синтетическая причина, не сохранять локально');await dialog.locator('[data-multi-preview]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Готово: 3');await expect(dialog.locator('[data-multi-submit]')).toBeEnabled();
 // Storage failure must stop a write before it reaches the SQL RPC.
 if(width===1440){await page.evaluate(()=>{window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(String(k).endsWith('training:multi-day-v1'))throw Error('fixture quota');return window.originalSetItem.call(this,k,v);};});await dialog.locator('[data-multi-submit]').click();await expect(dialog.locator('[data-multi-error]')).toContainText('Следующий запрос не отправлен');await expect(dialog.locator('[data-multi-submit]')).toBeEnabled();assert.equal(writes.length,0);await page.evaluate(()=>{Storage.prototype.setItem=window.originalSetItem;});}
 fail=true;dropStatus=true;await dialog.locator('[data-multi-submit]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Сохранено: 1');await expect(dialog.locator('[data-multi-close]')).toBeEnabled();assert.equal(writes.length,3);
 const journal=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('ffto-admin-t2:00000000-0000-4000-8000-000000000001:training:multi-day-v1')));assert.equal(journal.items.length,3);assert(!JSON.stringify(journal).includes('Синтетическая'));assert(!JSON.stringify(journal).includes('expected'));
 await dialog.locator('[data-multi-close]').click();await expect(page.locator('#training-multi-clear')).toBeDisabled();await expect(page.locator('[data-training-multi-date]').first()).toBeDisabled();fail=false;dropStatus=false;await page.reload();await expect(page.locator('#training-multi-open')).toBeEnabled();await page.locator('#training-multi-open').click();await expect(dialog.locator('[data-multi-submit]')).toBeDisabled();await dialog.locator('[data-multi-status]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Сохранено: 2');
 await dialog.locator('[name=reason]').fill('Синтетическая причина повторной проверки');await dialog.locator('[data-multi-preview]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Готово: 1');await dialog.locator('[data-multi-submit]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Сохранено: 3');assert.equal(writes.length,4);assert.equal(writes[1].p_request,writes[3].p_request);assert.equal(writes[1].p_day,writes[3].p_day);assert(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(`PASS A1 condensed help + A8 recovery ${width}: partial, committed lost reply, reload, no re-send, stable key, reason not stored`);await page.close();
}}finally{await browser.close();}
