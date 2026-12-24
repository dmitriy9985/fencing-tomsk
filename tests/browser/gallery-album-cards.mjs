// Read-only visual regression: live public baseline vs isolated localhost preview.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve, extname, sep } from 'node:path';
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const local=new URL(process.env.SITE_URL??'http://127.0.0.1:8883/');
assert.equal(local.hostname,'127.0.0.1');
const preview=process.env.PREVIEW_DIR?resolve(process.env.PREVIEW_DIR):null;
const output=process.env.GALLERY_SCREENSHOTS;
if(output) await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
async function snapshot(page,width,label){
  const list=page.locator('.gallery-album-list'); await list.waitFor();
  const cards=list.locator('.gallery-album-card');
  assert.equal(await cards.count(),6);
  await cards.locator('img').evaluateAll(async imgs=>{for(const img of imgs){img.loading='eager';await img.decode();}});
  const data=await list.evaluate(el=>({columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,width:el.clientWidth,top:el.getBoundingClientRect().top,heroBottom:document.querySelector('.page-hero').getBoundingClientRect().bottom,overflow:document.documentElement.scrollWidth>innerWidth+1,cards:[...el.children].map(c=>{const i=c.querySelector('img'),r=i.getBoundingClientRect();return {href:c.getAttribute('href'),text:c.innerText,src:i.currentSrc.replace(location.origin,'https://fencing-tomsk.ru'),natural:[i.naturalWidth,i.naturalHeight],width:r.width,height:r.height,fit:getComputedStyle(i).objectFit};})}));
  assert(!data.overflow); assert(data.cards.every(c=>c.natural[0]>0&&c.natural[1]>0));
  if(output&&(width===1440||width===390))await page.screenshot({path:join(output,`${label}-${width}.png`),fullPage:width===1440,animations:'disabled'});
  console.log(label,width,JSON.stringify({columns:data.columns,width:data.width,gap:Math.round(data.top-data.heroBottom),covers:data.cards.map(c=>[c.natural,c.fit,Math.round(c.width),Math.round(c.height)])}));
  return data;
}
async function detail(page){
  await page.locator('.gallery-album-card[href="#album-7"]').click();
  const album=page.locator('#album-7'); await album.waitFor({state:'visible'});
  const grid=album.locator('.gallery-grid[data-justified="true"]');await grid.waitFor();
  const images=grid.locator('.gallery-photo img'); const count=await images.count();
  await images.evaluateAll(async imgs=>{for(const img of imgs){img.loading='eager';await img.decode();}});
  await page.waitForTimeout(500);
  const data=await grid.evaluate(g=>({width:g.clientWidth,height:g.clientHeight,images:[...g.querySelectorAll('.gallery-photo')].map(p=>{const i=p.querySelector('img');return [p.style.left,p.style.top,p.style.width,p.style.height,i.src.replace(location.origin,'https://fencing-tomsk.ru'),i.naturalWidth,i.naturalHeight,getComputedStyle(i).objectFit];})}));
  assert.equal(data.images.length,count); assert(data.images.every(i=>i[7]==='contain'));
  assert.equal(await album.locator('.event-partners a').getAttribute('href'),'https://hisstorytomsk.ru/');
  await grid.locator('.gallery-photo-frame').first().click();await page.locator('#gallery-viewer[open]').waitFor();
  assert.equal(await page.locator('#gallery-viewer-position').innerText(),`1 / ${count}`);
  await page.locator('#gallery-viewer [data-gallery-step="1"]').click();assert.equal(await page.locator('#gallery-viewer-position').innerText(),`2 / ${count}`);
  await page.locator('#gallery-viewer-close').click();await page.locator('#gallery-viewer[open]').waitFor({state:'hidden'});
  await album.locator('a[href="#albums"]').click();await page.locator('.gallery-album-list').waitFor({state:'visible'});
  return data;
}
try{
  for(const width of (process.env.WIDTHS??'1440,1024,768,390,320').split(',').map(Number)){
    const data={};
    for(const [label,base] of [['before',new URL('https://fencing-tomsk.ru/')],['after',local]]){
      const context=await browser.newContext({viewport:{width,height:width>=1000?1000:1100},isMobile:width<500,hasTouch:width<500,reducedMotion:'reduce'});
      const page=await context.newPage();
      await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());assert(['GET','HEAD','OPTIONS'].includes(req.method()));if(preview&&u.origin===local.origin){const p=resolve(preview,'.'+decodeURIComponent(u.pathname)+(u.pathname.endsWith('/')?'index.html':''));assert(p.startsWith(preview+sep));const type=({'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg'})[extname(p)];return route.fulfill({path:p,...(type?{contentType:type}:{})});}if([base.hostname,'fencing-tomsk.ru','niyxpscxjqundylwzycv.supabase.co','cdn.jsdelivr.net'].includes(u.hostname))return route.continue();return route.abort();});
      await page.goto(new URL('/gallery/',base).href,{waitUntil:'domcontentloaded'});
      data[label]=await snapshot(page,width,label);
      if(width===1440||width===390)data[label].detail=await detail(page);
      await context.close();
    }
    const {before,after}=data;
    assert.equal(after.columns,width>980?3:width>680?2:1);
    assert.equal(after.width,before.width);
    assert.deepEqual(after.cards.map(({href,text,src,natural})=>({href,text,src,natural})),before.cards.map(({href,text,src,natural})=>({href,text,src,natural})));
    assert(after.cards.every(c=>c.fit==='contain'));
    if(width>980)assert(after.cards[0].width>=before.cards[0].width-1&&after.cards[0].height>before.cards[0].height);
    if(before.columns===4)assert(after.cards[0].width>before.cards[0].width);
    if(width>680)assert(after.top-after.heroBottom<before.top-before.heroBottom);
    else{assert.equal(after.cards[0].width,before.cards[0].width);assert.equal(after.cards[0].height,before.cards[0].height);assert.equal(after.top-after.heroBottom,before.top-before.heroBottom);}
    if(after.detail)assert.deepEqual(after.detail,before.detail,'album detail geometry and image order are unchanged');
    console.log('PASS',width,'all real covers, layout, unchanged mobile/internal gallery');
  }
}finally{await browser.close();}
