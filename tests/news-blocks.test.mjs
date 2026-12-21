import test from "node:test";
import assert from "node:assert/strict";
import renderer from "../js/news-blocks.js";

const { validate, render, limits } = renderer;
const siteOrigin = "https://fencing-tomsk.ru";
const storageOrigin = "https://fencing-fixture.supabase.co";
const config = { siteOrigin, storageOrigin };
const body = (...blocks) => ({ version: 1, blocks });
const text = value => ({ type: "text", text: value });
const group = (...paths) => ({ type: "photos", paths });
const table = (caption, headers, rows) => ({ type: "table", caption, headers, rows });
function photo(name, fields = {}) {
  const image_path = `fixture-author/additional/${name}.webp`;
  return { image_path, image_url: `${storageOrigin}/storage/v1/object/public/news-images/${image_path}`, ...fields };
}
const one = photo("one", { caption: "**Первая**", alt_text: 'Изображение "один"' });
const two = photo("two", { caption: "Вторая <фотография>" });

test("shared renderer keeps the ordered blocks, captions, alt and lightbox wiring", () => {
  const doc = body(text("## Итоги"), group(two.image_path, one.image_path),
    table("Места", ["Место", "Команда"], [["3", "Пример"], ["3", "Другой пример"]]), text("Далее — **текст**."));
  const html = render(doc, [one, two], config);
  assert.match(html, /<h2>Итоги<\/h2>/);
  assert.match(html, /Места<\/caption><thead><tr><th scope="col">Место<\/th><th scope="col">Команда<\/th>/);
  assert.match(html, /<tr><td>3<\/td><td>Пример<\/td><\/tr><tr><td>3<\/td><td>Другой пример<\/td><\/tr>/);
  assert.match(html, /role="region" aria-label="Места" tabindex="0"/);
  assert.match(html, /data-columns="2"/);
  assert.equal((html.match(/data-photo-view/g) || []).length, 2);
  assert.match(html, /alt="Изображение &quot;один&quot;"/);
  assert.match(html, /alt="Вторая &lt;фотография&gt;"/);
  assert.match(html, /<figcaption><strong>Первая<\/strong><\/figcaption>/);
  const position = ["Итоги", two.image_path, one.image_path, "<caption>Места", "Далее"].map(fragment => html.indexOf(fragment));
  assert(position.every((index, i) => index >= 0 && (i === 0 || index > position[i-1])));
  assert.deepEqual(doc.blocks[1].paths, [two.image_path, one.image_path]);
});

test("rejects unsupported, invalid, oversized and sparse documents without partial output", () => {
  const invalid = [
    null, undefined, {}, { version: 2, blocks: [text("Текст")] }, body(), body(undefined),
    body({ type: "html", html: "<b>Сырой HTML</b>" }), body(text(" ")), body(text("x".repeat(limits.text + 1))),
    body(...Array.from({ length: limits.blocks + 1 }, () => text("ok"))),
    body(group()), body(group("/images/example.webp")), body(group("a/../b.webp")), body(group("a//b.webp")),
    body(group("https://example.test/x.webp")), body(group("a/%2eb.webp")),
    body(group(...Array.from({ length: limits.photos + 1 }, (_, index) => photo(index).image_path))),
    body(table("", ["Колонка"], [["Ячейка"]])), body(table("Оглавление", [""], [["Ячейка"]])),
    body(table("Оглавление", ["Один", "Два"], [["Только одна"]])),
    body(table("Сводка", ["Всего"], Array(2))), body(table("Сводка", ["Всего"], [[null]])),
    body(table("Сводка", ["Всего"], [["x".repeat(limits.cell + 1)]])), body(text("Текст\u0000"))
  ];
  for (const doc of invalid) {
    assert.equal(validate(doc).ok, false);
    assert.equal(render(doc, [], config), "");
  }
  assert.equal(validate(body(table("Оглавление", ["Колонка"], [[""]]))).ok, true);
  assert.equal(validate(body(text("🌲".repeat(limits.text)))).ok, true);
});

