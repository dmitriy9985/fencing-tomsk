/* Локальный импорт результатов: только значения из таблицы; без сети и записи в базу. */
(() => {
  "use strict";
  const limits = Object.freeze({ bytes: 2 * 1024 * 1024, rows: 1000, columns: 32, archiveBytes: 16 * 1024 * 1024, partBytes: 4 * 1024 * 1024 });
  const clean = (x) => String(x ?? "").replace(/\s+/gu, " ").trim();
  const fold = (x) => clean(x).normalize("NFC").toLocaleLowerCase("ru").replace(/ё/g, "е");
  const fail = (text) => { throw new Error(text); };
  const labels = {
    place: ["место", "место в протоколе", "итоговое место", "place"],
    participant_name: ["участник", "спортсмен", "фио", "ф.и.о.", "фамилия имя", "команда", "название команды", "спортсмен/команда", "участник/команда", "участник или команда", "participant_name"],
    participant_city: ["город / регион", "город/регион", "регион", "город", "город участника", "город команды", "participant_city", "city"],
    competition_format: ["формат", "формат соревнований", "формат соревнования", "личные/командные", "competition_format"],
    age_category: ["возраст", "категория", "возрастная категория", "возрастная группа", "age_category"],
    weapon: ["оружие", "вид оружия", "дисциплина", "weapon"],
    team_members: ["состав", "состав команды", "участники команды", "team_members"]
  };
  const aliases = new Map(Object.entries(labels).flatMap(([k, all]) => all.map(v => [v, k])));
  function city(x) {
    const origin = clean(x);
    if (origin.includes("/")) return origin;
    const value = origin.replace(/^(?:г\.\s*|г\s+|город\s+)/iu, "").trim();
    return fold(value) === "томск" ? "Томск" : value;
  }
  function entryKey(x) {
    return JSON.stringify([x.participant_name, city(x.participant_city), x.weapon, x.age_category, x.competition_format || "individual"].map(fold));
  }
  function preview(matrix, existing = [], options = {}) {
    const rows = [], errors = [];
    if (!Array.isArray(matrix) || !matrix.length) return {rows, errors:["Файл пуст."]};
    if (matrix.length > limits.rows + 1) return {rows, errors:["Не более 1000 строк данных на один файл."]};
    if (!Array.isArray(matrix[0]) || matrix[0].length > limits.columns) return {rows, errors:["Допустимо не более 32 столбцов."]};
    const names = matrix[0].map(fold), cols = new Map();
    names.forEach((value,i) => {
      const field = aliases.get(value);
      if (!field) return;
      if (cols.has(field)) errors.push("Повтор заголовка: " + labels[field][0] + ".");
      cols.set(field,i);
    });
    for (const k of ["place","participant_name","participant_city"]) if (!cols.has(k)) errors.push("Нет столбца «" + labels[k][0] + "».");
    if (errors.length) return {rows,errors};
    const known = new Map(existing.map(x => [entryKey(x), "в существующих результатах"]));
    const fallbackTeam = ["команда","название команды"].includes(names[cols.get("participant_name")]);
    for (let i=1; i<matrix.length; i++) {
      const cells = matrix[i] ?? [];
      if (!Array.isArray(cells) || cells.length > limits.columns) { errors.push("Строка "+(i+1)+": недопустимое число столбцов."); continue; }
      if (!cells.some(x => clean(x))) continue;
      const start = errors.length, err = msg => errors.push("Строка " + (i+1) + ": " + msg + ".");
      const get = k => clean(cells[cols.get(k)]);
      if (cells.slice(names.length).some(x => clean(x))) err("значения за пределами заголовков");
      const f = fold(get("competition_format"));
      const fmt = ["team","команды","командные","командный","командное","команда"].includes(f) ? "team" :
        ["individual","личные","личный","личное","личка","индивидуальный"].includes(f) ? "individual" :
          !f ? (fallbackTeam ? "team" : "individual") : null;
      const placeText = get("place"), place = Number(placeText);
      const entry = { place, participant_name:get("participant_name"), participant_city:city(get("participant_city")),
        age_category:get("age_category"), competition_format:fmt, weapon:get("weapon"),
        team_members:String(cells[cols.get("team_members")] ?? "").split(/[,;\n|]/).map(clean).filter(Boolean) };
      if (!/^\d{1,3}$/.test(placeText) || place < 1 || place > 999) err("место должно быть целым числом от 1 до 999");
      if (!fmt) err("неизвестный формат: укажите «личные» или «командные»");
      if (!entry.participant_name || !entry.participant_city) err("укажите участника/команду и город или регион");
      if (entry.participant_name.length>300 || entry.participant_city.length>150 || entry.weapon.length>100 || entry.age_category.length>150) err("слишком длинное значение в одном из полей");
      if (entry.team_members.length && fmt !== "team") err("состав допустим только для командных результатов");
      if (entry.team_members.length>30 || entry.team_members.some(x=>x.length>300)) err("превышен размер состава команды");
      for (const value of [...cols.keys()].map(get)) {
        if (/^[=+@]/.test(value) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) { err("формулы и управляющие символы не поддерживаются"); break; }
      }
      const key = entryKey(entry);
      if (known.has(key) && !options.revision) err("дубликат (" + known.get(key) + ")");
      if (errors.length === start) { rows.push(options.revision?{...entry,source_row:i+1,source_page:null}:entry); known.set(key,"строка "+(i+1)); }
    }
    if (!rows.length && !errors.length) errors.push("В файле нет строк с результатами.");
    return {rows,errors};
  }
  function csv(source) {
    let text = source.replace(/^\uFEFF/, ""), sep;
    const hint = text.match(/^sep=([;,\t])\r?\n/i);
    if (hint) {sep=hint[1]; text=text.slice(hint[0].length);}
    if (!sep) {
      const counts=new Map([[";",0],[",",0],["\t",0]]); let quoted=false;
      for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted && text[i+1]==='"'){i++;continue;}quoted=!quoted;}
        if(!quoted){if(c==="\n"||c==="\r")break;if(counts.has(c))counts.set(c,counts.get(c)+1);}}
      sep=[...counts].sort((a,b)=>b[1]-a[1])[0][0];
    }
    const result=[]; let row=[], s="", quoted=false, close=false;
    const cell=()=>{row.push(s);s="";close=false;if(row.length>limits.columns) fail("В файле более 32 столбцов.");};
    const line=()=>{cell();result.push(row);row=[];if(result.length>limits.rows+1)fail("Не более 1000 строк данных на файл.");};
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(quoted){if(c==='"'){if(text[i+1]==='"'){s+='"';i++;}else{quoted=false;close=true;}}else{s+=c;}continue;}
      if(c===sep)cell();else if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;line();}
      else if(c==='"'&&!s&&!close)quoted=true;
      else if(close||c==='"')fail("CSV: некорректные кавычки в строке "+(result.length+1)+".");
      else s+=c;
    }
    if(quoted)fail("CSV: в конце файла не закрыты кавычки.");
    if(row.length || s || close)line();
    return result;
  }
  // A bounded OOXML values reader, not a general workbook engine. Use the platform
  // inflater, never execute formulas, fetch external relationships, or extract files.
  const xmlNs="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const relNs="http://schemas.openxmlformats.org/package/2006/relationships";
  const docRel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const dec=new TextDecoder("utf-8",{fatal:true});
  const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
  function crc32(bytes){let sum=0xffffffff;for(const b of bytes)sum=crcTable[(sum^b)&255]^(sum>>>8);return (~sum)>>>0;}
  function zip(bytes) {
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength), U=(o)=>v.getUint32(o,true), S=(o)=>v.getUint16(o,true);
    const bad=()=>fail("Повреждённая или неподдерживаемая структура XLSX.");
    let end=bytes.length-22;
    for(;end>=Math.max(0,bytes.length-65557);end--)if(U(end)===0x06054b50 && end+22+S(end+20)===bytes.length)break;
    if(end<0||end<bytes.length-65557||S(end+4)||S(end+6))bad();
    const count=S(end+10), offset=U(end+16), listed=U(end+12);
    if(!count||count>256||S(end+8)!==count||offset+listed!==end)bad();
    const parts=new Map();let at=offset, budget=0;
    for(let i=0;i<count;i++){
      if(at+46>end||U(at)!==0x02014b50)bad();
      const f=S(at+8), method=S(at+10), crc=U(at+16), comp=U(at+20), size=U(at+24), n=S(at+28), extra=S(at+30), comment=S(at+32), loc=U(at+42);
      if(f&1||![0,8].includes(method)||S(at+34)||at+46+n+extra+comment>end||loc+30>offset||U(loc)!==0x04034b50)bad();
      const name=dec.decode(bytes.subarray(at+46,at+46+n)), localNameLen=S(loc+26), data=loc+30+localNameLen+S(loc+28);
      if(name.startsWith("/")||name.includes("\\")||name.split("/").includes("..")||parts.has(name)||data+comp>offset||
        S(loc+8)!==method||S(loc+6)!==f||dec.decode(bytes.subarray(loc+30,loc+30+localNameLen))!==name)bad();
      budget+=size;if(size>limits.partBytes||budget>limits.archiveBytes)fail("Книга слишком велика после распаковки.");
      parts.set(name,{size,crc,comp,method,data});at+=46+n+extra+comment;
    }
    if(at!==end)bad();
    if([...parts.keys()].some(n=>/vbaProject\.bin$/i.test(n)))fail("Книги с макросами не поддерживаются.");
    return {has:name=>parts.has(name), async get(name) {
      const p=parts.get(name);if(!p)bad();
      const packed=bytes.subarray(p.data,p.data+p.comp);let result;
      if(p.method===0){if(p.size!==p.comp)bad();result=packed;}
      else {
        if(typeof DecompressionStream==="undefined")fail("Для открытия XLSX обновите браузер или сохраните таблицу как CSV UTF-8.");
        let inflater;
        try{inflater=new DecompressionStream("deflate-raw");}catch{fail("Браузер не поддерживает распаковку XLSX. Сохраните таблицу как CSV UTF-8.");}
        const reader=new Blob([packed]).stream().pipeThrough(inflater).getReader();result=new Uint8Array(p.size);let used=0;
        try{while(true){const {done,value}=await reader.read();if(done)break;if(used+value.byteLength>p.size){await reader.cancel();bad();}result.set(value,used);used+=value.byteLength;}}finally{reader.releaseLock();}
        if(used!==p.size)bad();
      }
      if(crc32(result)!==p.crc)bad();
      return dec.decode(result);
    }};
  }
  async function xlsx(bytes){
    const files=zip(bytes);
    async function part(path,root,ns=xmlNs){
      const txt=await files.get(path);
      if(/<!DOCTYPE|<!ENTITY/i.test(txt))fail("Внешние сущности в XML не поддерживаются.");
      const xml=new DOMParser().parseFromString(txt,"application/xml");
      if(xml.documentElement.localName!==root||xml.documentElement.namespaceURI!==ns)fail("Не удалось прочитать раздел XLSX: "+root+".");
      return xml.documentElement;
    }
    const items=(el,name,ns=xmlNs)=>Array.from(el?.children??[]).filter(n=>n.localName===name&&n.namespaceURI===ns);
    const child=(el,name)=>items(el,name)[0];
    const val=(el)=>items(el,"t").map(x=>x.textContent).join("")+items(el,"r").map(x=>child(x,"t")?.textContent??"").join("");
    const book=await part("xl/workbook.xml","workbook"), sheets=items(child(book,"sheets"),"sheet");
    if(sheets.length!==1)fail("Оставьте в книге один лист с результатами или сохраните нужный лист как CSV.");
    const rels=items(await part("xl/_rels/workbook.xml.rels","Relationships",relNs),"Relationship",relNs);
    function path(rel){
      if(!rel||rel.getAttribute("TargetMode")==="External")fail("Внешняя или отсутствующая связь в книге XLSX.");
      let name=rel.getAttribute("Target")??"";
      if(name.startsWith("/"))name=name.slice(1);else name="xl/"+name;
      if(!/^xl\/[A-Za-z0-9_./-]+\.xml$/.test(name)||name.split("/").some(x=>!x||x===".."||x==="."))fail("Некорректная ссылка на часть XLSX.");
      return name;
    }
    const sheetId=sheets[0].getAttributeNS(docRel,"id");
    const sheetRel=rels.find(x=>x.getAttribute("Type")===docRel+"/worksheet"&&x.getAttribute("Id")===sheetId);
    const strRel=rels.find(x=>x.getAttribute("Type")===docRel+"/sharedStrings");
    const strings=strRel?items(await part(path(strRel),"sst"),"si").map(val):[];
    const sheet=await part(path(sheetRel),"worksheet"), data=child(sheet,"sheetData");
    if(!data)fail("В книге не найден лист с данными.");
    const matrix=[];let lastR=0;
    for(const row of items(data,"row")){
      const r=Number(row.getAttribute("r")||lastR+1);
      if(!Number.isInteger(r)||r<=lastR||r>limits.rows+1)fail("Не более 1000 строк, номера строк должны возрастать.");
      while(matrix.length<r-1)matrix.push([]);
      const values=[];let lastC=0;
      for(const cell of items(row,"c")){
        const ref=cell.getAttribute("r");
        let col=lastC+1;
        if(ref){const m=/^([A-Z]{1,3})([1-9]\d*)$/.exec(ref);if(!m||Number(m[2])!==r)fail("Некорректный адрес ячейки XLSX.");col=[...m[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);}
        if(col<=lastC||col>limits.columns)fail("В листе более 32 столбцов или нарушен порядок ячеек.");
        lastC=col;
        if(child(cell,"f"))fail("Строка "+r+": формулы не поддерживаются. Вставьте значения вместо формул.");
        const t=cell.getAttribute("t")||"n", v=child(cell,"v")?.textContent??"";
        if(t==="s"){
          if(!/^\d+$/.test(v)||Number(v)>=strings.length)fail("Некорректная текстовая ячейка XLSX.");
          values[col-1]=strings[Number(v)];
        }else if(t==="inlineStr")values[col-1]=val(child(cell,"is"));
        else if(["n","str","b","d"].includes(t))values[col-1]=v;
        else fail("Строка "+r+": ошибка или неподдерживаемый тип ячейки XLSX.");
      }
      matrix.push(values);lastR=r;
    }return matrix;
  }
  async function read(file){
    if(!file || !file.size || file.size>limits.bytes)fail("Выберите непустой файл размером до 2 МиБ.");
    const ext=String(file.name??"").toLowerCase().split(".").pop();
    if(!["csv","xlsx"].includes(ext))fail("Поддерживаются только .xlsx и .csv (UTF-8). Старую книгу .xls сохраните как .xlsx.");
    const bytes=new Uint8Array(await file.arrayBuffer());if(bytes.byteLength>limits.bytes)fail("Превышен размер файла.");
    try{return ext==="xlsx"?await xlsx(bytes):csv(dec.decode(bytes));}
    catch(e){if(e instanceof TypeError || e instanceof RangeError)fail("Не удалось прочитать файл. Проверьте формат XLSX или кодировку CSV UTF-8.");throw e;}
  }
  globalThis.FFTOResultImport=Object.freeze({read,preview,limits});
})();
