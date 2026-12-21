import test from "node:test";
import assert from "node:assert/strict";
import blocks from "../js/news-blocks.js";
import { prepare } from "../tools/prepare-news-inline-rosters.mjs";
const title = "Командные итоги", section = "Составы команд";
const tab = {type:"table", caption:title, headers:["Категория","1-е место","2-е место","3-е место"],
  rows:[["Зачёт А","**«Клуб»** (Город)","Другой","Третий"],["Зачёт Б","Другой","**«Клуб»** (Город)","Третий"]]};
const note = {type:"text", text:"## " + section + "\n\n### 2-е место — «Клуб»\n\nЗачёт Б.\n\nПервый Участник, Второй Участник."};
const source = {version:1,blocks:[tab,{type:"text",text:"Не менять"},note]};
test("guarded draft retains unrelated facts and attaches only to the exact team, rank and category", () => {
  const doc = prepare(source,title,section);
  assert.equal(doc.blocks.length,2);
  assert.equal(source.blocks.length,3);
  assert.deepEqual(doc.blocks[0].rows[0],tab.rows[0]);
  const cell = doc.blocks[0].rows[1][2];
  assert.deepEqual(blocks.splitRoster(cell),{team:tab.rows[1][2],members:["Первый Участник","Второй Участник"]});
  assert.equal(doc.blocks[1].text,"Не менять");
  assert(blocks.validate(doc).ok);
  for (const [from,to] of [["Зачёт Б.","Зачёт В."],["2-е место","1-е место"],["«Клуб»","«Клуб 2»"]]) {
    const bad=structuredClone(source); bad.blocks[2].text=bad.blocks[2].text.replace(from,to);
    assert.throws(()=>prepare(bad,title,section));
  }
  const both=structuredClone(source);both.blocks[0].rows.push([...tab.rows[1]]);
  assert.throws(()=>prepare(both,title,section));
});
test("native disclosure is explicit, safely escaped and keeps old content unchanged", () => {
  const doc=prepare(source,title,section);
  let html=blocks.render(doc,[]);
  assert.equal((html.match(/<details class="news-cell-roster">/g)||[]).length,1);
  assert.match(html, /Состав команды: «Клуб» \(Город\) · 2-е место · Зачёт Б/);
  assert.equal((html.match(/Первый Участник/g)||[]).length,1);
  assert.doesNotMatch(html,/<details[^>]+open/);
  for (const plain of ["Команда\nВторая строка","Команда\nСостав команды: один, два","Состав команды: один","Ещё один; ещё два"]) {
    assert.equal(blocks.splitRoster(plain),null);
  }
  doc.blocks[0].rows[1][2]=blocks.rosterCell("А < Б",["Имя < Второе","Имя & Другое"]);
  html=blocks.render(doc,[]);
  assert.match(html,/Имя &lt; Второе/); assert.match(html,/Имя &amp; Другое/);
  assert.doesNotMatch(html,/Имя < Второе/);
});

test("invalid draft roster cannot be saved, old arbitrary string cells still render verbatim", () => {
  const b=structuredClone(source);b.blocks[0].rows[0][1]="\n**Состав команды:** Спортсмен";
  assert(blocks.validate(b).ok);
  assert(!blocks.validate(b,{authoringRosters:true}).ok);
  assert.match(blocks.render(b,[]),/Спортсмен/);
  assert(!blocks.render(b,[]).includes("<details"));
});
