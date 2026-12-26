(function(){
"use strict";
const api=window.SiteAdmin, $=id=>document.getElementById(id);
const labels={desk:"Рабочий стол",news:"Новости",training:"Тренировки",calendar:"Календарь",tournament:"Материалы турнира",partners:"Партнёры",results:"Результаты",gallery:"Галерея",home:"Главная страница сайта"};
const recordKinds=new Set(["news","calendar","results","gallery","partners","tournament"]);
const validId=x=>/^[1-9]\d*$/.test(String(x??""))&&Number.isSafeInteger(Number(x));
function formatRoute(r){
 const section=Object.hasOwn(labels,r?.section)?r.section:"desk";
 const target=recordKinds.has(section)&&(validId(r?.id)||r?.id==="new"&&section!=="tournament")?"/"+r.id:"";
 const event=target&&["news","results","gallery"].includes(section)&&(validId(r?.event)||r?.event==="none"&&section==="results")?"?event="+r.event:"";
 return "#"+section+target+event;
}
function parseRoute(hash){
 const match=/^#?([a-z]+)(?:\/([1-9]\d*|new))?(?:\?event=([1-9]\d*|none))?$/.exec(String(hash||""));
 if(!match||!Object.hasOwn(labels,match[1]))return {section:"desk",hash:"#desk"};
 const section=match[1],id=match[2],event=match[3];
 if((id&&!recordKinds.has(section))||(id&&id!=="new"&&!validId(id))||(section==="tournament"&&!validId(id))||(event&&(!id||!["news","results","gallery"].includes(section)||event!=="none"&&!validId(event))))return {section:"desk",hash:"#desk"};
 const r={section,id:id==="new"?"new":validId(id)?Number(id):null,event:event==="none"?"none":validId(event)?Number(event):null};
 r.hash=formatRoute(r);return r;
}
function navigate(r){const hash=formatRoute(r);if(location.hash!==hash)location.hash=hash;}
function remember(r){if(r?.id!=null&&r.section!=="desk")api.writeLocal("t3-recent",formatRoute(r));}
function nudge(title,detail){return [title,detail].filter(Boolean).join(" · ");}
function dateLabel(value){return /^\d{4}-\d{2}-\d{2}$/.test(String(value))?value.split("-").reverse().join("."):String(value||"");}
function eventDate(e){
 if(e.date_precision==="month")return [String(e.date_month||"").padStart(2,"0"),e.date_year].filter(Boolean).join(".");
 const a=dateLabel(e.start_date),b=dateLabel(e.end_date);
 return (e.date_precision==="approximate"?"Ориентировочно · ":"")+(a?(b&&b!==a?a+" — "+b:a):"Дата уточняется");
}
function exactDay(e){return e.date_precision!=="month"&&e.date_precision!=="approximate"&&e.start_date&&(!e.end_date||e.end_date===e.start_date)?e.start_date:"";}
function copyProgram(e){
 return {groups:(e.participant_groups||[]).map(g=>({label:g.label,birth_years:g.birth_years})),
   schedule:(e.schedule||[]).map(x=>({date:"",category:x.category,meeting_time:x.meeting_time,start_time:x.start_time,note:x.note})),
   start_time:e.start_time||"",meeting_time:e.meeting_time||"",time_zone:e.time_zone||""};
}
const normalize=x=>String(x??"").normalize("NFC").toLocaleLowerCase("ru").replace(/ё/g,"е").replace(/[_/·–—]/g," ").replace(/\s+/g," ").trim();
const asId=x=>validId(x)?Number(x):null;
function status(p){return p?"Опубликовано":"Черновик";}
function related(c,eventId){
 const eq=x=>Number(x)===Number(eventId);
 const results=c.results.filter(r=>eq(r.event_id)),albums=c.albums.filter(a=>eq(a.event_id));
 const refs=new Map(),add=(id,source)=>{if(!validId(id))return;const key=Number(id);if(!refs.has(key))refs.set(key,[]);refs.get(key).push(source);};
 c.eventNews.filter(x=>eq(x.event_id)).forEach(x=>add(x.news_id,{kind:"direct"}));
 results.forEach(r=>add(r.news_id,{kind:"result",id:r.id,published:r.published,title:r.title}));
 const news=c.news.filter(n=>refs.has(Number(n.id))).map(n=>({...n,sources:refs.get(Number(n.id))}));
 const ids=new Set(c.eventPartners.filter(x=>eq(x.event_id)).map(x=>Number(x.partner_id)));
 const partners=c.partners.filter(p=>ids.has(Number(p.id)));
 return {results,albums,news,partners};
}
function uniqueParts(parts){const seen=new Set();return parts.filter(x=>{const key=normalize(x);if(!key||seen.has(key))return false;seen.add(key);return true;});}
function missingMaterials(c,e,links=related(c,e.id)){
 const preference=(c.requirements||[]).find(x=>Number(x.event_id)===Number(e.id));
 return [!links.results.some(r=>r.published)&&"нет опубликованного результата",!preference?.news_optional&&!links.news.some(n=>n.published)&&"нет опубликованной новости",!preference?.album_optional&&!links.albums.some(a=>a.published)&&"нет опубликованного альбома"].filter(Boolean);
}
function searchIndex(c){
 const out=[],push=(section,id,title,display,keywords,published)=>{if(!validId(id))return;const parts=uniqueParts(display).filter(x=>normalize(x)!==normalize(title));out.push({section,id:Number(id),title:String(title||"Без названия"),description:parts.join(" · "),published,hay:normalize([labels[section],title,id,...parts,...keywords,published==null?"":status(published)].join(" "))});};
 c.events.forEach(e=>push("tournament",e.id,e.title,[eventDate(e),e.location,e.category_label,e.document_title],[e.start_date,e.end_date,e.regulation_url?"положение документы":"","турнир соревнование календарь"],e.published));
 c.results.forEach(r=>push("results",r.id,r.title,[dateLabel(r.competition_date),r.city,r.category,c.events.find(e=>Number(e.id)===Number(r.event_id))?.title],[r.competition_date,"протокол результат"],r.published));
 c.news.forEach(n=>{const ids=new Set([...c.eventNews.filter(x=>Number(x.news_id)===Number(n.id)).map(x=>Number(x.event_id)),...c.results.filter(x=>Number(x.news_id)===Number(n.id)&&x.event_id).map(x=>Number(x.event_id))]);const contexts=c.events.filter(e=>ids.has(Number(e.id))).flatMap(e=>[e.title,e.location]);push("news",n.id,n.title,[dateLabel(n.date),...contexts],[n.date,"новость статья"],n.published);});
 c.albums.forEach(a=>push("gallery",a.id,a.title,[dateLabel(a.event_date),...c.events.filter(e=>Number(e.id)===Number(a.event_id)).flatMap(e=>[e.title,e.location])],[a.event_date,"альбом фото"],a.published));
 c.partners.forEach(p=>{const ids=new Set(c.eventPartners.filter(link=>Number(link.partner_id)===Number(p.id)).map(link=>Number(link.event_id)));push("partners",p.id,p.name,c.events.filter(e=>ids.has(Number(e.id))).flatMap(e=>[e.title,e.location]),["партнер логотип"],null);});
 return out;
}
function searchMatches(index,q){const tokens=normalize(q).split(" ").filter(Boolean);return tokens.length?index.filter(x=>tokens.every(t=>x.hay.includes(t))):index;}
window.FFTOAdminRoute=Object.freeze({labels,parse:parseRoute,format:formatRoute,navigate,remember,exactDay,eventDate,copyProgram,related,missingMaterials,searchIndex,searchMatches});
if(!api||!$("desk-content"))return; // pure functions also usable by offline tests

let catalog=null,request=0,searchRequest=0,searchRows=[],selectedSearch=-1,searchTrigger=null,eventActive=null,mutation=false;
const specs=[
 ["events","competition_events","id,title,start_date,end_date,date_precision,date_month,date_year,sort_date,location,category_label,weapon_label,published,result_scope,status_override,regulation_url,document_title,document_url,schedule,time_zone,updated_at",["id"]],
 ["results","competition_results","id,event_id,news_id,title,competition_date,date_label,city,category,protocol_url,published,result_scope,updated_at",["id"]],
 ["news","news","id,title,date,published,updated_at",["id"]],
 ["albums","gallery_albums","id,event_id,title,event_date,published,updated_at",["id"]],
 ["partners","competition_partners","id,name,website_url,updated_at",["id"]],
 ["eventPartners","competition_event_partners","event_id,partner_id",["event_id","partner_id"]],
 ["eventNews","competition_event_news","event_id,news_id",["event_id","news_id"]],
 ["requirements","competition_event_material_requirements","event_id,news_optional,album_optional,updated_at",["event_id"]]
];
async function readAll(client,table,fields,keys){
 const records=[];const limit=200;
 for(let offset=0;offset<100000;offset+=limit){
  let q=client.from(table).select(fields);
  for(const k of keys)q=q.order(k);
  const {data,error}=await q.range(offset,offset+limit-1);if(error)throw error;
  if(!Array.isArray(data))throw Error("Некорректный список "+table);
  records.push(...data);if(data.length<limit)return records;
 }
 throw Error("Список превышает лимит. Сузьте выборку перед продолжением.");
}
async function readCatalog(){
 const client=api.getClient(),user=api.getUser();if(!client||!user)throw Error("Сессия завершена.");
 const auth=await client.from("admin_users").select("user_id").eq("user_id",user.id).maybeSingle();
 if(auth.error||!auth.data)throw Error("Доступ администратора не подтверждён.");
 const rows=await Promise.all(specs.map(async([key,table,fields,keys])=>[key,await readAll(client,table,fields,keys)]));
 if(client!==api.getClient()||user.id!==api.getUser()?.id)throw Error("Сессия изменилась.");
 return Object.fromEntries(rows);
}
function node(tag,text,cls){return api.createElement(tag,{text,className:cls});}
function btn(text,fn,cls="button button-secondary button-small"){const b=node("button",text,cls);b.type="button";b.addEventListener("click",fn);return b;}
function anchor(text,route,cls="button button-secondary button-small"){const a=node("a",text,cls);a.href=formatRoute(route);return a;}
function chip(text){return node("span",text,"tag");}
function card(name,body){const p=node("section",null,"panel t3-card");p.append(node("h3",name),body);return p;}
function actionList(items){const list=node("div",null,"t3-actions");list.append(...items);return list;}
function itemRow(title,desc,actions,statusText){const row=node("article",null,"t3-row");const text=node("div",null,"t3-row-content");text.append(node("strong",title));if(desc)text.append(node("p",desc,"muted"));if(statusText)text.append(chip(statusText));row.append(text,actionList(actions||[]));return row;}
function empty(text){return node("p",text,"muted");}
function listRows(rows,text){const list=node("div",null,"t3-list");list.append(...(rows.length?rows:[empty(text)]));return list;}
function safeExternal(url){try{const u=new URL(url);return ["http:","https:"].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function external(text,url){const a=node("a",text,"button button-secondary button-small");a.href=safeExternal(url);a.target="_blank";a.rel="noopener noreferrer";return a;}
function draftRoute(d){
 const raw=String(d.key),parts=raw.split("@");
 if(d.section==="gallery"){
  if(!parts[0].startsWith("album:"))return {section:"gallery"};
  parts[0]=parts[0].slice(6);
 }
 if(!["news","results","calendar","gallery","partners"].includes(d.section))return null;
 const id=parts[0]==="new"?"new":asId(parts[0]);if(!id)return null;
 return {section:d.section,id,event:asId(parts[1])};
}
function recordTitle(c,section,id){const mapping={news:c.news,calendar:c.events,results:c.results,gallery:c.albums,partners:c.partners};const row=mapping[section]?.find(r=>Number(r.id)===Number(id));return row?.title||row?.name||"";}
function renderDesk(c){
 const root=$("desk-content");root.replaceChildren();
 const recent=parseRoute(api.readLocal("t3-recent"));
 const quick=actionList([
  ...(recent.id?[anchor("Продолжить · "+(recordTitle(c,recent.section,recent.id)||labels[recent.section]),recent,"button button-primary")]:[]),
  anchor("Итоги турнира",{section:"calendar"},"button button-primary"),anchor("Создать событие",{section:"calendar",id:"new"}),
  anchor("Добавить новость",{section:"news",id:"new"}),anchor("Изменить тренировку",{section:"training"}),btn("Поиск · ⌘K",openSearch)
 ]);
 root.append(card("Быстрые действия",quick));
 const today=api.todayAsInputValue(),upcoming=c.events.filter(e=>e.sort_date&&(e.end_date||e.sort_date)>=today&&e.status_override!=="cancelled").sort((a,b)=>String(a.sort_date).localeCompare(String(b.sort_date))).slice(0,8);
 const needs=c.events.filter(e=>e.published&&e.start_date&&(e.end_date||e.start_date)<today&&e.status_override!=="cancelled").sort((a,b)=>String(b.start_date).localeCompare(String(a.start_date))).map(e=>({e,missing:missingMaterials(c,e)})).filter(({missing})=>missing.length).slice(0,8);
 const drafts=searchIndex(c).filter(r=>r.published===false).sort((a,b)=>a.title.localeCompare(b.title,"ru"));
 const local=(api.listLocalDrafts?.()||[]).map(d=>({d,route:draftRoute(d)})).filter(x=>x.route);
 const draftList=[...local.map(({d,route})=>itemRow(recordTitle(c,route.section,route.id)||labels[route.section],"Локальный несохранённый черновик", [anchor("Восстановить",route)],"В этой вкладке")),
  ...drafts.slice(0,12).map(r=>itemRow(r.title,r.description,[anchor("Открыть",{section:r.section==="tournament"?"calendar":r.section,id:r.id})],"Черновик"))];
 if(drafts.length>12)draftList.push(empty("Ещё "+(drafts.length-12)+" черновиков доступны через общий поиск."));
 root.append(card("Незавершённые задачи · проверить комплект",listRows(needs.map(({e,missing})=>itemRow(e.title,nudge(eventDate(e),missing.join("; ")),[anchor("Материалы",{section:"tournament",id:e.id})])),"Нет завершённых турниров с неполным опубликованным комплектом по доступным данным.")));
 root.append(card("Черновики",listRows(draftList,"Черновиков нет.")));
 root.append(card("Ближайшие турниры",listRows(upcoming.map(e=>itemRow(e.title,nudge(eventDate(e),e.location),[anchor("Материалы",{section:"tournament",id:e.id})],status(e.published))),"Ближайшие турниры не найдены.")));
}
function selectLink(label,choices,action){
 const wrap=node("div",null,"t3-link-select");const field=node("label",label);const select=document.createElement("select");select.append(new Option("Выберите существующую запись",""));choices.forEach(x=>select.add(new Option(x.title||x.name+"",String(x.id))));
 field.append(select);const button=btn("Привязать",()=>{const selected=choices.find(x=>String(x.id)===select.value);if(selected)action(selected);});button.disabled=true;select.addEventListener("change",()=>button.disabled=!select.value||mutation);wrap.append(field,button);return choices.length?wrap:empty("Нет подходящих непривязанных записей.");
}
async function linkOne(e,kind,m,attach){
 if(mutation)return;
 if(!attach){
  const risk=kind==="partner"?"Партнёр перестанет отображаться у этого турнира и связанных опубликованных материалов. Остальные турниры партнёра не изменятся.":kind==="album"?"Будет снята привязка альбома к этому турниру. Фото и сам альбом останутся.":"Снимается только прямая связь с турниром. Связь через протокол, если есть, останется; новость не удаляется.";
  if(!confirm(risk+" Продолжить?"))return;
 }
 mutation=true;api.setSectionBusy("tournament",true);let accepted=false;
 try{
 const saved=await api.saveOperation("t3-link:"+e.id+":"+kind+":"+m.id+":"+attach,"event_link",{event_id:e.id,event_expected:e.updated_at,kind,material_id:m.id,material_expected:m.updated_at,attach});
 accepted=true;const feedback=$("tournament-feedback");feedback.hidden=false;feedback.textContent=saved.changed?"Связь сохранена.":"Связь уже находится в требуемом состоянии.";feedback.className="message success";
 }catch(error){const feedback=$("tournament-feedback");feedback.hidden=false;feedback.textContent=api.readableError(error,"Не удалось изменить связь. Обновите данные, повтор не создаст дубль.");feedback.className="message error";}
 finally{mutation=false;api.setSectionBusy("tournament",false);if(accepted||eventActive===e.id)await activateTournament(e.id);}
}
function requirementScope(eventId,kind){return "t3-requirement:"+eventId+":"+kind;}
function requirementPending(eventId,kind){const pending=api.readLocal("operation:"+requirementScope(eventId,kind));try{const p=JSON.parse(pending?.payload);if(pending.operation==="event_requirement"&&p.event_id===eventId&&p.kind===kind)return p;}catch{}return null;}
async function saveRequirement(e,kind,optional,preference){
 if(mutation)return;mutation=true;api.setSectionBusy("tournament",true);
 const key=requirementScope(e.id,kind),payload=requirementPending(e.id,kind)||{event_id:e.id,event_expected:e.updated_at,kind,optional,expected:preference?.updated_at??null};
 const controls=[...$("tournament-content").querySelectorAll('[data-material-requirement]')];controls.forEach(b=>b.disabled=true);
 const feedback=$("tournament-feedback");feedback.hidden=false;
 try{await api.saveOperation(key,"event_requirement",payload);feedback.textContent="Требование к материалам сохранено. Публикация не изменена.";feedback.className="message success";}
 catch(error){feedback.textContent=api.readableError(error,"Не удалось подтвердить отметку. Повторите проверку, не меняя другие данные.");feedback.className="message error";}
 finally{mutation=false;api.setSectionBusy("tournament",false);if(eventActive===e.id)await activateTournament(e.id);}
}
function requirementControl(e,kind,preference){
 const optional=Boolean(preference?.[kind+"_optional"]),pending=requirementPending(e.id,kind),wrap=node("div",null,"t3-requirement");
 const button=btn(pending?"Проверить сохранение отметки":optional?"Сделать обязательными":"Отметить необязательными",()=>saveRequirement(e,kind,!optional,preference));button.dataset.materialRequirement=kind;button.setAttribute("aria-label",(kind==="news"?"Новости: ":"Альбомы: ")+button.textContent);
 wrap.append(chip(optional?"Необязательные":"Обязательные"),button);if(pending)wrap.append(empty("Исход предыдущей операции уточняется."));
 return wrap;
}
function renderTournament(c,id){
 const root=$("tournament-content"),e=c.events.find(x=>Number(x.id)===Number(id));root.replaceChildren();
 if(!e){root.append(empty("Турнир не найден или недоступен."),anchor("К календарю",{section:"calendar"}));return;}
 eventActive=e.id;const linked=related(c,id),preference=c.requirements.find(r=>Number(r.event_id)===Number(id));
 const header=node("section",null,"panel t3-tournament-head");header.append(node("p","Турнир №"+e.id,"eyebrow"),node("h2",e.title),node("p",nudge(eventDate(e),e.location),"muted"),chip(status(e.published)),chip(e.result_scope==="away"?"Выезд":e.result_scope==="ffto"?"ФФТО":"Тип не подтверждён"),actionList([anchor("Изменить событие",{section:"calendar",id:e.id}),anchor("Календарь",{section:"calendar"}),btn("Обновить комплект",()=>activateTournament(e.id))]));
 header.append(empty("Отметки необязательности влияют только на список незавершённых задач; материалы остаются доступными."));
 root.append(header);
 const resultBody=listRows(linked.results.map(r=>itemRow(r.title,nudge(dateLabel(r.competition_date),r.city),[anchor("Открыть",{section:"results",id:r.id}),anchor("Снять связь в редакторе",{section:"results",id:r.id,event:"none"})],status(r.published))),"Протоколы ещё не добавлены.");
 resultBody.prepend(actionList([anchor("+ Новый протокол",{section:"results",id:"new",event:e.id},"button button-primary")]));
 resultBody.append(selectLink("Добавить существующий самостоятельный протокол",c.results.filter(r=>!r.event_id),r=>navigate({section:"results",id:r.id,event:e.id})),empty("Привязка протокола выполняется через редактор и проверку организатора/архива."));
 root.append(card("Результаты · "+linked.results.length,resultBody));
 const newsBody=listRows(linked.news.map(n=>{
  const direct=n.sources.some(x=>x.kind==="direct"),derived=n.sources.filter(x=>x.kind==="result"),publishedResult=derived.some(x=>x.published);
  const note=[direct?"Прямая связь в админке":null,...derived.map(x=>"Протокол №"+x.id),!publishedResult?"Публичный путь появится после связанного опубликованного результата; прямая связь сама по себе не публикуется.":null].filter(Boolean).join(" · ");
  return itemRow(n.title,nudge(dateLabel(n.date),note),[anchor("Открыть",{section:"news",id:n.id}),...(direct?[btn("Снять прямую связь",()=>linkOne(e,"news",n,false))]:[])],status(n.published));
 }),"Связанные новости пока не добавлены.");
 newsBody.prepend(requirementControl(e,"news",preference),actionList([anchor("+ Новая новость",{section:"news",id:"new",event:e.id},"button button-primary")]));
 newsBody.append(selectLink("Прямая связь с существующей новостью",c.news.filter(n=>!linked.news.some(x=>Number(x.id)===Number(n.id)&&x.sources.some(s=>s.kind==="direct"))),n=>linkOne(e,"news",n,true)),empty("Одна новость может быть связана с несколькими турнирами; публикация независима от протокола."));
 root.append(card("Новости · "+linked.news.length,newsBody));
 const albumBody=listRows(linked.albums.map(a=>itemRow(a.title,dateLabel(a.event_date),[anchor("Открыть",{section:"gallery",id:a.id}),btn("Снять связь",()=>linkOne(e,"album",a,false))],status(a.published))),"Альбомы пока не добавлены.");
 albumBody.prepend(requirementControl(e,"album",preference),actionList([anchor("+ Новый альбом",{section:"gallery",id:"new",event:e.id},"button button-primary")]));
 albumBody.append(selectLink("Привязать самостоятельный альбом",c.albums.filter(a=>!a.event_id),a=>linkOne(e,"album",a,true)));
 root.append(card("Альбомы · "+linked.albums.length,albumBody));
 const docs=[e.regulation_url&&{label:"Положение турнира",url:e.regulation_url,source:"Календарь"},e.document_url&&{label:e.document_title||"Дополнительный документ",url:e.document_url,source:"Календарь"},...linked.results.filter(r=>r.protocol_url).map(r=>({label:r.title,url:r.protocol_url,source:"Протокол №"+r.id}))].filter(x=>x&&safeExternal(x.url));
 const docBody=listRows(docs.map(d=>itemRow(d.label,d.source,[external("Открыть документ",d.url)])),"Положение, дополнительный документ и ссылки на протоколы не указаны.");
 docBody.append(actionList([anchor("Редактировать документы события",{section:"calendar",id:e.id})]));
 root.append(card("Документы · "+docs.length,docBody));
 const partnerBody=listRows(linked.partners.map(p=>itemRow(p.name,"Единая запись партнёра · связь с этим турниром",[anchor("Открыть",{section:"partners",id:p.id}),btn("Снять связь",()=>linkOne(e,"partner",p,false))])),"Партнёры пока не добавлены.");
 partnerBody.append(selectLink("Привязать существующего партнёра",c.partners.filter(p=>!linked.partners.some(x=>Number(x.id)===Number(p.id))),p=>linkOne(e,"partner",p,true)),anchor("Создать партнёра",{section:"partners",id:"new"}),empty("Меняется только одна связь; остальные турниры и логотипы партнёра сохраняются."));
 root.append(card("Партнёры · "+linked.partners.length,partnerBody));
}
async function loadFor(kind,id){
 const token=++request,root=$(kind==="desk"?"desk-content":"tournament-content");root.replaceChildren(empty("Загружаем актуальные записи…"));
 try{const data=await readCatalog();if(token!==request)return;catalog=data;if(kind==="desk")renderDesk(data);else renderTournament(data,id);}
 catch(error){if(token!==request)return;root.replaceChildren(empty("Не удалось получить полный список. "+api.readableError(error,"Проверьте доступ и наличие миграции T3.")));root.append(btn("Повторить",()=>loadFor(kind,id)));}
}
function activateTournament(id){if(validId(id))return loadFor("tournament",Number(id));}
api.registerSection("desk",{activate:()=>loadFor("desk"),discardChanges(){request++;},reset(){catalog=null;request++;$("desk-content").replaceChildren();}});
api.registerSection("tournament",{activate(){},openRoute:r=>activateTournament(r.id),discardChanges(){request++;eventActive=null;},reset(){catalog=null;request++;eventActive=null;$("tournament-content").replaceChildren();}});
$("desk-refresh").addEventListener("click",()=>loadFor("desk"));

const dialog=$("admin-search-dialog"),input=$("admin-search-input"),resultList=$("admin-search-results"),hint=$("admin-search-status");
function resetSearch(){searchRows=[];selectedSearch=-1;resultList.replaceChildren();}
function renderSearch(){
 const matches=searchMatches(searchIndex(catalog||{events:[],results:[],news:[],albums:[],partners:[],eventNews:[],eventPartners:[]}),input.value);
 searchRows=matches.slice(0,40);selectedSearch=searchRows.length?0:-1;resultList.replaceChildren();
 searchRows.forEach((r,i)=>{
 const a=anchor(r.title,{section:r.section,id:r.id},"t3-search-result");a.id="admin-search-result-"+i;a.dataset.searchIndex=i;a.setAttribute("role","option");
 a.append(node("small",nudge(labels[r.section],nudge(r.description,r.published==null?"":status(r.published)))));
 a.addEventListener("click",()=>dialog.close());a.addEventListener("focus",()=>{selectedSearch=i;markSelected();});resultList.append(a);
 });
 hint.textContent=matches.length?"Найдено: "+matches.length+(matches.length>40?". Уточните запрос, показаны первые 40.":""):"Совпадений нет.";
 markSelected();
}
function markSelected(){[...resultList.children].forEach((x,i)=>{x.classList.toggle("t3-selected",i===selectedSearch);x.setAttribute("aria-selected",String(i===selectedSearch));});if(selectedSearch>=0)input.setAttribute("aria-activedescendant","admin-search-result-"+selectedSearch);else input.removeAttribute("aria-activedescendant");}
async function openSearch(){
 if(!api.getUser())return;
 if(dialog.open){input.focus();return;}
 searchTrigger=document.activeElement;input.value="";catalog=null;resetSearch();dialog.showModal();input.focus();
 const token=++searchRequest;hint.textContent="Загружаем доступные записи…";
 try{const data=await readCatalog();if(token!==searchRequest||!dialog.open)return;catalog=data;renderSearch();}
 catch(error){if(token!==searchRequest)return;hint.textContent="Поиск недоступен: "+api.readableError(error,"не удалось прочитать список.");}
}
$("admin-search-open").addEventListener("click",openSearch);
$("admin-search-close").addEventListener("click",()=>dialog.close());
input.addEventListener("input",()=>{if(catalog)renderSearch();});
input.addEventListener("keydown",e=>{
 if(["ArrowDown","ArrowUp"].includes(e.key)&&searchRows.length){e.preventDefault();selectedSearch=Math.max(0,Math.min(searchRows.length-1,selectedSearch+(e.key==="ArrowDown"?1:-1)));markSelected();resultList.children[selectedSearch]?.scrollIntoView({block:"nearest"});}
 if(e.key==="Enter"&&selectedSearch>=0){e.preventDefault();const r=searchRows[selectedSearch];dialog.close();navigate({section:r.section,id:r.id});}
});
dialog.addEventListener("close",()=>{searchRequest++;resetSearch();if(searchTrigger?.isConnected)searchTrigger.focus();searchTrigger=null;});
document.addEventListener("keydown",e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"&&api.getUser()){e.preventDefault();openSearch();}});
window.addEventListener("ffto-admin-logout",()=>{catalog=null;searchRequest++;resetSearch();if(dialog.open)dialog.close();});
})();
