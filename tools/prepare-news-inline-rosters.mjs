// Offline transformation for an explicitly selected article; no network, SQL or publication.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import blocks from "../js/news-blocks.js";

export function prepare(source, caption, heading) {
  function check(test, message) { if (!test) throw new Error(message); }
  check(blocks.validate(source).ok, "Неизвестный формат исходной новости");
  const doc = structuredClone(source);
  const tables = doc.blocks.filter(b => b.type === "table" && b.caption === caption);
  const notes = doc.blocks.filter(b => b.type === "text" && b.text.split(/\r?\n/, 1)[0] === "## " + heading);
  check(tables.length === 1 && notes.length === 1, "Нужны ровно одна таблица и один исходный блок составов");
  const table = tables[0], note = notes[0];
  const paragraphs = note.text.trim().split(/\r?\n[\t ]*\r?\n/u);
  check(paragraphs.length >= 4 && (paragraphs.length - 1) % 3 === 0, "Исходный блок нельзя разобрать без потерь");
  const strip = str => str.replace(/\*\*/g, "").trim();
  const cat = str => strip(str).replace(/\.+$/, "");
  for (let i = 1; i < paragraphs.length; i += 3) {
    const title = /^### ([123])-е место [—–-] (.+)$/u.exec(paragraphs[i]);
    check(title && !/[\n\r]/.test(paragraphs[i+1] + paragraphs[i+2]), "Неожиданная структура раздела");
    const rows = table.rows.filter(r => cat(r[0]) === cat(paragraphs[i+1]));
    const columns = table.headers.flatMap((h, n) => h === title[1] + "-е место" ? [n] : []);
    check(rows.length === 1 && columns.length === 1, "Неоднозначная категория или место");
    const row = rows[0], col = columns[0], value = row[col], team = strip(title[2]);
    check(strip(value) === team || (strip(value).startsWith(team + " (") && /^[^()\n;]+ \([^()\n;]+\)$/u.test(strip(value))),
      "Название команды в таблице не совпадает с исходным составом");
    const members = paragraphs[i+2].replace(/\.$/, "").split(",").map(s => s.trim());
    check(members.every(Boolean) && !members.some(name => /[;#\n]/u.test(name)), "Неразборчивый список участников");
    const next = blocks.rosterCell(value, members);
    check(blocks.splitRoster(next), "Не удалось связать состав с ячейкой");
    row[col] = next;
  }
  doc.blocks.splice(doc.blocks.indexOf(note), 1);
  check(blocks.validate(doc).ok, "Изменение не укладывается в исходный контракт редактора");
  return doc;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output, caption, heading] = process.argv.slice(2);
  if (!input || !output || !caption || !heading) throw new Error("Укажите входной JSON content_blocks, новый выходной файл, заголовок таблицы и раздела");
  const source = JSON.parse(await readFile(input, "utf8"));
  const doc = prepare(source, caption, heading);
  await writeFile(output, JSON.stringify(doc, null, 2) + "\n", {flag:"wx",mode:0o600});
  console.log("Подготовлен только локальный файл; SHA-256 исходных блоков:", createHash("sha256").update(JSON.stringify(source)).digest("hex"));
}
