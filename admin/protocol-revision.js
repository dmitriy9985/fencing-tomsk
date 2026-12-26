(function(){
"use strict";
const $=id=>document.getElementById(id),el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
function setup({item,entries,apply,isClean,onChange}){
 const panel=$("protocol-revision-panel"),file=$("protocol-revision-file"),out=$("protocol-revision-output"),
 text=$("protocol-pdf-text"),pdf=$("protocol-pdf-fields"),check=$("protocol-revision-check"),use=$("protocol-revision-apply"),cancel=$("protocol-revision-cancel"),
 approval=$("protocol-revision-approval"),history=$("protocol-revision-history");
 if(!panel)return {reset(){},restore(){},snapshot(){return null;},hasPending(){return false;},metadata(){return null;},valid(){return true;}};
 const lib=window.FFTOProtocolRevision;
 let token=0,matrix=null,loc=null,source=null,decisions={},comparison=null,accepted=null,versions=[],pending=false;
 function diff(old,n){return [n.place+"-е",n.participant_name,n.participant_city,n.weapon,n.age_category,n.competition_format==="team"?"команда":"личные",(n.team_members||[]).join(", ")].filter(Boolean).join(" · ");}
 function reset(){
  token++;matrix=loc=source=comparison=accepted=null;decisions={};versions=[];pending=false;
  file.value="";text.value="";pdf.hidden=true;approval.checked=false;out.replaceChildren();use.hidden=true;
  history.replaceChildren();panel.hidden=!item();file.disabled=!item();
 }
 async function load(){
  reset();if(!item())return;
  const id=item().id,gen=token;
  try{
   const {data,error}=await SiteAdmin.getClient().from("competition_result_protocol_versions").select("id,result_id,version_no,source_sha256,source_format,confirmed_at,before_rows,after_rows,provenance").eq("result_id",id).order("version_no",{ascending:false});
   if(gen!==token||item()?.id!==id)return;
   if(error)throw error;versions=data||[];
   for(const v of versions){const d=el("details"),s=el("summary","Версия "+v.version_no+" · "+v.source_format.toUpperCase()+" · "+String(v.confirmed_at).slice(0,10));d.append(s);
    d.append(el("p","Изменено: "+(v.before_rows||[]).length+"; итоговых строк изменения: "+(v.after_rows||[]).length));
    for(const r of v.after_rows||[]){const old=(v.before_rows||[]).find(x=>x.id===r.id);d.append(el("p",(old?diff(old,old)+" → ":"Новая строка: ")+diff(r,r)));}
    history.append(d);}
   if(!versions.length)history.append(el("p","Истории подтверждённых исправлений пока нет."));
  }catch{history.textContent="История недоступна. Исправленная версия заблокирована до повторного открытия.";file.disabled=true;}
 }
 function clearPending(){token++;matrix=loc=source=comparison=null;decisions={};pending=false;file.value="";text.value="";pdf.hidden=true;approval.checked=false;use.hidden=true;}
 cancel.addEventListener("click",()=>{clearPending();out.textContent=accepted?"Ранее проверенное исправление осталось в форме.":"Импорт отменён; строки не изменены.";onChange();});
 file.addEventListener("change",async()=>{
  const f=file.files[0];if(!f)return;
  if(accepted||!isClean()){file.value="";out.textContent="Сначала сохраните или отмените прежние правки; исправление сравнивается с сохранённой версией.";return;}
  if(!approval.checked){file.value="";out.textContent="Подтвердите, что источник допускается к обработке в текущем контуре.";return;}
  token++;const gen=token;pending=true;source=matrix=loc=comparison=null;decisions={};use.hidden=true;out.textContent="Локальное чтение и вычисление SHA-256…";onChange();
  try{
   const src=await lib.source(f);if(gen!==token)return;
   if(versions.some(v=>v.source_sha256===src.source_sha256)){clearPending();out.textContent="Этот файл уже подтверждён: 0 изменений. Повторная запись не требуется.";onChange();return;}
   source=src;
   if(src.source_format==="pdf"){pdf.hidden=false;out.textContent="PDF сохранён только в памяти на время вычисления хеша. Вставьте проверенный локальный текст по страницам в табличном формате.";return;}
   const parsed=await FFTOResultImport.read(f);if(gen!==token)return;matrix=parsed;render();
  }catch(e){if(gen===token)out.textContent=e.message;}
 });
 check.addEventListener("click",()=>{try{if(!source||source.source_format!=="pdf")throw Error("Сначала выберите PDF.");const p=lib.pdfText(text.value);matrix=p.matrix;loc=p.loc;render();}catch(e){matrix=null;comparison=null;use.hidden=true;out.textContent=e.message;}});
 function render(){
  if(!matrix)return;
  const preview=FFTOResultImport.preview(matrix,[],{revision:true});
  out.replaceChildren();use.hidden=true;
  if(preview.errors.length){out.append(el("p","Ошибки в исходных ячейках; ничего не записано."));
   for(const e of preview.errors)out.append(el("p",e));
   out.append(el("p","Исправьте ячейки ниже, затем повторите проверку."));
  }
  // Explicit mapping/edit cells, no inference. Full matrix validated on every review.
  const edit=el("details");edit.append(el("summary","Сопоставление столбцов и исправление ячеек"));
  const table=el("div");table.className="protocol-cells";
  let pg=0;
  function draw(){
   table.replaceChildren();
   const labels=["Место","Участник","Город / регион","Оружие","Возрастная категория","Формат","Состав"];
   const header=el("div");header.className="protocol-cell-row";
   matrix[0].forEach((val,col)=>{const l=el("label","Столбец "+(col+1)),input=el("input");input.value=val??"";input.setAttribute("list","protocol-column-labels");input.addEventListener("change",()=>{matrix[0][col]=input.value;comparison=null;use.hidden=true;});l.append(input);header.append(l);});
   const dl=el("datalist");dl.id="protocol-column-labels";for(const name of labels){const o=el("option");o.value=name;dl.append(o);}header.append(dl);table.append(header);
   matrix.slice(1+pg*10,11+pg*10).forEach((cells,j)=>{const index=1+pg*10+j,line=el("div");line.className="protocol-cell-row";line.append(el("strong","Строка "+(loc?.[index-1]?.row??index+1)));
    matrix[0].forEach((name,col)=>{const l=el("label",name||"Столбец "+(col+1)),input=el("input");input.value=cells[col]??"";input.addEventListener("change",()=>{matrix[index][col]=input.value;comparison=null;use.hidden=true;});l.append(input);line.append(l);});table.append(line);});
   const nav=el("div");FFTOResultEditor.pager(nav,pg,matrix.length-1,10,n=>{pg=n;draw()});table.append(nav);
  }draw();edit.append(table);
  const review=el("button","Проверить исправленные ячейки");review.type="button";review.className="button button-secondary";review.addEventListener("click",()=>{decisions={};render();});edit.append(review);out.append(edit);
  if(preview.errors.length){edit.open=true;comparison=null;return;}
  const incoming=preview.rows.map(r=>loc?.[r.source_row-2]?{...r,source_page:loc[r.source_row-2].page,source_row:r.source_row,original_row:loc[r.source_row-2].row}:r);
  comparison=lib.compare(incoming,item().entries,decisions);
  const c=comparison.changes,counts=Object.fromEntries(["same","changed","new","disputed","ignored"].map(k=>[k,c.filter(x=>x.kind===k).length]));
  out.append(el("p","Без изменений: "+counts.same+" · Изменения: "+counts.changed+" · Новые: "+counts.new+" · Спорные: "+counts.disputed+" · Пропущено: "+counts.ignored+" · Отсутствуют в файле, сохранены: "+comparison.missing.length));
  const list=el("div");list.className="protocol-diff";
  let page=0;function drawDiff(){list.replaceChildren();const ordered=[...c].sort((a,b)=>(a.kind==="disputed"?0:a.kind==="same"?2:1)-(b.kind==="disputed"?0:b.kind==="same"?2:1));
   for(const change of ordered.slice(page*10,page*10+10)){
    const p=el("article");p.append(el("strong",({"same":"Совпадение","changed":"Замена","new":"Новая строка","disputed":"Требуется ручная сверка","ignored":"Пропущено"})[change.kind]+" · строка "+change.source.source_row+(change.source.source_page?" · стр. PDF "+change.source.source_page:"")));
    p.append(el("p",change.before?"До: "+diff(change.before,change.before):"До: —"),el("p","После: "+diff(change.source,change.source)));
    if(change.kind==="disputed"||change.kind==="new"||change.decision!==null){const label=el("label","Решение"),select=el("select");const options=[["",change.kind==="new"?"Новая строка (по умолчанию)":"Выберите вручную"],["ignore","Не добавлять"],["new","Добавить отдельную строку"],...item().entries.map(r=>[String(r.id),"№"+r.id+" · "+diff(r,r)])];for(const [v,t] of options){const o=el("option",t);o.value=v;select.append(o);}select.value=String(change.decision??"");select.addEventListener("change",()=>{if(select.value)decisions[change.source.source_row]=select.value;else delete decisions[change.source.source_row];render();});label.append(select);p.append(label);}
    list.append(p);
   }
   const nav=el("div");FFTOResultEditor.pager(nav,page,ordered.length,10,n=>{page=n;drawDiff()});list.append(nav);
  }drawDiff();out.append(list);
  use.hidden=comparison.issues.length>0||counts.changed+counts.new===0;
  if(counts.changed+counts.new===0&&!counts.disputed)out.append(el("p","Ноль изменений. Сохранение исправленной версии не требуется."));
 }
 use.addEventListener("click",()=>{
  if(!matrix||!source||!comparison||comparison.issues.length||!isClean())return;
  const result=lib.apply(comparison,item().entries);
  if(!result.provenance.length)return;
  // Reattach actual PDF row locator; row indices remain unique for choices.
  if(loc)result.provenance=result.provenance.map(p=>({...p,row:loc[p.row-2]?.row??p.row,page:loc[p.row-2]?.page??p.page}));
  accepted={...source,provenance:result.provenance,reviewedRows:JSON.stringify(result.rows.map(lib.row))};apply(result.rows);clearPending();
  out.textContent="Исправление внесено в форму: "+result.provenance.length+". Проверьте число публичных строк и нажмите «Сохранить». Связанная новость не переписывается автоматически.";file.disabled=true;onChange();
 });
 function restore(value){accepted=value||null;if(accepted){file.disabled=true;out.textContent="Восстановлено проверенное исправление. Повторно проверьте видимость и сохраните или отмените форму.";}}
 return {reset,load,restore,snapshot:()=>accepted,hasPending:()=>pending,metadata:()=>accepted?{source_sha256:accepted.source_sha256,source_format:accepted.source_format,provenance:accepted.provenance}:null,valid:()=>!accepted||accepted.reviewedRows===JSON.stringify(entries().map(lib.row))};
}
window.FFTOProtocolEditor={setup};
})();
