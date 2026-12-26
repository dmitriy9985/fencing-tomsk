import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://ffto.test';
const files=async path=>readFile(new URL('../../'+path,import.meta.url));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const fixture=names=>names.map((name,i)=>`<figure><a ${name} href="/test-${i}.svg"><img src="/test-${i}.svg" alt="Фото ${i+1}" width="1000" height="800"></a><figcaption>Подпись ${i+1}</figcaption></figure>`).join('');
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="#b03030"/><circle cx="400" cy="400" r="130" fill="#2a3a99"/></svg>';
try{
  for(const section of ['gallery','news']){
    for(const width of [320,390,844,1440]){
      const mobile=width!==1440;
      const ctx=await browser.newContext({viewport:{width,height:width===844?390:850},deviceScaleFactor:2,isMobile:mobile,hasTouch:mobile});
      const p=await ctx.newPage();
      const html=(await files(section+'/index.html')).toString()
        .replace(/<script\b[^>]*>\s*<\/script>/g,m=>m.includes('/js/gallery-viewer.js')?m:'')
        .replace(/<main\b[^>]*>[\s\S]*?<\/main>/,`<main><div class="${section==='gallery'?'gallery-grid':'news-detail-article'}">${fixture(Array(3).fill(section==='gallery'?'class="gallery-photo-frame"':'data-photo-view'))}</div></main>`);
      await p.route('**/*',async r=>{
        const path=new URL(r.request().url()).pathname;
        if(path==='/'+section+'/')return r.fulfill({contentType:'text/html',body:html});
        if(path.startsWith('/test-'))return r.fulfill({contentType:'image/svg+xml',body:svg});
        try{return r.fulfill({body:await files(path.slice(1)),contentType:path.endsWith('.js')?'application/javascript':path.endsWith('.css')?'text/css':'image/png'})}catch{return r.abort()}
      });
      await p.goto(origin+'/'+section+'/');
      const first=p.locator(section==='gallery'?'.gallery-photo-frame':'[data-photo-view]').first();
      await first.click();
      const stage=p.locator('.gallery-viewer-stage'), image=p.locator('#gallery-viewer-image'), position=p.locator('#gallery-viewer-position');
      await stage.waitFor();await image.evaluate(i=>i.decode());
      assert.equal(await position.innerText(),'1 / 3');
      const bounds=()=>stage.boundingBox();
      const state=()=>image.evaluate(i=>{const m=new DOMMatrix(getComputedStyle(i).transform);return {s:m.a,x:m.e,y:m.f,viewport:visualViewport.scale}});
      const c=await bounds(), cx=c.x+c.width/2,cy=c.y+c.height/2;
      if(mobile){
        assert(c.width>100&&c.height>100);
        const client=await ctx.newCDPSession(p);
        const touch=(type,points)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y,id])=>({x,y,id}))});
        const start=(...pts)=>touch('touchStart',pts);
        const move=(...pts)=>touch('touchMove',pts);
        const end=(...pts)=>touch('touchEnd',pts);
        const tap=async()=>{await start([cx,cy,1]);await end()};
        const swipe=async(dx,dy)=>{await start([cx,cy,1]);await move([cx+dx,cy+dy,1]);await end()};
        const pinch=async()=>{await start([cx-25,cy,1],[cx+25,cy,2]);await move([cx-90,cy,1],[cx+90,cy,2]);await end()};
        await swipe(-65,0); assert.equal(await position.innerText(),'2 / 3');
        await pinch(); let z=await state(); assert(z.s>2.9&&z.viewport===1,JSON.stringify(z)); assert.equal(await position.innerText(),'2 / 3');
        // Pinch then release both fingers: the following single touch moves the photo.
        await swipe(45,40); let a=await state(); assert(a.x>z.x+20&&a.y>z.y+20,JSON.stringify({z,a}));
        await swipe(-70,-65); let b=await state();assert(b.x<a.x-20&&b.y<a.y-20,JSON.stringify({a,b}));
        assert.equal(await position.innerText(),'2 / 3');
        // A pinch that releases just one finger transitions directly into pan.
        await tap();await tap();assert.equal((await state()).s,1);
        await stage.evaluate(el=>{
          const r=el.getBoundingClientRect(), x=r.x+r.width/2,y=r.y+r.height/2;
          const t=(dx,dy,id)=>new Touch({identifier:id,target:el,clientX:x+dx,clientY:y+dy});
          const dispatch=(type,touches,changedTouches=touches)=>el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches,changedTouches}));
          dispatch("touchstart",[t(-25,0,1),t(25,0,2)]);
          dispatch("touchmove",[t(-90,0,1),t(90,0,2)]);
          dispatch("touchend",[t(-90,0,1)],[t(90,0,2)]);
          dispatch("touchmove",[t(-50,35,1)]);
          dispatch("touchend",[],[t(-50,35,1)]);
        });
        z=await state();assert(z.s>3&&z.x>20&&z.y>20,JSON.stringify(z));assert.equal(await position.innerText(),'2 / 3');
        await tap();await tap();assert.equal((await state()).s,1);
        await tap();await tap();assert((await state()).s>2);
        // Existing buttons must reset scale and preserve counter.
        await p.locator('[data-gallery-step="1"]').click();assert.equal(await position.innerText(),'3 / 3');assert.equal((await state()).s,1);
        // Vertical gesture must not change photos at original scale.
        await swipe(5,45);assert.equal(await position.innerText(),'3 / 3');
        await pinch();await p.locator('#gallery-viewer-close').click();await first.click();assert.equal((await state()).s,1);
        assert.equal(await position.innerText(),'1 / 3');
      }else{
        await p.keyboard.press('ArrowRight');assert.equal(await position.innerText(),'2 / 3');
        await p.keyboard.press('ArrowLeft');assert.equal(await position.innerText(),'1 / 3');
      }
      await p.locator('#gallery-viewer-close').click();assert.equal(await p.locator('#gallery-viewer').evaluate(d=>d.open),false);
      assert.equal(await first.evaluate(el=>document.activeElement===el),true);
      await ctx.close();console.log('PASS',section,width,mobile?'trusted touch pinch, pan, swipe, double tap, reset, controls':'desktop keyboard and close');
    }
  }
}finally{await browser.close()}
