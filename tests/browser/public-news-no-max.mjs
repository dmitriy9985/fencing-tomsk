/* Actual public artifact/list/legacy detail and real admin entry, fixture only. */
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,extname} from 'node:path';
import {buildPublicPages} from '../../tools/build-public-pages.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://fencing-tomsk.ru',folder=await mkdtemp(join(tmpdir(),'ffto-no-max-')),output=join(folder,'site');
const photo='/images/logo/ffto-emblem-tgpu-480.webp',base={published:true,title:'Учебная новость',date:'2026-12-01',summary:'Синтетическое описание.',content:'Авторский текст.',image_url:photo,created_at:'2026-12-01T00:00:00Z',updated_at:'2026-12-01T00:00:00Z'};
const rows=[{...base,id:701},{...base,id:702,title:'Вторая учебная новость'}],legacy={...base,id:703,title:'Только динамическая новость'},draft={...base,id:704,title:'Учебный черновик',published:false};
const albumBase={published:true,title:"Учебный альбом",description:"Синтетическое описание альбома",event_date:"2026-12-27",event_id:null,sort_order:0,created_at:"2026-12-27T00:00:00Z",updated_at:"2026-12-27T00:00:00Z"};
const album={...albumBase,id:901},pendingAlbum={...albumBase,id:902,title:"Альбом до сборки"},draftAlbum={...albumBase,id:903,title:"Черновик альбома",published:false};
const galleryPhotos=[{id:1,album_id:901,image_url:photo,sort_order:0,created_at:album.created_at},{id:2,album_id:901,image_url:"/images/logo/ffto-emblem-tgpu-144.webp",sort_order:1,created_at:album.created_at},{id:3,album_id:902,image_url:photo,sort_order:0,created_at:album.created_at}];
const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.jpg':'image/jpeg','.json':'application/json'};
let browser;
try{
 await buildPublicPages(output,async (u,o)=>{assert.equal(u.searchParams.get('published'),'eq.true');assert.ok(!o.method);const after=Number(u.searchParams.get('id').slice(3));return Response.json(u.pathname.endsWith('/news')?rows.filter(r=>r.id>after):u.pathname.endsWith('/gallery_albums')&&album.id>after?[{...album,photos:galleryPhotos.filter(p=>p.album_id===album.id)}]:[]);});
 const routeList=['/','/news/','/news/701/','/news/702/','/training/','/calendar/','/calendar/event/','/results/','/coaches/','/organizations/','/equipment/','/gallery/','/gallery/901/','/contacts/','/support/','/start/','/privacy/'];
 for(const r of routeList){const h=await readFile(join(output,r+'index.html'),'utf8');assert.doesNotMatch(h,/news-share\.js|news-share-button|Ссылка для MAX/);}
 const adminHTML=await readFile(join(output,'admin/index.html'),'utf8');assert.match(adminHTML,/news-share\.js/);
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 for(const width of [1440,390,320]){
  const context=await browser.newContext({viewport:{width,height:900},hasTouch:width<500,isMobile:width<500,serviceWorkers:'block'}),p=await context.newPage();
  await p.addInitScript(({all,albums,photos})=>{
   const actor='10000000-0000-4000-8000-000000000001';
   const data={news:all,news_photos:[],gallery_albums:albums,gallery_photos:photos,competition_events:[],admin_users:[{user_id:actor}]};
   function from(table){let a=data[table]||[],single=false;const q={select(){return q;},eq(k,v){if(a.some(x=>Object.hasOwn(x,k)))a=a.filter(x=>String(x[k])===String(v));return q;},order(){return q;},range(x,y){a=a.slice(x,y+1);return q;},limit(x){a=a.slice(0,x);return q;},is(){return q;},in(){return q;},or(){return q;},maybeSingle(){single=true;return q;},single(){single=true;return q;},then(resolve,reject){return Promise.resolve({data:single?a[0]||null:a,error:null}).then(resolve,reject);}};return q;}
   window.supabase={createClient:()=>({from,auth:{getSession:async()=>({data:{session:{user:{id:actor,email:'fixture@invalid'}}}}),signOut:async()=>({})}})};
   window.copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async x=>window.copied.push(x)}});window.prompt=(label,value)=>window.copied.push(value);
  },{all:[...rows,legacy,draft],albums:[album,pendingAlbum,draftAlbum],photos:galleryPhotos});
  const publicScriptRequests=[];
  await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname.endsWith('/news-share.js'))publicScriptRequests.push(u.pathname);if(u.pathname==='/js/supabase-config.js')return r.fulfill({contentType:'application/javascript',body:"window.SUPABASE_CONFIG={url:'https://fixture.supabase.co',anonKey:'fixture-public-key-never-real'};"});const file=resolve(output,'.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''));if(relative(output,file).startsWith('..'))return r.abort();try{return r.fulfill({contentType:mime[extname(file)]||'application/octet-stream',body:await readFile(file)});}catch(e){if(e.code!=='ENOENT')throw e;return r.fulfill({status:404,body:'not found'});}});
  for(const path of routeList){assert.equal((await p.goto(origin+path)).status(),200,path);assert.equal(await p.locator('.news-share-button,button:has-text("Ссылка для MAX"),a:has-text("Ссылка для MAX")').count(),0,path);}
  await p.goto(origin+'/news/701/');assert.equal(await p.locator('link[rel="canonical"]').getAttribute('href'),origin+'/news/701/');for(const [k,v] of Object.entries({url:origin+'/news/701/',type:'article',title:rows[0].title,description:rows[0].summary,image:origin+photo}))assert.equal(await p.locator(`meta[property="og:${k}"]`).getAttribute('content'),v,k);
  await p.goto(origin+'/news/?id=701');await p.waitForURL(origin+'/news/701/');assert.equal(await p.locator('.news-share-button').count(),0);
  await p.goto(origin+'/news/?id=703');await p.locator('.news-detail-article h1').waitFor();assert.equal(await p.locator('.news-detail-article h1').textContent(),legacy.title);assert.equal(await p.locator('.news-share-button').count(),0);assert.deepEqual(publicScriptRequests,[]);
  // Actual admin entry loads helper and renders one button for a published item, none on a draft.
  await p.goto(origin+'/admin/#news');const published=p.locator('.news-row').filter({hasText:rows[0].title}).filter({hasNotText:rows[1].title});await published.getByRole('button',{name:'Ссылка для MAX'}).waitFor();const pending=p.locator('.news-row').filter({hasText:draft.title});assert.equal(await pending.locator('.news-share-button').count(),0);
  await published.getByRole('button',{name:'Ссылка для MAX'}).click();await p.waitForFunction(()=>window.copied.length===1);assert.deepEqual(await p.evaluate(()=>window.copied),[origin+'/news/701/']);
  const unavailable=p.locator('.news-row').filter({hasText:legacy.title}).getByRole('button',{name:'Ссылка для MAX'});await unavailable.click();await p.waitForFunction(()=>document.querySelector('#message')?.textContent.includes('ещё не готова'));assert.deepEqual(await p.evaluate(()=>window.copied),[origin+'/news/701/']);
  await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('clipboard unavailable')}});await published.getByRole('button',{name:'Ссылка для MAX'}).click();await p.waitForFunction(()=>window.copied.length===2);assert.deepEqual(await p.evaluate(()=>window.copied),[origin+'/news/701/',origin+'/news/701/']);
  await p.goto(origin+'/gallery/#album-901');await p.waitForURL(origin+'/gallery/901/');
  const detail=p.locator('#album-901');await detail.waitFor({state:'visible'});assert.equal(await detail.locator('.gallery-photo-frame[href]').count(),2);assert.equal(await p.locator('meta[property="og:image"]').getAttribute('content'),origin+photo);
  assert.equal(await p.locator('button:has-text("Ссылка для MAX")').count(),0);
  await detail.locator('.gallery-photo-frame[href]').first().click();await p.locator('#gallery-viewer[open]').waitFor();assert.equal(await p.locator('#gallery-viewer-position').innerText(),'1 / 2');await p.locator('#gallery-viewer-close').click();
  await detail.locator('.start-link').click();await p.waitForURL(origin+'/gallery/');
  await p.goto(origin+'/admin/#gallery');
  const albumRow=p.locator('#gallery-album-list .record-row').filter({hasText:album.title});
  await albumRow.getByRole('button',{name:'Ссылка для MAX'}).waitFor();
  assert.equal(await p.locator('#gallery-album-list .record-row').filter({hasText:draftAlbum.title}).locator('.news-share-button').count(),0);
  await albumRow.getByRole('button',{name:'Ссылка для MAX'}).click();await p.waitForFunction(()=>window.copied.length===1);assert.deepEqual(await p.evaluate(()=>window.copied),[origin+'/gallery/901/']);
  await p.locator('#gallery-album-list .record-row').filter({hasText:pendingAlbum.title}).getByRole('button',{name:'Ссылка для MAX'}).click();await p.waitForFunction(()=>document.querySelector('#message')?.textContent.includes('ещё не готова'));assert.deepEqual(await p.evaluate(()=>window.copied),[origin+'/gallery/901/']);
  await context.close();console.log('PASS album ready/pending, canonical/legacy/viewer',width);console.log('PASS no MAX public 16 routes, canonical/OG/legacy redirect+fallback, actual admin copy/pending/manual',width);
 }
}finally{if(browser)await browser.close();await rm(folder,{recursive:true,force:true});}
