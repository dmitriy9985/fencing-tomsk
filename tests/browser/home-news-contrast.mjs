import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,extname,resolve,sep} from "node:path";
import {once} from "node:events";
import {buildPublicPages} from "../../tools/build-public-pages.mjs";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const dir=await mkdtemp(join(tmpdir(),"ffto-contrast-"));
const output=join(dir,"site"), real=process.env.FFTO_REAL_PUBLIC_READONLY==="1";
const candidates=[1,2,3].map(id=>({id,published:true,title:"Учебная новость "+id,
 date:"2026-12-"+(10+id),summary:"Учебное описание",content:"Учебный текст",image_url:"/images/life/master-skiy-fencing-20261214.webp"}));
const request=async(url,options)=>{
 assert.equal(options.method??"GET","GET");
 assert.equal(url.origin,"https://niyxpscxjqundylwzycv.supabase.co");
 assert.equal(url.searchParams.get("published"),"eq.true");
 assert.match(url.pathname,/^\/rest\/v1\/(news|competition_events|gallery_albums|competition_results)$/);
 if(real)return fetch(url,options);
 const after=Number(url.searchParams.get("id").slice(3));
 return Response.json(url.pathname.endsWith("/news")?candidates.filter(item=>item.id>after):[]);
};
const mime={".html":"text/html; charset=utf-8",".css":"text/css",".js":"application/javascript",".mjs":"application/javascript",".svg":"image/svg+xml",".webp":"image/webp",".png":"image/png",".jpg":"image/jpeg"};
let browser,server;
try{
 const built=await buildPublicPages(output,request);
 assert.ok(built.news>0);
 server=createServer(async(req,res)=>{
  if(!["GET","HEAD"].includes(req.method)){res.writeHead(405).end();return}
  const path=decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname);
  const file=resolve(output,"."+path+(path.endsWith("/")?"index.html":""));
  if(!file.startsWith(output+sep)){res.writeHead(404).end();return}
  try{const data=await readFile(file);res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream","Cache-Control":"no-store"});res.end(req.method==="HEAD"?undefined:data)}
  catch{res.writeHead(404).end()}
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const origin="http://127.0.0.1:"+server.address().port;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
 for(const width of [1440,768,390,320])for(const mode of ["SSR","fallback","hydrated"]){
  const c=await browser.newContext({viewport:{width,height:844},javaScriptEnabled:mode!=="SSR",isMobile:width<500,hasTouch:width<500});
  const p=await c.newPage();
  const errors=[];p.on("pageerror",error=>errors.push(error.message));
  await p.route("**/*",route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin&&["GET","HEAD"].includes(route.request().method()))return route.continue();
   if(url.origin==="https://cdn.jsdelivr.net"&&mode!=="SSR"){
    const rows=mode==="hydrated"?candidates.map(row=>({...row,title:"Hydrated "+row.title})):null;
    return route.fulfill({contentType:"application/javascript",body:`
      window.supabase={createClient:()=>({from(table){const q={select(){return q},eq(){return q},order(){return q},limit(){return q},maybeSingle(){return q},then(resolve){resolve(table==="news"?{data:${JSON.stringify(rows)},error:${mode==="fallback"?"{message:'offline'}":"null"}}:{data:null,error:{message:"offline"}})}};return q}})};
    `});
   }
   return route.abort();
  });
  try{
   await p.goto(origin+"/",{waitUntil:"load"});
   // Static build deliberately omits the dynamic calendar row until hydration.
   if(mode==="SSR"){
    assert.equal(await p.locator("#home-next-start-content").isVisible(),false);
    assert.equal(await p.locator("#home-next-start-content .event-category").count(),0);
    assert.equal(await p.locator(".home-next-start .quick-nav a:visible").count(),3);
   }
   if(mode==="hydrated")await p.locator(".news-featured h3").filter({hasText:"Hydrated"}).waitFor();
   if(mode==="fallback")await p.locator("#news-list-notice").waitFor({state:"visible"});
   const state=await p.locator(".home-news-layout .news-featured").evaluate(el=>{
    const body=el.querySelector(".news-featured-body");
    const style=e=>getComputedStyle(e);
    const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number);
    const lum=values=>values.map(v=>{let x=v/255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
    const bg=style(el).backgroundColor;
    const contrast=color=>{const a=lum(rgb(bg)),b=lum(rgb(color));return(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
    const texts=[body,body.querySelector("time"),body.querySelector("h3"),body.querySelector("h3 a"),body.querySelector("p")];
    return{bg,bodyBg:style(body).backgroundColor,ratios:texts.map(e=>contrast(style(e).color)),title:body.querySelector("h3").textContent,overflow:document.documentElement.scrollWidth>innerWidth+1};
   });
   assert.equal(state.bg,"rgb(2, 11, 53)");
   assert.equal(state.bodyBg,"rgba(0, 0, 0, 0)");
   assert.ok(state.ratios.every(v=>v>=4.5),JSON.stringify(state));
   assert.equal(state.overflow,false);
   assert.equal(state.title.startsWith("Hydrated"),mode==="hydrated");
   assert.deepEqual(errors,[]);
   console.log("PASS",width,mode,"contrast min",Math.min(...state.ratios).toFixed(2));
  }finally{await c.close()}
 }
 console.log("PASS",real?"real published GET-only build":"synthetic public API build",built.news,"news",built.urls,"urls");
}finally{await browser?.close();if(server)await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true})}
