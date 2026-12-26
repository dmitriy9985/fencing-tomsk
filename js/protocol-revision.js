/* A4: local comparison only. No guessed identities, network, file storage or deletion. */
(function(){
"use strict";
const norm=v=>String(v??"").normalize("NFC").trim().replace(/\s+/gu," ");
const key=v=>norm(v).toLocaleLowerCase("ru");
const members=v=>Array.isArray(v)?v.map(norm).filter(Boolean):String(v??"").split(/\r?\n/).map(norm).filter(Boolean);
const row=r=>({id:r.id??null,place:Number(r.place),participant_name:norm(r.participant_name),participant_city:norm(r.participant_city),weapon:norm(r.weapon),age_category:norm(r.age_category),competition_format:r.competition_format==="team"?"team":"individual",team_members:members(r.team_members)});
const identity=r=>[r.participant_name,r.participant_city,r.weapon,r.age_category,r.competition_format].map(key).join("\u001f");
const identical=(a,b)=>JSON.stringify({...row(a),id:null})===JSON.stringify({...row(b),id:null});
async function source(file){
 if(!file||!file.size||file.size>2*1024*1024)throw Error("Выберите непустой файл до 2 МиБ.");
 const extension=String(file.name).toLowerCase().split(".").pop();
 if(!["csv","xlsx","pdf"].includes(extension))throw Error("Допустимые форматы: CSV, XLSX, PDF.");
 const bytes=await file.arrayBuffer();
 if(extension==="pdf"&&!new TextDecoder().decode(bytes.slice(0,5)).startsWith("%PDF-"))throw Error("Файл не является PDF.");
 const sha=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(v=>v.toString(16).padStart(2,"0")).join("");
 // Do not send filename, local path or bytes; file name may itself contain private data.
 return {source_sha256:sha,source_format:extension};
}
function compare(incoming,existing,decisions={}){
 const saved=existing.map(row), rows=incoming.map(r=>({...row(r),source_row:r.source_row,source_page:r.source_page??null}));
 const duplicates=new Map(), used=new Set(), output=[], issues=[];
 for(const x of rows)duplicates.set(identity(x),(duplicates.get(identity(x))||0)+1);
 for(const x of rows){
  const exact=saved.filter(old=>identity(old)===identity(x));
  const similar=saved.filter(old=>key(old.participant_name)===key(x.participant_name));
  const decision=decisions[x.source_row];
  let target=null, kind;
  if(decision==="ignore"){kind="ignored";}
  else if(decision==="new"){kind="new";}
  else if(decision!=null){target=saved.find(old=>String(old.id)===String(decision));if(!target)kind="disputed";}
  else if(duplicates.get(identity(x))>1||exact.length>1)kind="disputed";
  else if(exact.length===1){
   target=exact[0];
   // Any teammate/name/format/region difference requires human match.
   if(!identical({...target,place:x.place},x)) {target=null;kind="disputed";}
  }else if(similar.length)kind="disputed";
  else kind="new";
  if(target){
   if(used.has(target.id)){kind="disputed"; target=null;}
   else{used.add(target.id);kind=identical(target,x)?"same":"changed";}
  }
  if(kind==="disputed")issues.push(x.source_row);
  output.push({kind,source:x,before:target,candidates:similar.length?similar:saved,decision:decision??null});
 }
 // A source row absent from corrected document is never automatically removed.
 const missing=saved.filter(x=>!used.has(x.id));
 // Explicit new rows cannot duplicate exact existing/new rows. A duplicate may
 // be skipped or explicitly mapped to a different real existing ID, never auto-added.
 const finalKeys=new Set(saved.map(identity));for(const change of output){
  if(change.kind==="new"){
   const id=identity(change.source);
   if(finalKeys.has(id)){change.kind="disputed";issues.push(change.source.source_row);}else finalKeys.add(id);
  }
 }
 return {changes:output,missing,issues};
}
function apply(comparison,existing){
 if(comparison.issues.length)throw Error("Сначала разрешите спорные строки.");
 const result=existing.map(row),provenance=[];
 for(const c of comparison.changes){
  if(c.kind==="ignore"||c.kind==="ignored")continue;
  if(c.kind==="changed"){
   const at=result.findIndex(x=>x.id===c.before.id);if(at<0)throw Error("Исходная строка изменилась.");
   result[at]={...row(c.source),id:c.before.id};
  }else if(c.kind==="new")result.push(row(c.source));
  if(c.kind!=="same")provenance.push({row:c.source.source_row,page:c.source.source_page,decision:c.kind,entry_id:c.before?.id??null,manual:c.decision!==null});
 }
 return {rows:result,provenance};
}
// A PDF is not interpreted from coordinates heuristically. Local text extraction
// must yield an explicit TSV header and complete rows. Page markers are supplied
// by the local PDF helper. All ambiguous documents remain a manual-entry task.
function pdfText(text){
 const lines=String(text??"").replace(/\r\n?/g,"\n").split("\n"),matrix=[],loc=[];let page=1,line=0,header=false;
 for(const raw of lines){
  const marker=/^\s*--- PAGE ([1-9]\d*) ---\s*$/.exec(raw);
  if(marker){page=Number(marker[1]);line=0;continue;}
  line++;if(!raw.trim())continue;
  if(!raw.includes("\t"))throw Error("PDF: неоднозначный текст на странице "+page+", строка "+line+". Перенесите ячейки вручную или используйте CSV.");
  const cells=raw.split("\t");
  if(!header){header=true;matrix.push(cells);continue;}
  if(JSON.stringify(cells.map(key))===JSON.stringify(matrix[0].map(key)))continue;
  if(cells.length!==matrix[0].length)throw Error("PDF: число столбцов не совпало, страница "+page+", строка "+line+".");
  matrix.push(cells);loc.push({row:line,page});
 }
 if(matrix.length<2)throw Error("PDF не содержит однозначных табличных строк.");
 return {matrix,loc};
}
globalThis.FFTOProtocolRevision=Object.freeze({source,compare,apply,pdfText,row});
})();
