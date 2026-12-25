import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||'playwright/test');
const home='https://training-multi-fixture.invalid',root=new URL('../../',import.meta.url);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try{for(const width of [1440,768,390,320]){
 const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
 await page.clock.setFixedTime(new Date('2026-12-06T17:01:00Z'));const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  window.calls=[];const saved=new Map(),active=new Map();let failed=false;
  const moved={slot_id:'morning-1',original_date:'2026-12-11',status:'moved',moved_date:'2026-12-14',moved_time:'20:00:00',revision:7,reason:'Тестовый перенос'};
  window.SiteAdmin={readLocal:k=>JSON.parse(sessionStorage.getItem(k)),writeLocal:(k,v)=>{v===null?sessionStorage.removeItem(k):sessionStorage.setItem(k,JSON.stringify(v));return true;},registerSection(_,s){window.trainingSection=s;},getUser:()=>({id:'fixture-admin'}),setSectionBusy(){},showMessage(){},getClient:()=>({
    from(table){return {select(){return table==='training_slots'?{data:window.FFTOTraining.regularSlots}:{or:()=>({data:[moved,...[...active].map(([day])=>({slot_id:'morning-2',original_date:day,status:'cancelled',revision:1}))]})};}};},
    rpc(name,args){window.calls.push({name,args});if(name==='training_day_batches')return {data:[...active].map(([day])=>({day,restorable:true,members:[{slot_id:'morning-2',original_date:day}]}))};
      if(name==='change_training')return {data:{revision:8}};
      if(name==='training_day_request_status')return {data:args.p_requests.map(id=>saved.has(id)?{request_id:id,...saved.get(id),saved:true,delivery:'queued'}:{request_id:id,saved:false,delivery:'not_found'})};
      if(name!=='training_day_change')throw Error('Unexpected RPC '+name);
      if(!args.p_request)return {data:{expected:{day:args.p_day,reason:args.p_reason,action:args.p_action,notice_count:1},message:'Тестовое уведомление '+args.p_day,count:2,notice_count:1,restore_before:args.p_day+'T08:00:00',skipped_started:0,skipped_cancelled:1,skipped_moved_out:0}};
      if(args.p_day==='2026-12-08'&&!failed){failed=true;return {error:{code:'40001',message:'Расписание изменилось'}};}
      if(saved.has(args.p_request))return {data:{saved:true,repeated:true}};
      saved.set(args.p_request,{day:args.p_day,action:args.p_action});if(args.p_action==='cancel')active.set(args.p_day,true);else {active.delete(args.p_day);return {error:{message:'Ответ потерян (mock)'}};}return {data:{saved:true,queued:true}};
    }})};
 });
 await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==home)return r.abort();let p=u.pathname;if(p.endsWith('/'))p+='index.html';const ext=p.split('.').at(-1);if(['png','webp'].includes(ext)&&p.startsWith('/images/logo/'))return r.fulfill({body:await readFile(new URL('.'+p,root)),contentType:ext==='png'?'image/png':'image/webp'});if(!['html','js','css'].includes(ext))return r.abort();let body=await readFile(new URL('.'+p,root),'utf8');if(p==='/admin/index.html')body=body.replace(/<script[^>]+src="([^"]+)"[^>]*><\/script>/g,(tag,src)=>/training.*\.js/.test(src)?tag:'');return r.fulfill({body,contentType:{html:'text/html',js:'text/javascript',css:'text/css'}[ext]});});
 await page.goto(home+'/admin/#training');await page.evaluate(async()=>{document.getElementById('dashboard').hidden=false;document.querySelectorAll('[data-admin-section]').forEach(s=>s.hidden=s.dataset.adminSection!=='training');await window.trainingSection.activate();});
 const card=day=>page.locator('[data-training-multi-date="'+day+'"]');const dialog=page.locator('#training-multi-dialog');
 // Original and destination (cross-week): same revision and original identity, conflict preview first.
 const friday=page.locator('.training-day').filter({hasText:'11 декабря'}).last();await friday.getByRole('button',{name:'Изменить перенос'}).click();
 const single=page.locator('#training-dialog');await expect(single.locator('#training-original')).toContainText('11 декабря');await single.getByRole('button',{name:'Назад'}).click();
 await card('2026-12-07').check();await card('2026-12-08').check();await page.getByRole('button',{name:'Следующая неделя'}).click();
 const monday=page.locator('.training-day').filter({hasText:'14 декабря'}).first();await monday.getByRole('button',{name:'Изменить перенос'}).click();await expect(single.locator('#training-original')).toContainText('11 декабря');
 await single.locator('[name=time]').fill('08:30');await expect(single.locator('#training-move-conflict')).toContainText('Пересечение');await expect(single.locator('#training-submit')).toBeDisabled();
 await single.locator('[name=time]').fill('20:30');await expect(single.locator('#training-move-conflict')).toContainText('Пересечений');await single.locator('#training-submit').click();await expect(single).toBeHidden();
 const move=await page.evaluate(()=>window.calls.find(x=>x.name==='change_training').args);assert.equal(move.p_original_date,'2026-12-11');assert.equal(move.p_revision,7);
 await card('2026-12-14').check();await expect(page.locator('#training-multi-selected')).toContainText('Выбрано дат: 3');await page.locator('#training-multi-open').click();
 await expect(dialog.locator('[data-multi-submit]')).toBeDisabled();await dialog.locator('[data-multi-preview]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Готово: 3');await expect(dialog.locator('[data-multi-submit]')).toHaveText('Подтвердить: 3 даты · 3 уведомления');
 assert(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));if(process.env.T6_SCREENSHOTS)await page.screenshot({path:`${process.env.T6_SCREENSHOTS}/t6-preview-${width}.png`});await dialog.locator('[data-multi-submit]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Сохранено: 2');await expect(dialog.locator('[data-multi-day="2026-12-08"]')).toContainText('Конфликт');
 await dialog.locator('[data-multi-preview]').click();await expect(dialog.locator('[data-multi-submit]')).toHaveText('Подтвердить: 1 дата · 1 уведомление');await dialog.locator('[data-multi-submit]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Сохранено: 3');
 const calls=await page.evaluate(()=>window.calls.filter(x=>x.name==='training_day_change'&&x.args.p_request).map(x=>x.args));assert.equal(calls.length,4);assert.equal(calls.filter(x=>x.p_day==='2026-12-07').length,1);assert.equal(calls.filter(x=>x.p_day==='2026-12-14').length,1);const retried=calls.filter(x=>x.p_day==='2026-12-08');assert.equal(retried[0].p_request,retried[1].p_request);assert(calls.every(x=>x.p_reason===null));
 await expect(dialog.locator('[data-multi-day="2026-12-08"]')).toContainText('В очереди MAX');await dialog.locator('[data-multi-status]').click();await dialog.locator('[data-multi-close]').click();await page.locator('#training-multi-clear').click();
 await card('2026-12-14').locator('..').click();await expect(card('2026-12-14')).toBeChecked();await page.locator('#training-multi-open').click();await dialog.locator('[data-multi-preview]').click();await expect(dialog.locator('[data-multi-day="2026-12-14"]')).toContainText('Восстановление');await dialog.locator('[data-multi-submit]').click();await expect(dialog.locator('[data-multi-summary]')).toContainText('Сохранено: 1');
 await expect(dialog.locator('[data-multi-day="2026-12-14"]')).toContainText('В очереди MAX');
 assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.name==='training_day_change'&&x.args.p_request&&x.args.p_action==='restore').length),1);
 if(process.env.T6_SCREENSHOTS)await page.screenshot({path:`${process.env.T6_SCREENSHOTS}/t6-${width}.png`});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);console.log(`PASS T6 ${width}: two-date transfer, overlap, cross-week selection, optional reason, partial failure, stable ID, restoration; mock only`);await page.close();
}}finally{await browser.close();}
