import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import "../js/results-import.js";
const {read,preview}=globalThis.FFTOResultImport;
const header=["Место","Участник","Город","Оружие","Возрастная категория","Формат","Состав команды"];
const file=(text,name="data.csv")=>Object.assign(new Blob([text]),{name});
test("new and legacy city/region headers preserve the protocol wording", () => {
  const values = ["Томская область", "Красноярский край", "Новосибирская область", "Омская область", "Иркутская область",
    "Северск", "Красноярск", "Томск / Иркутск", "Томская область / Иркутская область"];
  for (const column of ["Город / регион", "Город/регион", "Регион", "Город", "city", "participant_city"]) {
    const imported = preview([["Место", "Команда", column], ...values.map((origin, i) => [i + 1, "Команда " + i, origin])]);
    assert.deepEqual(imported.errors, []);
    assert.deepEqual(imported.rows.map((row) => row.participant_city), values);
  }
  assert.match(preview([["Место", "Участник", "Город", "Регион"]]).errors.join(), /Повтор заголовка/);
});

test("CSV: UTF-8 BOM, semicolon, quotes, multiline roster and blank lines",async()=>{
  const text='\ufeffМесто;Команда;Город;Состав\r\n2;"Сборная ""А""";г. Томск;"Синтетический А.\nСинтетический Б."\r\n\r\n';
  const x=preview(await read(file(text)));
  assert.deepEqual(x.errors,[]);
  assert.deepEqual(x.rows,[{place:2,participant_name:'Сборная "А"',participant_city:"Томск",competition_format:"team",weapon:"",age_category:"",team_members:["Синтетический А.","Синтетический Б."]}]);
});
test("CSV: quoted comma, tab and Excel sep marker",async()=>{
  for(const [text,who] of [['place,participant_name,city\r\n4,"Тест, А.",Томск',"Тест, А."],['Место\tУчастник\tГород\n5\tТест\tТомск',"Тест"],['sep=;\nМесто;Участник;Город\n6;Тест;Томск',"Тест"]]){
    const x=preview(await read(file(text)));assert.deepEqual(x.errors,[]);assert.equal(x.rows[0].participant_name,who);
  }
});
test("CSV structural errors, XLS, wrong encoding, size are rejected before writes",async()=>{
  for(const text of ['Место,Имя\n1,"oops','Место,Имя\n1,Te"st','Место,Имя\n1,"name"x'])await assert.rejects(read(file(text)),/кавычки/i);
  await assert.rejects(read(file("data","book.xls")),/\.xlsx/);await assert.rejects(read(file(new Uint8Array([0xff,0xff]))),/UTF-8/);
  await assert.rejects(read(file("x".repeat(2*1024*1024+1))),/2 МиБ/);
  await assert.rejects(read(file("bad","book.xlsx")),/XLSX/);
});
test("Official positions, ties, categories and 300 entries are retained",()=>{
  const data=Array.from({length:300},(_,i)=>[i===3?3:i+1,"Тест "+i,i%2?"Томск":"Северск","Шпага","Группа А","личные"]);
  const x=preview([header,...data]);assert.deepEqual(x.errors,[]);assert.equal(x.rows.length,300);
  assert.deepEqual(x.rows.slice(1,5).map(r=>r.place),[2,3,3,5]);
  assert.deepEqual(x.rows.filter(r=>r.participant_city==="Северск").slice(0,3).map(r=>r.place),[1,3,5]);
});
test("Duplicate identity ignores official place, case, ё/е and city prefix",()=>{
  const first=[1,"Тест Ёлка","г. Томск","Шпага","12–13","individual"];
  const again=[3," тест елка ","г.Томск","шпага","12–13","личные"];
  const same=preview([header,first,again]);assert.equal(same.rows.length,1);assert.match(same.errors.join(),/Строка 3: дубликат \(строка 2/);
  const known=preview([header,again],same.rows);assert.match(known.errors.join(),/существующих результатах/);
  const distinct=preview([header,first,[...again.slice(0,4),"14–15","личные"],[3,"Тест Ёлка","Кемерово","Шпага","12–13","личные"]]);assert.equal(distinct.rows.length,3);assert.deepEqual(distinct.errors,[]);
});
test("Header validation; precise missing / invalid cells and input limits",()=>{
  assert.match(preview([["Участник"]]).errors.join(),/место/);
  assert.match(preview([["место","place","фио","город"]]).errors.join(),/Повтор/);
  for(const [row,msg] of [[[0,"Тест","Томск"],/место/],[[3.5,"Тест","Томск"],/место/],[[10,"Тест",""],/город/],[[3,"=A2","Томск"],/формулы/],[[1,"Тест","Томск","","","иной"],/формат/],[[1,"Тест","Томск","","","личные","Тест Б."],/состав/]])assert.match(preview([header,row]).errors.join(),msg);
  assert.match(preview([header,...Array(1001).fill([1,"Тест","Томск"])]).errors.join(),/1000/);
});
test("OOXML caller rejects unsupported container before requesting browser DOM",async()=>{
  await assert.rejects(read(file(new Uint8Array(80),"book.xlsx")),/структура XLSX/);
});

// Standard-library ZIP fixture: no external libraries or network. A real, minimal
// OOXML package with workbook relationship, shared string, inline text and numeric cells.

function spreadsheet(mode="ok"){
 const py=[
  "import io, sys, zipfile",
  "from xml.sax.saxutils import escape",
  "ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'",
  "rel='http://schemas.openxmlformats.org/package/2006/relationships'",
  "r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'",
  "mode=sys.argv[1]; b=io.BytesIO()",
  "with zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED) as z:",
  " def put(name, data): z.writestr(name,data.encode('utf-8'))",
  " put('[Content_Types].xml','<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\"/></Types>')",
  " put('_rels/.rels',f'<Relationships xmlns=\"{rel}\"><Relationship Id=\"rId1\" Type=\"{r}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>')",
  " second='<sheet name=\"Другой\" sheetId=\"2\" r:id=\"rId4\"/>' if mode=='multisheet' else ''",
  " put('xl/workbook.xml',f'<workbook xmlns=\"{ns}\" xmlns:r=\"{r}\"><sheets><sheet name=\"Тест\" sheetId=\"1\" r:id=\"rId2\"/>{second}</sheets></workbook>')",
  " put('xl/_rels/workbook.xml.rels',f'<Relationships xmlns=\"{rel}\"><Relationship Id=\"rId2\" Type=\"{r}/worksheet\" Target=\"/xl/worksheets/sheet1.xml\"/><Relationship Id=\"rId3\" Type=\"{r}/sharedStrings\" Target=\"sharedStrings.xml\"/></Relationships>')",
  " put('xl/sharedStrings.xml',f'<sst xmlns=\"{ns}\"><si><r><t>Тестовая</t></r><r><t xml:space=\"preserve\"> фамилия</t></r></si></sst>')",
  " hdr=''.join(f'<c r=\"{c}1\" t=\"inlineStr\"><is><t>{t}</t></is></c>' for c,t in zip('ABC',['Место','Участник','Город']))",
  " f='<f>1+2</f>' if mode=='formula' else ''",
  " put('xl/worksheets/sheet1.xml',f'<worksheet xmlns=\"{ns}\"><sheetData><row r=\"1\">{hdr}</row><row r=\"2\"><c r=\"A2\">{f}<v>3</v></c><c r=\"B2\" t=\"s\"><v>0</v></c><c r=\"C2\" t=\"inlineStr\"><is><t>г. Томск</t></is></c></row></sheetData></worksheet>')",
  " if mode=='size': put('ignored.xml','0'*(4*1024*1024+1))",
  "sys.stdout.buffer.write(b.getvalue())"
 ].join("\n");
 return Array.from(execFileSync("python3",["-c",py,mode]));
}
test("Browser: XLSX through real Blob, native inflater, DOM, shared/inline cells and explicit limits",
 {skip:!process.env.FFTO_IMPORT_PLAYWRIGHT&&"Set FFTO_IMPORT_PLAYWRIGHT to a Playwright module path"},async()=>{
 const { chromium }=await import(process.env.FFTO_IMPORT_PLAYWRIGHT);
 const browser=await chromium.launch({executablePath:process.env.FFTO_IMPORT_CHROMIUM||undefined,headless:true});
 try {
  const page=await browser.newPage();await page.addScriptTag({content:await readFile(new URL("../js/results-import.js",import.meta.url),"utf8")});
  for(const [mode,accept] of [["ok",true],["formula","формулы"],["multisheet","один лист"],["size","велика"]]){
   const x=await page.evaluate(async data=>{const f=new File([new Uint8Array(data)],"результаты.xlsx");
      try { return FFTOResultImport.preview(await FFTOResultImport.read(f)); }catch(e){return String(e.message);} },spreadsheet(mode));
   if(accept===true){assert.deepEqual(x.errors,[]);assert.equal(x.rows[0].place,3);assert.equal(x.rows[0].participant_name,"Тестовая фамилия");assert.equal(x.rows[0].participant_city,"Томск");}
   else assert.ok(typeof x==="string"&&x.toLowerCase().includes(accept),String(x));
  }
 } finally {await browser.close();}
});