test("matches stored image_path, rejects reused paths and skips missing or duplicate photo records", () => {
  assert.equal(validate(body(group(one.image_path), group(one.image_path))).ok, false);
  assert.equal(validate(body(group(one.image_path, one.image_path))).ok, false);
  assert.equal(validate(body(group(one.image_path)), { paths: new Set([one.image_path]) }).ok, true);
  assert.match(validate(body(group(one.image_path)), { paths: [two.image_path] }).errors.join(), /не относится/);
  const html = render(body(text("Первый"), group(one.image_path, two.image_path, photo("missing").image_path),
    text("Последний")), [one, one, two], config);
  assert.doesNotMatch(html, /one\.webp|missing\.webp/);
  assert.match(html, /Первый.*<div class="news-block-photos" data-columns="1">.*two\.webp.*Последний/);
});

test("does not interpret raw HTML in text, alt, captions, headers or cells", () => {
  const bad = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
  const insecure = "[небезопасно](javascript:alert)";
  const p = { ...one, alt_text: bad, caption: bad + insecure };
  const doc = body(text(bad + "\n" + insecure + "\n[Публичная ссылка](/results/)"), group(p.image_path),
    table(bad, [bad], [[bad]]));
  const html = render(doc, [p], config);
  assert.doesNotMatch(html, /<script|<img src=x|href="javascript:|<th[^>]*><img|<td><script/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<a href="\/results\/">Публичная ссылка<\/a>/);
  assert.equal((html.match(/<img /g) || []).length, 1);
});

test("allows only own raster assets or the matched public object, never signed paths or arbitrary URLs", () => {
  const doc = body(group(one.image_path));
  const bad = [
    "https://outside.test/images/one.webp",
    "https://unrelated.supabase.co/storage/v1/object/public/news-images/" + one.image_path,
    storageOrigin + "/storage/v1/object/public/news-images/" + two.image_path,
    storageOrigin + "/storage/v1/object/sign/news-images/" + one.image_path,
    one.image_url + "?token=hidden", one.image_url + "#other",
    "/images/x.svg", "/images/x.html", "/images/%2Fsecret.webp",
    "//outside.test/images/one.webp", "javascript:alert(1)", "data:image/png;base64,abc",
    "blob:https://fencing-tomsk.ru/temporary"
  ];
  for (const image_url of bad) assert.equal(render(doc, [{ ...one, image_url }], config), "", image_url);
  assert.equal(render(doc, [one], { ...config, resolveImage: () => bad[0] }), "");
  assert.equal(render(doc, [one], { ...config, resolveImage: () => "" }), "");
  assert.match(render(doc, [one], { ...config, resolveImage: () => "/images/synthetic.webp" }),
    /href="https:\/\/fencing-tomsk\.ru\/images\/synthetic\.webp"/);
  const blob = { ...one, image_url: bad.at(-1) };
  assert.match(render(doc, [blob], { ...config, preview: true }), /src="blob:https:\/\/fencing-tomsk\.ru\/temporary"/);
  assert.doesNotMatch(render(doc, [blob], { ...config, preview: true }), /data-photo-view|<a /);
  assert.equal(render(doc, [{ ...one, image_url: "blob:https://outside.test/temp" }], { ...config, preview: true }), "");
});


test("an ambiguous wide table keeps its focusable horizontal scroll and safe strong emphasis", () => {
  const block = table("Пьедестал", ["Код","1-е","2-е","3-е"], [
    ["Пример","**Томский призёр**","<span>Имя</span>","[не ссылка](/results/)"]
  ]);
  const html = render(body(block), [], config);
  assert.match(html, /news-block-scroll-hint[\s\S]*data-columns="4"/);
  assert.match(html, /<td><strong>Томский призёр<\/strong><\/td>/);
  assert.doesNotMatch(html, /\*\*Томский|<span>Имя|href=/);
  assert.match(html, /&lt;span&gt;Имя&lt;\/span&gt;/);
});

test("recognizes podium columns without changing their text or data", () => {
  const block = table("Пьедестал", ["Категория","1-е место","2-е место","3-е места"], [
    ["Команды",  "**Победители** (Томск)", "Омск", "Красноярск; Новосибирск"]
  ]);
  const html = render(body(block), [], config);
  assert.match(html, /news-block-table--podium/);
  assert.equal((html.match(/class="news-podium-medal" data-medal="[123]"/g)||[]).length,3);
  assert.match(html, /<th scope="row" role="rowheader">Команды<\/th>/);
  assert.match(html, /<span class="news-block-card-value"><strong>Победители<\/strong> \(Томск\)<\/span>/);
  assert.match(html, /Красноярск; Новосибирск/);
  assert.doesNotMatch(render(body(table("Обычная",["Параметр","2-е место"],[["А","Строка одна\nСтрока две"]])),[],config),/news-podium/);
});

test("cards reuse table rows, keep literal values, and hide visual column-label copies from accessibility", () => {
  const block = table("Параметры",["Группа","Где <место>","Старт"],
    [["Первая", "Учебный зал", "08:40\n09:00"],["**Вторая**", "", "11:00"]]);
  const html = render(body(block), [], config);
  assert.match(html, /data-compact="cards"/);
  assert.doesNotMatch(html, /news-block-scroll-hint|tabindex|<место>/);
  assert.equal((html.match(/<table/g) || []).length, 1);
  assert.equal((html.match(/Учебный зал/g) || []).length, 1);
  assert.match(html, /<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Группа<\/th>/);
  assert.match(html, /<th scope="row" role="rowheader"><strong>Вторая<\/strong><\/th>/);
  assert.match(html, /class="news-block-card-label" aria-hidden="true">Где &lt;место&gt;<\/span><span class="news-block-card-value">Учебный зал/);
  assert.match(html, /08:40\n09:00/);
  assert.match(html, /class="news-block-card-value"><\/span>/);
  assert.equal(block.rows[1][0], "**Вторая**");
});

test("tables with uncertain row titles, repeated headers or many columns retain their existing layout", () => {
  for (const block of [
    table("Один столбец",["Группа"], [["Первая"]]),
    table("Пустой заголовок строки", ["Категория","Место"], [["","1-е"]]),
    table("Неуникальный заголовок строки", ["Категория","Место"], [["Юниоры","1-е"],["**юниоры**","2-е"]]),
    table("Неуникальный заголовок колонки", ["Категория","Место","место"], [["Юниоры","1-е","2-е"]]),
    table("Слишком много колонок", ["Категория","А","Б","В","Г","Д"], [["Юниоры","1","2","3","4","5"]]),
    table("Имена строк не определены", ["ФИО","Место"], [["Вася","1-е"]])
  ]) {
    const html = render(body(block), [], config);
    assert.doesNotMatch(html, /data-compact=|news-block-card-label/);
    assert.match(html, /role="region" aria-label="[^"]+" tabindex="0"/);
  }
});

test("styles existing medal rosters only for a complete recognized Markdown pattern", () => {
  const markdown = [
    "## Составы команд-призёров",
    "### 1-е место — «Команда А»", "Первая категория.", "Тест Первый, Тест Второй.",
    "### 2-е место — «Команда Б»", "Вторая категория.", "Тест Третий, **Тест Четвёртый**.",
    "### 3-е место — «Команда В»", "Третья категория.", "Тест Пятый, <span>Тест Шестой</span>."
  ].join("\n\n");
  const source = body(text(markdown));
  const html = render(source, [], config);
  assert.equal((html.match(/class="news-roster-medal-card"/g)||[]).length,3);
  assert.equal((html.match(/<li>/g)||[]).length,6);
  assert.match(html, /<h2>Составы команд-призёров<\/h2>/);
  assert.match(html, /Тест Третий<\/li><li><strong>Тест Четвёртый<\/strong>/);
  assert.match(html, /&lt;span&gt;Тест Шестой&lt;\/span&gt;/);
  assert.doesNotMatch(html,/<span>Тест Шестой/);
  assert.equal(source.blocks[0].text,markdown);
  const ordinary = render(body(text(markdown + "\n\nНепредусмотренный абзац.")), [], config);
  assert.doesNotMatch(ordinary,/news-roster-grid/);
  assert.match(ordinary,/Непредусмотренный абзац/);
});
