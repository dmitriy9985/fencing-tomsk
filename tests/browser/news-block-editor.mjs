/* Fixture-only admin editor test; opens neither production nor signed-in browser sessions. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = new URL("../../", import.meta.url);
const origin = "https://news-editor-fixture.invalid";
const photo = n => ({image_path:"additional/public-photo-"+n+".webp", image_url:"/images/photo-"+n+".webp",
  caption:"Подпись " + n, alt_text:"Доступное описание " + n});
const allowedScripts = new Set(["/js/editor-markdown.js", "/js/news-blocks.js", "/admin/news-block-editor.js", "/admin/text-format.js"]);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
try {
  for (const width of [1440,390,320]) {
    const page = await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,reducedMotion:"reduce"});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async r => {
      const url = new URL(r.request().url()), { pathname } = url;
      if (url.origin !== origin) return r.abort();
      if (pathname === "/admin/") {
        const html = await readFile(new URL("admin/index.html", root), "utf8");
        const fixture = html.replace(/<script\b[^>]+src="([^"]+)"[^>]*><\/script>/g,
          (tag, src) => allowedScripts.has(new URL(src, origin+"/admin/").pathname) ? tag : "");
        return r.fulfill({ contentType:"text/html", body:fixture });
      }
      if (!/\.(?:js|css)$/.test(pathname)) return r.abort();
      try {
        return await r.fulfill({body:await readFile(new URL("."+pathname,root)),
          contentType:pathname.endsWith(".js") ? "application/javascript" : "text/css"});
      } catch {
        return r.fulfill({status:404,body:"not found"});
      }
    });
    await page.goto(origin+"/admin/");
    await page.evaluate(photos => {
      document.querySelector("#dashboard").hidden=false;
      document.querySelector('[data-admin-section="news"]').hidden=false;
      document.querySelector("#editor-panel").hidden=false;
      const preview = document.querySelector("#preview-full-text");
      const editor = window.fixturesEditor = FFTONewsBlockEditor.mount({
        root:document.querySelector("#news-block-editor"),
        onChange:()=>{ preview.innerHTML = FFTONewsBlocks.render(editor.getPreview(), photos, {preview:true}); }
      });
      editor.setPhotos(photos.slice(0,2));
      editor.set(null,"Прежний **текст**");
    }, [photo(1),photo(2),photo(3)]);
    const value = () => page.evaluate(() => fixturesEditor.get());
    const mode = page.locator("#news-block-mode");
    const legacy = page.locator("#news-content");
    const blocks = page.locator("#news-block-list > li");
    assert.equal(await mode.isChecked(),false);
    assert.equal(await legacy.inputValue(),"Прежний **текст**");
    assert.equal(await legacy.evaluate(el=>el.required),true);
    assert.equal(await value(),null);
    await mode.check();
    assert.equal(await legacy.isHidden(),true);
    assert.equal(await legacy.evaluate(el=>el.required),false);
    assert.deepEqual((await value()).blocks.map(b=>b.type),["text","photos"]);
    assert.equal(await page.locator("#preview-full-text figure").count(),2);
    assert.equal(await page.locator("#preview-full-text strong").textContent(),"текст");
    assert.equal(await page.locator("#preview-full-text figure img[alt='Доступное описание 1']").count(),1);
    await page.locator('[data-add-block="table"]').click();
    assert.equal((await value()).blocks.length,3);
    assert.equal(await page.locator("#preview-full-text table").count(),0);
    const table = blocks.last();
    await table.getByLabel("Название таблицы").fill("Места");
    await table.getByLabel("Заголовок столбца 1").fill("Место");
    await table.getByLabel("Заголовок столбца 2").fill("Участник");
    await table.getByLabel("Строка 1, столбец 2").fill("<b>Команда</b>");
    await table.getByRole("button",{name:"Добавить столбец",exact:true}).click();
    await table.getByLabel("Заголовок столбца 3").fill("Город");
    await table.getByRole("button",{name:"Добавить строку",exact:true}).click();
    await table.getByLabel("Строка 2, столбец 3").fill("Томск");
    await table.getByRole("button",{name:"Удалить столбец 1",exact:true}).click();
    assert.deepEqual((await value()).blocks[2].headers,["Участник","Город"]);
    assert.equal(await page.locator("#preview-full-text table td").first().innerText(),"<b>Команда</b>");
    assert.equal(await page.locator("#preview-full-text table b").count(),0);
    await table.getByRole("button",{name:"Переместить блок 3 выше",exact:true}).press("Space");
    assert.deepEqual((await value()).blocks.map(b=>b.type),["text","table","photos"]);
    assert.equal(await page.locator("#news-block-status").textContent(),"Блок «Таблица» теперь на позиции 2.");
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),"Переместить блок 2 выше");
    await page.evaluate(photos=>fixturesEditor.setPhotos(photos), [photo(1),photo(2),photo(3)]);
    await page.locator('[data-add-block="photos"]').click();
    const images = blocks.last();
    assert.equal(await images.getByRole("checkbox",{name:/Фото 1/}).isDisabled(),true);
    await images.getByRole("checkbox",{name:/Фото 3/}).check();
    assert.deepEqual((await value()).blocks[3].paths,[photo(3).image_path]);
    await blocks.nth(2).getByRole("checkbox",{name:/Фото 1/}).uncheck();
    assert.equal(await images.getByRole("checkbox",{name:/Фото 1/}).isDisabled(),false);
    await images.getByRole("checkbox",{name:/Фото 1/}).check();
    assert.deepEqual((await value()).blocks[3].paths,[photo(3).image_path,photo(1).image_path]);
    await page.evaluate(photos=>fixturesEditor.setPhotos(photos), [photo(1),photo(3)]);
    assert.equal(await blocks.nth(2).getByRole("checkbox",{name:/Фото недоступно/}).isChecked(),true);
    assert.equal(await page.evaluate(() => FFTONewsBlocks.validate(fixturesEditor.get(),
      {paths:["additional/public-photo-1.webp","additional/public-photo-3.webp"]}).ok), false);
    await mode.uncheck();
    assert.equal(await value(),null);
    assert.equal(await legacy.inputValue(),"Прежний **текст**");
    await mode.check();
    assert.equal((await value()).blocks.length,4);
    await page.evaluate(() => {
      fixturesEditor.set({version:1,blocks:[{type:"table",caption:"Широкая таблица",
        headers:["Категория","1-е место","2-е место","3-е место"],
        rows:[["Учебный зачёт","Синтетическая команда","Синтетическая команда","Синтетическая команда"]]
      }]},"");
      document.querySelector("#preview-full-text").innerHTML =
        FFTONewsBlocks.render(fixturesEditor.getPreview(), [], {preview:true});
    });
    const editorTable = blocks.first(), target = editorTable.getByLabel("Строка 1, столбец 3",{exact:true});
    await editorTable.getByRole("button",{name:"Поля составов команд в таблице"}).click();
    await editorTable.getByLabel("Состав команды: Строка 1, столбец 3",{exact:true}).fill("Первый Участник, Второй Участник");
    const joined = (await value()).blocks[0].rows[0][2];
    assert.match(joined,/Состав команды/);
    const disclosure = page.locator("#preview-full-text details.news-cell-roster");
    assert.equal(await disclosure.count(),1);
    assert.equal(await disclosure.evaluate(el=>el.open),false);
    await disclosure.locator("summary").focus();
    await disclosure.locator("summary").press("Enter");
    assert.deepEqual(await disclosure.locator("li").allTextContents(),["Первый Участник","Второй Участник"]);
    await disclosure.locator("summary").press("Space");
    assert.equal(await disclosure.evaluate(el=>el.open),false);
    await page.evaluate(doc=>fixturesEditor.set(doc,""),await value());
    assert.equal(await target.inputValue(),"Синтетическая команда");
    await editorTable.getByRole("button",{name:"Поля составов команд в таблице"}).click();
    assert.equal(await editorTable.getByLabel("Состав команды: Строка 1, столбец 3",{exact:true}).inputValue(),"Первый Участник, Второй Участник");
    await editorTable.getByLabel("Состав команды: Строка 1, столбец 3",{exact:true}).fill("");
    assert.equal((await value()).blocks[0].rows[0][2],"Синтетическая команда");
    assert.equal(await disclosure.count(),0);
    await editorTable.getByRole("button",{name:"Поля составов команд в таблице"}).click();
    const sizes = await page.evaluate(() => {
      const {clientWidth,scrollWidth} = document.documentElement;
      const form = document.getElementById("news-form").getBoundingClientRect();
      const editor = document.querySelector(".news-block-table-scroll");
      const preview = document.querySelector(".news-block-table-wrap");
      const firstLabel = preview.querySelector(".news-block-card-label");
      return {clientWidth,scrollWidth,formRight:form.right, compact:preview.dataset.compact,
        editorScroll:editor.scrollWidth > editor.clientWidth,previewScroll:preview.scrollWidth > preview.clientWidth,
        labelDisplay:getComputedStyle(firstLabel).display};
    });
    assert(sizes.scrollWidth <= sizes.clientWidth + 1, JSON.stringify(sizes));
    assert(sizes.formRight <= width, JSON.stringify(sizes));
    assert.equal(sizes.compact, "cards");
    assert.equal(sizes.previewScroll, false, JSON.stringify(sizes));
    if (width < 500) assert(sizes.editorScroll && sizes.labelDisplay !== "none", JSON.stringify(sizes));
    else assert.equal(sizes.labelDisplay, "none");
    const tableTree = await page.locator("#preview-full-text table").ariaSnapshot();
    assert.match(tableTree,/columnheader "?3-е место"?(?=[:\n]|$)/);
    assert.match(tableTree,/rowheader "?Учебный зачёт"?(?=[:\n]|$)/);
    await page.evaluate(() => {
      fixturesEditor.set({version:1,blocks:[{type:"table",caption:"Резервная прокрутка",headers:["Код","А","Б","В"],
        rows:[["Учебный зачёт","Синтетическая команда","Синтетическая команда","Синтетическая команда"]]
      }]},"");
      document.querySelector("#preview-full-text").innerHTML =
        FFTONewsBlocks.render(fixturesEditor.getPreview(), [], {preview:true});
    });
    const fallback = page.locator("#preview-full-text .news-block-table-wrap");
    assert.equal(await fallback.getAttribute("tabindex"),"0");
    if (width < 500) assert(await fallback.evaluate(el=>el.scrollWidth>el.clientWidth));
    assert.deepEqual(errors,[]);
    await page.close();
    console.log("OK: structured news admin, " + width + "px");
  }
} finally { await browser.close(); }
