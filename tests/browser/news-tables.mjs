/* No outbound requests: real generated news pages, fixture data and repository assets only. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { buildPublicPages } from "../../tools/build-public-pages.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "https://fencing-tomsk.ru"; // URL identity only; every request is handled below.
const scratch = await mkdtemp(join(tmpdir(), "ffto-news-tables-"));
const output = join(scratch, "site");
const portrait = "/images/awards/shutova2026/shutova2026-960.webp";
const base = { published:true,title:"Пример новости",date:"2026-12-01",
  summary:"Вводный абзац",content:"Обычная **архивная новость**.",image_url:portrait };
const photos = [{id:9,image_path:"fixture/additional/one.webp",image_url:portrait,
  caption:"Подпись к фото",alt_text:"Синтетическое описание",sort_order:0}];
const podium = { type:"table", caption:"Места по категориям",
  headers:["Категория","1-е место","2-е место","3-е места"], rows:[
    ["Девочки 2015 года рождения и младше","**Победитель А**","Второе Б","Третье В\nТретье Г"],
    ["Мальчики 2013–2014","Победитель Д","Второе Е","Третье Ж"]
  ] };
const general = {type:"table",caption:"Программа",headers:["Этап","Где","Начало"],
  rows:[["Открытие","Первый зал","09:00"],["Награждение","Второй зал","15:00"]]};
const fallback = {type:"table",caption:"Без заголовков строк",headers:["Код","Фамилия","Спортзал","Сбор","Старт"],
  rows:[["1","Тест Случай","Первый зал","","09:00"],["1","Другой Случай","Второй зал","14:00","15:00"]]};
const news = [{...base,id:701,cover_fit:"contain",photos,content_blocks:{version:1,blocks:[
  {type:"text",text:"## Подробности\n\n[Календарь](/calendar/)"},
  podium,{type:"photos",paths:[photos[0].image_path]},general,fallback,
  {type:"text",text:"Последний абзац"}
]}},{...base,id:702,photos}];
const mime = {".html":"text/html",".css":"text/css",".js":"application/javascript",
  ".webp":"image/webp",".png":"image/png",".jpg":"image/jpeg",".svg":"image/svg+xml"};

async function mocks(page) {
  await page.route("**/*", async r => {
    const url = new URL(r.request().url());
    if (url.origin !== origin) return r.abort();
    const path = resolve(output, "." + url.pathname + (url.pathname.endsWith("/") ? "index.html" : ""));
    if (relative(output,path).startsWith("..")) return r.abort();
    try { return await r.fulfill({ contentType:mime[extname(path)] || "application/octet-stream",body:await readFile(path) }); }
    catch (error) { if (error.code !== "ENOENT") throw error; return r.fulfill({status:404,body:"not found"}); }
  });
}

