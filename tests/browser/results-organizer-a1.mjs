/* Run against the local PGlite fixture server only. No production, no live credentials. */
import assert from 'node:assert/strict';
const {chromium,expect}=await import(process.env.PLAYWRIGHT_TEST_MODULE||'playwright/test');
const origin=process.env.A1_FIXTURE_URL||'http://127.0.0.1:8884';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try {
 for(const width of [1440,768,390,320]){
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
  const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==origin){external.push(route.request().url());return route.abort();}return route.continue();});
  page.on('dialog',d=>d.accept());
  await page.goto(origin+'/admin/#results');
  await expect(page.locator('#results-list')).toContainText('Архивный тестовый протокол');
  const add=page.locator('#results-add-button'), scope=page.locator('#results-scope'),event=page.locator('#results-event'),save=page.locator('#results-save-button'),count=page.locator('#results-scope-count'),confirm=page.locator('#results-scope-confirm');
  await page.locator('#results-list article').filter({hasText:'Тестовый выезд'}).getByRole('button',{name:'Изменить'}).click();
  await event.selectOption('103');await expect(count).toContainText('Сохранение заблокировано');await expect(save).toBeDisabled();await page.click('#results-cancel-button');
  await page.locator('#results-list article').filter({hasText:'Архивный тестовый протокол'}).getByRole('button',{name:'В черновик'}).click();
  await expect(page.locator('#results-scope-archive-list')).toContainText('публичных 3 → 0');await expect(save).toBeDisabled();await page.click('#results-cancel-button');
  await add.click();await expect(scope).toHaveValue('');await expect(save).toBeDisabled();
  await page.fill('#results-title','Локальный тест A1');await page.fill('#results-city','Томск');await expect(scope).toHaveValue('');
  await event.selectOption('102');await expect(scope).toHaveValue('away');await expect(scope).toBeDisabled();await expect(page.locator('#results-scope-source')).toContainText('Тип подтверждён');
  await event.selectOption('103');await expect(scope).toHaveValue('ffto');await expect(scope).toBeDisabled();
  await event.selectOption('');await expect(scope).toHaveValue('');await expect(scope).toBeEnabled();await expect(save).toBeDisabled();
  await page.click('#results-cancel-button');await add.click();await expect(scope).toHaveValue('');await expect(save).toBeDisabled();
  await page.fill('#results-title','Локальный тест A1');await event.selectOption('101');await expect(scope).toHaveValue('');await scope.selectOption('away');
  await page.locator('#results-import-file').setInputFiles({name:'test-a1.csv',mimeType:'text/csv',buffer:Buffer.from('Место;Участник;Город / регион\n3;Тестовый новый А;Томск\n3;Тестовый новый Б;Томская область\n8;Тестовый новый В;Томск / Омск\n9;Тестовый новый Г;Омск\n')});
  await expect(page.locator('#results-import-output')).toContainText('видны: 2');await page.click('#results-import-apply');
  await page.locator('#results-published').check();await expect(count).toContainText('Всего: 4. Публичных: 2. Скрытых: 2.');
  await expect(page.locator('#results-scope-archive-list')).toContainText('публичных 3 → 2');await expect(page.locator('#results-scope-archive-list')).toContainText('публичных 1 → 0');
  await expect(save).toBeDisabled();await page.locator('#results-scope-reasons summary').click();await expect(page.locator('#results-scope-row-list')).toContainText('Смешанное происхождение');await expect(page.locator('#results-scope-row-list')).toContainText('Другой регион');
  await confirm.check();await expect(save).toBeEnabled();
  await page.fill('#results-title','Локальный тест A1 изменён');await expect(confirm).not.toBeChecked();await expect(save).toBeDisabled();await expect(count).toContainText('Всего: 4. Публичных: 2. Скрытых: 2.');
  await confirm.check();await expect(save).toBeEnabled();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
  if(process.env.A1_SCREENSHOTS){await page.locator('#results-scope-preview').scrollIntoViewIfNeeded();await page.screenshot({path:`${process.env.A1_SCREENSHOTS}/a1-${width}.png`});}
  if(width===320){await save.click();await expect(page.locator('#results-editor')).toBeHidden();await expect(page.locator('#results-list')).toContainText('Локальный тест A1 изменён');await add.click();await event.selectOption('101');await expect(scope).toHaveValue('away');await expect(scope).toBeDisabled();await page.click('#results-cancel-button');}
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(`PASS A1 ${width}: reset, inherited and explicit scope, 4 rows, archive impacts, stale confirmation, ${width===320?'atomic local save + inheritance':'no write'}`);await page.close();
 }
}finally{await browser.close();}
