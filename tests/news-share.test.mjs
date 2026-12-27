import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import api from '../js/news-share.js';
const origin='https://fencing-tomsk.ru',url=origin+'/news/18/',image=origin+'/images/cover.jpg';
const meta={canonical:url,url,type:'article',title:'Чемпионат',description:'Итоги соревнований',image};
test('canonical-only share: generic page, missing metadata, stale title or cover rejected',()=>{
  assert.equal(api.canonical(18),url);for(const id of ['0','018','18?x=3','../18','18/'])assert.equal(api.canonical(id),null);
  assert(api.isReady(18,meta,{title:meta.title,image,description:meta.description}));
  for(const patch of [{canonical:origin+'/news/'},{url:origin+'/news/?id=18'},{type:'website'},{title:''},{description:''},{image:''},{image:'http://example.test/a.jpg'},{image:image+'?token=secret'}])assert(!api.isReady(18,{...meta,...patch}));
  for(const expected of [{title:'Правка'},{image:origin+'/images/new.jpg'},{description:'Правка'}])assert(!api.isReady(18,meta,expected));
  assert.equal(api.imageType(image),'image/jpeg');assert.equal(api.imageType(origin+'/images/cover.webp'),'image/webp');
});
test('crawler readiness fetches only public canonical HTML, no auth, no fallback on error',async()=>{
  const source=await readFile(new URL('../js/news-share.js',import.meta.url),'utf8');
  const check=async(response,head)=>{const window={location:{origin},fetch:async(path,options)=>{assert.equal(path,'/news/18/');assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');if(response instanceof Error)throw response;return {...response,text:async()=>''}},DOMParser:class{parseFromString(){return {querySelector:s=>s.includes('canonical')?{getAttribute:()=>head.canonical}:{content:head[s.match(/og:([^\"]+)/)[1]]}}}}};runInNewContext(source,{window,URL});return window.FFTONewsShare.verifiedUrl(18,{title:'Чемпионат',description:'Итоги соревнований',image});};
  assert.equal(await check({ok:true,url},meta),url);
  for(const response of [{ok:false,url},{ok:true,url:origin+'/news/?id=18'},{ok:true,url:'https://example.test/news/18/'},Error('offline')])assert.equal(await check(response,meta),null);
  assert.equal(await check({ok:true,url},{...meta,description:'Старое описание'}),null);
});

test("album uses its own canonical route, title, description and current first photo",()=>{
 const id=9, albumUrl=origin+"/gallery/9/",want=api.album.expected({title:"Праздник",description:"Игры"},image,"Игры");
 const head={canonical:albumUrl,url:albumUrl,type:"website",title:"Праздник",description:"Игры",image};
 assert.equal(api.album.canonical(id),albumUrl);
 assert.ok(api.album.isReady(id,head,want));
 for(const mismatch of [{canonical:origin+"/gallery/"},{type:"article"},{image:origin+"/images/other.webp"},{description:"Старый текст"},{title:"Старый заголовок"}])assert.equal(api.album.isReady(id,{...head,...mismatch},want),false);
 assert.equal(api.album.isReady(id,{...head,image:""},want),false);
});
