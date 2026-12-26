/* Real admin entry, fake auth/data/storage, entirely isolated synthetic fixtures. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const root=new URL("../../",import.meta.url),origin="https://admin-safety-fixture.invalid";
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:["--disable-background-networking"]});
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==","base64");
try{
 for(const width of [1440,390,320]){
  const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<500,isMobile:width<500});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.accept());
  await page.addInitScript(()=>{
    const actor="10000000-0000-4000-8000-000000000001",version="2026-12-25T10:00:00.123456Z";
    const rows={
      admin_users:[{user_id:actor}],news:[],news_photos:[],
      gallery_albums:[{id:10,title:"Album A",description:"Existing",event_date:null,published:true,sort_order:0,updated_at:version}],
      gallery_photos:[{id:100,album_id:10,image_url:"",image_path:"existing.png",caption:"Existing",alt_text:"",sort_order:0,updated_at:version}],
      competition_events:[],competition_results:[],competition_partners:[],
      home_content:[{id:1,hero_kicker:"Original",hero_title:"Title",hero_subtitle:"Subtitle",about_title:"About",about_text:"Text",updated_at:version}]
    };
    const db=window.fixture={rows,uploads:[],removes:[],requests:[],stored:new Map(),receipts:new Map(),failed:false,failInsertOnce:true};
    let seq=200;
    const stamp=()=>new Date(Date.now()+seq++).toISOString();
    function query(table){
      let filters=[],limit=Infinity,single=false;
      const q={select(){return q;},order(){return q;},range(a,b){limit=b-a+1;return q;},eq(k,v){filters.push(x=>String(x[k])===String(v));return q;},maybeSingle(){single=true;return q;},single(){single=true;return q;},then(resolve){const data=(rows[table]||[]).filter(x=>filters.every(f=>f(x))).slice(0,limit);return Promise.resolve({data:single?data[0]||null:data,error:null}).then(resolve);}};
      return q;
    }
    window.supabase={createClient:()=>({
      auth:{getSession:async()=>({data:{session:{user:{id:actor,email:"fixture@example.invalid"}}}}),signOut:async()=>({})},
      from:query,storage:{from(bucket){return {
       upload:async(path,file)=>{db.uploads.push({bucket,path});if(bucket==="gallery-images"&&db.uploads.filter(x=>x.bucket===bucket).length===2&&!db.failed){db.failed=true;return {error:{message:"Network unavailable"}};}db.stored.set(path,{size:file.size});return{data:{path}};},
       list:async(dir)=>({data:[...db.stored].filter(([path])=>path.startsWith(dir+"/")).map(([path,metadata])=>({name:path.split("/").at(-1),metadata}))}),
       remove:async(paths)=>{db.removes.push(paths);return {};},
       getPublicUrl:path=>({data:{publicUrl:"https://fixture.supabase.co/storage/v1/object/public/"+bucket+"/"+path}})
      }}},
      async rpc(name,args){
        db.requests.push({name,args});
        if(name!=="save_admin_operation")return{error:{message:"unexpected operation"}};
        const id=args.p_request_id,p=args.p_payload;
        if(db.receipts.has(id))return{data:db.receipts.get(id)};
        if(args.p_operation==="revision"){
          const list=rows[p.table],existing=list.find(x=>x.id===p.id);
          if(existing&&existing.updated_at!==p.expected)return{error:{code:"PT409",message:"REVISION_CHANGED"}};
          if(p.id!=null&&!existing)return{error:{code:"PT409",message:"REVISION_CHANGED"}};
          const result={id:existing?.id??seq++,updated_at:stamp()};
          if(p.delete){list.splice(list.indexOf(existing),1);result.deleted=true;}
          else if(existing)Object.assign(existing,p.fields,result);
          else list.push({...p.fields,...result});
          db.receipts.set(id,result);
          if(p.table==="gallery_photos" && db.failInsertOnce){db.failInsertOnce=false;return{error:{message:"Lost response after commit"}};}
          return{data:result};
        }
        if(args.p_operation==="news"){
          const result={id:seq++,updated_at:stamp(),retired_paths:[]};rows.news.push({...p.p_news,id:result.id,updated_at:result.updated_at,content_blocks:p.p_blocks});
          db.receipts.set(id,result);return{data:result};
        }
        return{error:{message:"Unexpected operation"}};
      }
    })};
  });
  await page.route("**/*",async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==origin)return r.abort();
    const f=u.pathname==="/admin/"?"/admin/index.html":u.pathname;
    if(f==="/js/supabase-config.js")return r.fulfill({contentType:"application/javascript",body:"window.SUPABASE_CONFIG={url:'https://fixture.supabase.co',anonKey:'fixture-public-key-never-real'};"});
    if(!/\.(html|js|css)$/.test(f))return r.abort();
    const data=await readFile(new URL("."+f,root),"utf8");
    return r.fulfill({contentType:f.endsWith(".js")?"application/javascript":f.endsWith(".css")?"text/css":"text/html",body:data});
  });
  await page.goto(origin+"/admin/#gallery");
  await page.waitForFunction(()=>document.querySelector("#gallery-album-list").textContent.includes("Album A"));
  await page.locator("#gallery-album-list .record-row").first().getByRole("button",{name:"Открыть",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector("#gallery-selected-title").textContent==="Album A");
  await page.click("#gallery-add-album-button");await page.fill("#gallery-album-title","Album B");
  await page.click("#gallery-album-save-button");
  await page.waitForFunction(()=>document.querySelector("#gallery-selected-title").textContent==="Album B"&&!document.querySelector("#gallery-upload-button").disabled);
  assert.match(await page.locator("#gallery-upload-button").textContent(),/Album B/);
  await page.locator("#gallery-files").setInputFiles([{name:"one.png",mimeType:"image/png",buffer:png},{name:"two.png",mimeType:"image/png",buffer:png}]);
  await page.click("#gallery-upload-button");
  await page.waitForFunction(()=>document.querySelector("#message").textContent.includes("Остались:"));
  assert.equal(await page.evaluate(()=>fixture.rows.gallery_photos.length),2); // first response lost, no duplicate
  await page.click("#gallery-upload-button");
  await page.waitForFunction(()=>document.querySelector("#message").textContent.includes("Загружено фотографий: 2"));
  const gallery=await page.evaluate(()=>({photos:fixture.rows.gallery_photos,albums:fixture.rows.gallery_albums,uploads:fixture.uploads,removes:fixture.removes,requests:fixture.requests}));
  const b=gallery.albums.find(x=>x.title==="Album B");
  assert.equal(gallery.photos.filter(x=>x.album_id===b.id).length,2);
  assert.equal(gallery.photos.filter(x=>x.album_id===10).length,1);
  assert.equal(gallery.uploads.length,3); // first never re-uploaded; second was retried
  assert.equal(gallery.removes.length,0);
  const photoOps=gallery.requests.filter(x=>x.args.p_payload.table==="gallery_photos");
  assert.equal(photoOps.length,3);assert.equal(photoOps[0].args.p_request_id,photoOps[1].args.p_request_id);
  await page.evaluate(()=>location.hash="home");await page.waitForFunction(()=>document.querySelector("#home-hero-kicker").value==="Original");
  await page.fill("#home-hero-kicker","My retained edit");
  await page.evaluate(()=>fixture.rows.home_content[0]={...fixture.rows.home_content[0],hero_kicker:"Server edit",updated_at:"2026-12-25T11:00:00.654321Z"});
  await page.click("#home-save-button");await page.waitForSelector(".t2-conflict");
  assert.equal(await page.locator("#home-hero-kicker").inputValue(),"My retained edit");
  assert.match(await page.locator(".t2-conflict").textContent(),/Server edit/);
  assert.match(await page.locator(".t2-conflict").textContent(),/My retained edit/);
  assert.equal(await page.evaluate(()=>fixture.rows.home_content[0].hero_kicker),"Server edit");
  await page.evaluate(()=>location.hash="news");
  await page.waitForFunction(()=>!document.querySelector('[data-admin-section="news"]').hidden);
  await page.click("#add-button");await page.fill("#news-title","Recover me");await page.fill("#news-summary","Synthetic summary");await page.fill("#news-content","Body");
  await page.check("#news-block-mode");await page.click('[data-add-block="table"]');
  const table=page.locator("#news-block-list>li").last();
  await table.getByLabel("Название таблицы").fill("Results fixture");
  await table.getByLabel("Заголовок столбца 1").fill("Place");
  await table.getByLabel("Заголовок столбца 2").fill("Team");
  await table.getByLabel("Строка 1, столбец 2",{exact:true}).fill("Team A");
  await table.getByRole("button",{name:"Поля составов команд в таблице"}).click();
  await table.getByLabel("Состав команды: Строка 1, столбец 2",{exact:true}).fill("Member A, Member B");
  await page.uncheck("#news-block-mode");
  await page.check("#news-block-mode");
  await table.getByRole("button",{name:"Поля составов команд в таблице"}).click();
  // Depending on the retained open state, a click may hide roster fields; reopen if needed.
  if(!(await table.getByLabel("Состав команды: Строка 1, столбец 2",{exact:true}).count()))await table.getByRole("button",{name:"Поля составов команд в таблице"}).click();
  assert.equal(await table.getByLabel("Состав команды: Строка 1, столбец 2",{exact:true}).inputValue(),"Member A, Member B");
  await page.uncheck("#news-block-mode");await page.click("#close-editor-button");await page.click("#add-button");
  await page.getByRole("button",{name:"Восстановить",exact:true}).click();
  assert.equal(await page.locator("#news-title").inputValue(),"Recover me");
  assert.equal(await page.locator("#news-block-mode").isChecked(),false);
  await page.check("#news-block-mode");await page.locator("#news-block-list>li").last().getByRole("button",{name:"Поля составов команд в таблице"}).click();
  assert.equal(await page.locator("#news-block-list>li").last().getByLabel("Состав команды: Строка 1, столбец 2",{exact:true}).inputValue(),"Member A, Member B");
  // Same-tab reload restoration is scoped to session and account.
  await page.reload();
  await page.waitForFunction(()=>!document.querySelector("#dashboard").hidden);
  await page.click("#add-button");await page.getByRole("button",{name:"Восстановить",exact:true}).click();
  assert.equal(await page.locator("#news-title").inputValue(),"Recover me");
  assert.deepEqual(errors,[]);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.close();console.log("T2 actual admin entry: "+width+"px, Album B exact ID, ambiguous commit/retry, failed upload/retry, no storage delete, conflict pair, two format switches + draft restore/reload OK");
 }
}finally{await browser.close();}