let browser;
try {
  await buildPublicPages(output, async (url, opts) => {
    assert.equal(url.searchParams.get("published"),"eq.true");
    assert.ok(opts.headers.apikey && !opts.method);
    const after = Number(url.searchParams.get("id").slice(3));
    return Response.json(url.pathname.endsWith("/news") ? news.filter(item=>item.id>after) : []);
  });
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,
    args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"]});
  for (const [width, js] of [[1440,true],[390,true],[320,true],[390,false]]) {
    const mobile = width < 500;
    const context = await browser.newContext({viewport:{width,height:900},isMobile:mobile,hasTouch:mobile,javaScriptEnabled:js,
      reducedMotion:"reduce",serviceWorkers:"block"});
    const page = await context.newPage();
    await mocks(page);
    const response = await page.goto(origin+"/news/701/");
    assert.equal(response.status(),200);
    const article = page.locator("article.news-detail-article");
    const table = article.getByRole("table",{name:"Места по категориям"});
    const program = article.getByRole("table",{name:"Программа"});
    const ambiguous = article.getByRole("region",{name:"Без заголовков строк"});
    assert.equal(await article.locator("table").count(),3);
    const dimensions = await article.evaluate(el => {
      const [medals, program, fallback] = el.querySelectorAll(".news-block-table-wrap");
      const d = node => getComputedStyle(node).display;
      const excess = node => node.scrollWidth - node.clientWidth;
      return {viewport:document.documentElement.clientWidth,pageExcess:excess(document.documentElement),
        table:d(medals.querySelector("table")), labels:d(medals.querySelector(".news-block-card-label")),
        program:d(program.querySelector("tbody tr")), programExcess:excess(program),medalExcess:excess(medals),
        fallbackExcess:excess(fallback)};
    });
    assert.equal(dimensions.viewport,width);
    assert(dimensions.pageExcess<=1 && dimensions.programExcess<=1 && dimensions.medalExcess<=1, JSON.stringify(dimensions));
    assert.equal(dimensions.table,mobile ? "block" : "table");
    assert.equal(dimensions.program,mobile ? "grid" : "table-row");
    assert.equal(dimensions.labels,mobile ? "block" : "none");
    if (mobile) {
      assert(dimensions.fallbackExcess > 0);
      assert(await ambiguous.evaluate(el=>{el.scrollLeft=el.scrollWidth; return el.scrollLeft>0;}));
    }
    const cells = table.locator("tbody .news-block-card-value");
    assert.deepEqual(await cells.allTextContents(),podium.rows.flatMap(row=>row.slice(1).map(s=>s.replaceAll("**",""))));
    assert.equal(await table.getByRole("rowheader",{name:podium.rows[0][0]}).count(),1);
    assert.equal(await table.getByRole("columnheader",{name:"3-е места"}).count(),1);
    assert.equal(await table.getByRole("cell",{name:"Второе Б",exact:true}).count(),1);
    assert.equal(await table.getByRole("cell",{name:"2-е место Второе Б",exact:true}).count(),0);
    const tree = await table.ariaSnapshot();
    assert.equal((tree.match(/columnheader "?3-е места"?(?=[:\n]|$)/g)||[]).length,1);
    assert.equal((tree.match(/cell "?Второе Б"?(?=[:\n]|$)/g)||[]).length,1);
    assert.doesNotMatch(tree,/cell "?2-е место Второе Б/);
    assert.doesNotMatch(await program.ariaSnapshot(), /cell "?Где Первый зал/);
    assert.equal(await article.locator("table td strong").textContent(),"Победитель А");
    assert.equal(await article.locator("a[href='/calendar/']").count(),1);
    assert.equal(await article.locator(".news-detail-cover").getAttribute("data-news-cover-fit"),"contain");
    assert.equal(await article.locator(".news-block-photos figcaption").textContent(),"Подпись к фото");
    await page.evaluate(() => document.querySelectorAll("article img").forEach(i=>i.loading="eager"));
    assert(await article.locator(".news-block-photos img").evaluate(async image => {await image.decode(); return image.naturalWidth>0;}));
    if (js) {
      const photo = article.locator(".news-block-photos a");
      await photo.click();
      const dialog = page.locator("#gallery-viewer[open]");
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
      assert(await photo.evaluate(el=>el===document.activeElement));
    }
    assert.equal(await page.locator("link[rel=canonical]").getAttribute("href"),"https://fencing-tomsk.ru/news/701/");
    assert.equal(await page.locator("meta[property='og:url']").getAttribute("content"),"https://fencing-tomsk.ru/news/701/");
    assert.equal((await page.goto(origin+"/news/702/")).status(),200);
    assert.equal(await page.locator(".news-detail-content strong").textContent(),"архивная новость");
    assert.equal(await page.locator(".news-detail-gallery figure").count(),1);
    await context.close();
    console.log("OK: public generated news — "+width+"px, JavaScript "+(js?"on":"off"));
  }
} finally {
  if (browser) await browser.close();
  await rm(scratch,{recursive:true,force:true});
}
