/* Owner acceptance: repeat click toggles one date, retains cross-week choices and pre-write UUIDs. */
import assert from 'node:assert/strict';
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||'playwright/test');
const origin=process.env.A8_FIXTURE_URL||'http://127.0.0.1:8885';assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{for(const width of [1440,768,390,320]){
 const p=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});const writes=[],external=[],errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>{if(new URL(r.request().url()).origin!==origin){external.push(r.request().url());return r.abort();}if(r.request().method()==='POST'&&r.request().url().endsWith('/api/rpc')){const b=r.request().postDataJSON();if(b.name==='training_day_change'&&b.args.p_request)writes.push(b.args);}return r.continue();});
 await p.goto(origin+'/admin/#training');const choices=p.locator('[data-training-multi-date]');await expect(p.locator('[data-training-date]')).toBeVisible();
 for(let i=0;i<6;i++){await p.getByRole('button',{name:'Следующая неделя'}).click();await expect(choices.first()).toBeVisible();}
 const a=await choices.nth(0).getAttribute('data-training-multi-date'),b=await choices.nth(1).getAttribute('data-training-multi-date');const box=d=>p.locator(`[data-training-multi-date="${d}"]`),label=d=>box(d).locator('..');const count=p.locator('#training-multi-selected');
 await label(a).click();await expect(box(a)).toBeChecked();await label(b).click();await expect(count).toContainText('Выбрано дат: 2');await label(a).click();await expect(box(a)).not.toBeChecked();await expect(box(b)).toBeChecked();await expect(count).toContainText('Выбрано дат: 1');await label(a).click();
 await p.getByRole('button',{name:'Следующая неделя'}).click();await expect(choices.first()).toBeVisible();const c=await choices.nth(0).getAttribute('data-training-multi-date');await label(c).click();await expect(count).toContainText('Выбрано дат: 3');await p.getByRole('button',{name:'Предыдущая неделя'}).click();await expect(box(a)).toBeChecked();await expect(box(b)).toBeChecked();
 await p.locator('#training-multi-open').click();const dlg=p.locator('#training-multi-dialog');await dlg.locator('[data-multi-preview]').click();await expect(dlg.locator('[data-multi-summary]')).toContainText('Готово: 3');
 const before=await p.evaluate(()=>SiteAdmin.readLocal('training:multi-day-v1').items);await dlg.locator('[data-multi-close]').click();
 // This is the precise former bug: operation exists after preview but nothing has been sent.
 await label(b).click();await expect(box(b)).not.toBeChecked();await expect(box(a)).toBeChecked();await expect(count).toContainText('Выбрано дат: 2');
 await p.getByRole('button',{name:'Следующая неделя'}).click();await expect(box(c)).toBeChecked();const after=await p.evaluate(()=>SiteAdmin.readLocal('training:multi-day-v1').items);assert.deepEqual(after.map(x=>[x.day,x.request]),before.filter(x=>x.day!==b).map(x=>[x.day,x.request]));
 await p.locator('#training-multi-open').click();await expect(dlg.locator('[data-multi-day]')).toHaveCount(2);await expect(dlg.locator(`[data-multi-day="${b}"]`)).toHaveCount(0);await expect(dlg.locator(`[data-multi-day="${a}"]`)).toHaveCount(1);await expect(dlg.locator(`[data-multi-day="${c}"]`)).toHaveCount(1);
 await dlg.locator('[data-multi-close]').click();await p.locator('#training-multi-clear').click();await expect(count).toHaveText('Даты не выбраны.');assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));console.log(`PASS A8 date toggle ${width}: repeated click, cross-week persistence, after preview close, retained UUIDs and zero writes`);await p.close();
}}finally{await browser.close();}
