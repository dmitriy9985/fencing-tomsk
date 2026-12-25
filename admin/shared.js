(function () {
  "use strict";

  const MAX_SOURCE_FILE_SIZE = 10 * 1024 * 1024;
  const MAX_UPLOAD_FILE_SIZE = 5 * 1024 * 1024;
  const MAX_IMAGE_SIDE = 1920;
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const sections = new Map();
  const dirtySections = new Set();
  const busySections = new Set();

  let client = null;
  let user = null;

  window.SiteAdmin = Object.freeze({
    registerSection,
    setSession,
    clearSession,
    activateSection,
    discardSection,
    setDirty,
    setSectionBusy,
    isDirty,
    confirmDiscard,
    getClient: () => client,
    getUser: () => user,
    showMessage,
    hideMessage,
    readableError,
    formatDate,
    todayAsInputValue,
    createElement,
    createStateBlock,
    validateImage,
    prepareImage,
    createStoragePath,
    getPublicUrl,
    saveOperation,hasExactPendingOperation,saveRevision,deleteRevision,showConflict,uploadAsset,bindDraft,clearDraft,stopDraft,readLocal:getStored,writeLocal:setStored,listLocalDrafts
  });

  window.addEventListener("beforeunload", (event) => {
    if (dirtySections.size > 0 || busySections.size > 0) {
      event.preventDefault();
      event.returnValue = "";
    }
  });


  // T2: one account-scoped journal for an in-flight operation. A repeated click uses
  // the same request UUID; no new create may run before the previous outcome is known.
  const pendingOperations = new Map();
  const uploadedFiles = new WeakMap();
  const draftBindings = new Map();
  const prefix = "ffto-admin-t2:";
  const storageKey = key => prefix + (user?.id || "signed-out") + ":" + key;
  function getStored(key) {
    try { const value=sessionStorage.getItem(storageKey(key)); return value ? JSON.parse(value) : null; }
    catch { return null; }
  }
  function setStored(key,value) {
    try { value==null ? sessionStorage.removeItem(storageKey(key)) : sessionStorage.setItem(storageKey(key),JSON.stringify(value)); return true; }
    catch { return false; }
  }
  function listLocalDrafts() {
    if(!user)return [];
    const start=storageKey("draft:");
    try{
      const list=[];
      for(let i=0;i<sessionStorage.length;i++){
        const key=sessionStorage.key(i);if(!key?.startsWith(start))continue;
        const rest=key.slice(start.length),sep=rest.indexOf(":");if(sep<1)continue;
        const record=JSON.parse(sessionStorage.getItem(key));if(record)list.push({section:rest.slice(0,sep),key:rest.slice(sep+1),at:record.at||""});
      }
      return list.sort((a,b)=>String(b.at).localeCompare(String(a.at)));
    }catch{return [];}
  }
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value==="object") return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
    return value;
  }
  function isDefiniteReject(error) {
    // PostgREST 4xx with a PostgreSQL/PGRST code is a definite rejection, not a
    // timeout, fetch failure, proxy 502/503/504 or unavailable connection.
    const code=String(error?.code||"");
    return /^(?:PT409|(?:22|23|42)[A-Z0-9]{3}|PGRST(?:1\d\d|2\d\d))$/.test(code);
  }
  function opError(message, code="T2_UNCERTAIN") { return Object.assign(new Error(message),{code}); }
  function hasExactPendingOperation(scope,operation,payload){
    const key="operation:"+scope,prior=pendingOperations.get(key)||getStored(key);
    return Boolean(prior&&prior.operation===operation&&prior.payload===JSON.stringify(stable(payload)));
  }
  async function saveOperation(scope, operation, payload) {
    if (!client || !user) throw opError("Сессия завершена.","42501");
    const key="operation:"+scope;
    const candidate=JSON.stringify(stable(payload));
    let prior=pendingOperations.get(key)||getStored(key);
    if (prior && (prior.operation!==operation || prior.payload!==candidate)) {
      // Different payload is never sent until the previous request is resolved.
      // Receipt lookup is read-only; do not commit a stale form implicitly.
      const check=await client.rpc("admin_operation_receipt",{p_request_id:prior.id,p_started_at:prior.start,
        p_operation:prior.operation,p_payload:JSON.parse(prior.payload)});
      if(check.error)throw check.error;
      if(check.data?.id!=null){
        pendingOperations.delete(key);setStored(key,null);
        throw opError("Предыдущая операция уже сохранена, ID "+check.data.id+". Откройте свежую запись перед сохранением новых правок.","PT409");
      }
      throw opError("Исход предыдущей операции не подтверждён. Сначала восстановите её данные и повторите именно её; новая запись не создана.");
    }
    if (!prior) {
      prior={id:crypto.randomUUID(),start:new Date().toISOString(),operation,payload:candidate};
      pendingOperations.set(key,prior);
      // Failure to persist does not permit a retry with a different token in this tab.
      if (!setStored(key,prior)) showMessage("Браузер не смог сохранить журнал операции. Не закрывайте вкладку до результата.","error");
    }
    const request={p_request_id:prior.id,p_started_at:prior.start,p_operation:prior.operation,p_payload:JSON.parse(prior.payload)};
    const res=await client.rpc("save_admin_operation",request);
    if (res.error) {
      if (isDefiniteReject(res.error)) {
        pendingOperations.delete(key);setStored(key,null);
      }
      throw res.error;
    }
    if (!res.data || res.data.id==null) throw opError("Ответ сервера не подтвердил ID. Повторите те же данные; сервер проверит журнал.");
    pendingOperations.delete(key);setStored(key,null);
    return res.data;
  }
  async function saveRevision(section,table,existing,fields,scope=null) {
    if (existing && !existing.updated_at) throw opError("Нет версии записи. Обновите список перед сохранением.","PT409");
    const result=await saveOperation(scope || section+":"+table+":"+(existing?.id??"new"),"revision",
      {table,id:existing?.id??null,expected:existing?.updated_at??null,fields,delete:false});
    return result;
  }
  async function deleteRevision(section,table,existing) {
    if (!existing?.updated_at) throw opError("Нет версии записи. Обновите список перед удалением.","PT409");
    return saveOperation(section+":"+table+":delete:"+existing.id,"revision",
      {table,id:existing.id,expected:existing.updated_at,fields:{},delete:true});
  }
  // Show the current server record beside a retained local payload, without replacing
  // the form or taking any new write action.
  async function showConflict(error,table,id,local,anchor,cols="*") {
    if (error?.code!=="PT409" || String(error.message).includes("DEPENDENCIES_PRESENT")) return false;
    let serverRecord=null;
    if(id!=null){
      try { const current=await client.from(table).select(cols).eq("id",id).maybeSingle();if(!current.error)serverRecord=current.data; } catch {}
    }
    anchor.querySelector(".t2-conflict")?.remove();
    const panel=createElement("section",{className:"t2-conflict"});
    panel.style.cssText="border:1px solid #b37316;padding:12px;margin:12px 0;border-radius:8px";
    panel.append(createElement("strong",{text:"Конфликт версий — ваши правки сохранены в форме."}));
    if(error?.message)panel.append(createElement("p",{text:error.message}));
    const grid=createElement("div");grid.style.cssText="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:12px";
    for(const [title,value] of [["Ваши правки",local],["Текущая версия сервера",serverRecord]]){
      const box=createElement("details");box.open=true;
      box.append(createElement("summary",{text:title}));
      const pre=createElement("pre",{text:value==null?"Запись удалена или недоступна":JSON.stringify(value,null,2)});
      pre.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto";box.append(pre);grid.append(box);
    }
    panel.append(grid,createElement("p",{text:"Сверьте версии. Закройте редактор после сохранения копии правок, затем откройте свежую запись. Автоматической перезаписи нет."}));
    anchor.prepend(panel);
    showMessage("Запись изменилась на сервере. Обе версии показаны в редакторе.","error");
    return true;
  }
  // Each prepared file gets one path and retains successful upload status in this tab.
  // A connection loss never causes removal; the exact UUID path is checked on retry.
  async function uploadAsset(bucket,folder,file,baseName="image",fixedPath=null) {
    let entry=uploadedFiles.get(file);
    if(!entry){
      const blob=await prepareImage(file,baseName);
      entry={blob,path:fixedPath||createStoragePath(folder,blob.type),done:false,sent:Boolean(fixedPath),scope:bucket+"/"+folder};
      uploadedFiles.set(file,entry);
    }
    if(entry.scope!==bucket+"/"+folder)throw opError("Файл относится к другому альбому или разделу.");
    if(fixedPath && entry.path!==fixedPath) throw opError("Файл относится к другой операции.");
    const storage=client.storage.from(bucket);
    if(!entry.done){
      const slash=entry.path.lastIndexOf("/"),dir=entry.path.slice(0,slash),name=entry.path.slice(slash+1);
      if(entry.sent){
        const probe=await storage.list(dir,{search:name,limit:100});
        if(probe.error) throw probe.error;
        const match=probe.data?.find(x=>x.name===name);
        if(match){
          const size=match.metadata?.size;
          if(size!=null && Number(size)!==entry.blob.size) throw opError("Размер сохранённого файла не совпадает. Файл не перезаписан.");
          entry.done=true;
        }
      }
      if(!entry.done){
        entry.sent=true;
        const uploaded=await storage.upload(entry.path,entry.blob,{cacheControl:"31536000",contentType:entry.blob.type,upsert:false});
        if(uploaded.error) throw uploaded.error;
        entry.done=true;
      }
    }
    return {path:entry.path,url:getPublicUrl(bucket,entry.path)};
  }
  function snapshotForm(form,exclude=[]){
    return Array.from(form.elements).filter(x=>x.id&&!exclude.includes(x.id)&&["INPUT","SELECT","TEXTAREA"].includes(x.tagName)&&x.type!=="file"&&!["submit","button","reset","password"].includes(x.type)).map(x=>[x.id, x.type==="checkbox"?x.checked:x.value]);
  }
  function restoreForm(form,fields) {
    for(const [id,value] of fields||[]){
      const node=form.ownerDocument.getElementById(id);
      if(!node||!form.contains(node)||node.type==="file") continue;
      if(node.type==="checkbox")node.checked=Boolean(value);else node.value=value;
    }
  }
  // SessionStorage only: same account and tab, no server/third-party transfer.
  // File bytes never enter persistent storage. Metadata identifies files to reselect.
  function bindDraft(section,key,form,options={}) {
    draftBindings.get(section)?.dispose();
    form.querySelector(".t2-conflict")?.remove();
    form.querySelectorAll("[data-t2-resolved]").forEach(x=>{x.disabled=false;delete x.dataset.t2Resolved;});
    const logical="draft:"+section+":"+key;
    let disposed=false,draftAvailable=true,warned=false;
    function persist() {
      if(disposed||!isDirty(section))return draftAvailable;
      const files=Array.from(form.elements).filter(x=>x.type==="file").flatMap(x=>Array.from(x.files||[],f=>f.name));
      draftAvailable=setStored(logical,{fields:snapshotForm(form,options.exclude||[]),extra:options.capture?.(),version:options.version??null,files,at:new Date().toISOString()});
      if(!draftAvailable&&!warned){warned=true;showMessage("Браузер не сохранил черновик. Не закрывайте вкладку, пока не сохраните или не скопируете правки.","error");}
      return draftAvailable;
    }
    function cleanupBanner(){form.querySelector(".t2-draft-banner")?.remove();form.querySelector(".t2-operation-banner")?.remove();}
    function dispose(){disposed=true;form.removeEventListener("input",persist);form.removeEventListener("change",persist);cleanupBanner();}
    const binding={persist,dispose,clear:()=>{setStored(logical,null);dispose();draftBindings.delete(section)}};
    draftBindings.set(section,binding);
    form.addEventListener("input",persist);form.addEventListener("change",persist);
    const previous=getStored(logical);
    if(previous){
      const panel=createElement("div",{className:"t2-draft-banner",text:"Есть несохранённый локальный черновик. "});
      panel.style.cssText="padding:10px;border:1px solid #b37316;border-radius:8px;margin:8px 0";
      const restore=createElement("button",{text:"Восстановить",className:"button button-secondary button-small"});restore.type="button";
      restore.onclick=()=>{
        if (previous.version !== (options.version??null)) {
          const review=createElement("pre",{text:JSON.stringify({fields:previous.fields,extra:previous.extra},null,2)});
          review.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto";panel.append(review);restore.disabled=true;
          showMessage("Серверная версия изменилась с момента черновика. Скопируйте нужные правки из черновика и сравните со свежей формой.","error");return;
        }
        restoreForm(form,previous.fields);
        options.restore?.(previous.extra);
        setDirty(section,true);
        panel.remove();
        if(previous.files?.length)showMessage("Черновик восстановлен. Выберите заново локальные файлы: "+previous.files.join(", "),"error");
      };
      const remove=createElement("button",{text:"Не восстанавливать",className:"button button-secondary button-small"});remove.type="button";
      remove.onclick=()=>{setStored(logical,null);panel.remove();};
      panel.append(restore,remove);form.prepend(panel);
    }
    const scope=options.operationScope;
    const uncertain=scope&&(pendingOperations.get("operation:"+scope)||getStored("operation:"+scope));
    if(uncertain){
      const notice=createElement("div",{className:"t2-operation-banner",text:"Предыдущая попытка не подтверждена. Проверка может завершить именно прежнюю запись, но не создаст дубль. "});
      notice.style.cssText="padding:10px;border:1px solid #b37316;border-radius:8px;margin:8px 0";
      const retry=createElement("button",{text:"Проверить прежнюю попытку",className:"button button-secondary button-small"});retry.type="button";
      retry.onclick=async()=>{
        retry.disabled=true;setSectionBusy(section,true);
        try{
          const result=await saveOperation(scope,uncertain.operation,JSON.parse(uncertain.payload));
          // Do not apply stale local form after acknowledged create/update.
          notice.textContent="Предыдущая операция подтверждена, ID "+result.id+". Откройте запись заново; текущий черновик не перезаписан.";
          form.querySelectorAll('[type="submit"]').forEach(x=>{x.disabled=true;x.dataset.t2Resolved="1";});
          showMessage(notice.textContent,"success");options.onResolved?.(result);
        }catch(error){retry.disabled=false;showMessage(readableError(error,"Исход не подтверждён; сохранение не повторено вслепую."),"error");}
        finally{setSectionBusy(section,false);}
      };
      notice.append(retry);form.prepend(notice);
    }
    return binding;
  }
  function clearDraft(section){draftBindings.get(section)?.clear();}
  function stopDraft(section){draftBindings.get(section)?.dispose();draftBindings.delete(section);}

  function registerSection(name, module) {
    sections.set(name, module || {});
  }

  function setSession(nextClient, nextUser) {
    client = nextClient;
    user = nextUser;
  }

  function clearSession() {
    sections.forEach((module) => {
      if (typeof module.reset === "function") {
        module.reset();
      }
    });
    draftBindings.forEach(binding=>binding.dispose());
    draftBindings.clear();
    pendingOperations.clear();
    dirtySections.clear();
    busySections.clear();
    client = null;
    user = null;
  }

  async function activateSection(name,route=null,stillActive=()=>true) {
    const module=sections.get(name);
    if(!module||!client||!user)return;
    try{
      if(typeof module.activate==="function")await module.activate({client,user,route});
      if(stillActive()&&route&&typeof module.openRoute==="function")await module.openRoute(route,stillActive);
    }catch(error){if(stillActive())showMessage(readableError(error,"Не удалось открыть раздел."),"error");}
  }

  function discardSection(name) {
    const module = sections.get(name);
    dirtySections.delete(name);
    if (module && typeof module.discardChanges === "function") {
      module.discardChanges();
    }
  }

  function setDirty(name, value) {
    if (value) {
      dirtySections.add(name);
      draftBindings.get(name)?.persist();
    } else {
      dirtySections.delete(name);
    }
  }

  function isDirty(name) {
    return dirtySections.has(name);
  }

  function setSectionBusy(name, value) {
    if (value) {
      busySections.add(name);
    } else {
      busySections.delete(name);
    }
  }

  function confirmDiscard(name) {
    if (busySections.has(name)) {
      window.alert("Дождитесь завершения текущей операции.");
      return false;
    }
    if (!isDirty(name)) {
      return true;
    }

    const stored=draftBindings.get(name)?.persist();
    const confirmed = window.confirm(stored ? "Есть несохранённые изменения. Уйти? Текст черновика останется в этой вкладке; выбранные файлы потребуется выбрать снова." : "Есть несохранённые изменения. Локальное восстановление не подтверждено. Уйти с риском потери правок?");
    if (confirmed) {
      draftBindings.get(name)?.persist();
      dirtySections.delete(name);
    }
    return confirmed;
  }

  function showMessage(text, type) {
    const message = document.getElementById("message");
    if (!message) {
      return;
    }
    message.textContent = text;
    message.className = `message ${type || ""}`.trim();
    message.hidden = false;
    message.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function hideMessage() {
    const message = document.getElementById("message");
    if (!message) {
      return;
    }
    message.hidden = true;
    message.textContent = "";
    message.className = "message";
  }

  function readableError(error, fallback) {
    if (!error || typeof error.message !== "string") {
      return fallback;
    }

    const normalized = error.message.toLowerCase();
    if (error.code === "PT409" && normalized.includes("dependencies_present")) return "Запись связана с другими материалами. Сначала снимите связи либо скройте её без удаления.";
    if (error.code === "PT409") return "Запись изменилась. Сравните версии; локальные правки не перезаписаны.";
    if (normalized.includes("row-level security") || normalized.includes("permission denied")) {
      return "Операция запрещена политиками безопасности. Проверьте доступ администратора.";
    }
    if (normalized.includes("failed to fetch") || normalized.includes("network")) {
      return "Нет связи с Supabase. Проверьте интернет и повторите попытку.";
    }
    if (normalized.includes("duplicate key")) {
      return "Такая запись уже существует. Обновите список и повторите попытку.";
    }
    return error.message || fallback;
  }

  function formatDate(value) {
    if (!value) {
      return "";
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }).format(parsed);
  }

  function todayAsInputValue() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function createElement(tagName, options) {
    const element = document.createElement(tagName);
    const settings = options || {};
    if (settings.className) {
      element.className = settings.className;
    }
    if (settings.text !== undefined) {
      element.textContent = settings.text;
    }
    return element;
  }

  function createStateBlock(text, className) {
    return createElement("div", { text, className: className || "empty-state" });
  }

  function validateImage(file) {
    if (!file || !ALLOWED_IMAGE_TYPES.has(file.type)) {
      return "Разрешены только изображения JPG, JPEG, PNG и WEBP.";
    }
    if (file.size > MAX_SOURCE_FILE_SIZE) {
      return "Файл слишком большой. Выберите изображение размером не более 10 МБ.";
    }
    return "";
  }

  async function prepareImage(file, baseName) {
    const validationError = validateImage(file);
    if (validationError) {
      throw new Error(validationError);
    }

    const image = await loadLocalImage(file);
    const initialScale = Math.min(1, MAX_IMAGE_SIDE / image.naturalWidth, MAX_IMAGE_SIDE / image.naturalHeight);
    if (initialScale === 1 && file.size <= MAX_UPLOAD_FILE_SIZE) {
      return file;
    }

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) {
      throw new Error("Браузер не смог подготовить изображение.");
    }

    let outputType = file.type;
    let quality = outputType === "image/png" ? undefined : 0.88;
    let scale = initialScale;
    let blob = null;

    for (let attempt = 0; attempt < 9; attempt += 1) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      blob = await canvasToBlob(canvas, outputType, quality);

      if (blob.size <= MAX_UPLOAD_FILE_SIZE) {
        break;
      }

      if (outputType === "image/png") {
        outputType = "image/webp";
        quality = 0.88;
      } else {
        quality = Math.max(0.56, quality - 0.08);
        scale *= 0.88;
      }
    }

    if (!blob || blob.size > MAX_UPLOAD_FILE_SIZE) {
      throw new Error("После уменьшения фотография всё ещё больше 5 МБ. Выберите другой файл.");
    }

    return new File([blob], `${baseName || "image"}.${extensionForType(outputType)}`, {
      type: outputType,
      lastModified: Date.now()
    });
  }

  function loadLocalImage(file) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.addEventListener("load", () => {
        URL.revokeObjectURL(objectUrl);
        resolve(image);
      }, { once: true });
      image.addEventListener("error", () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("Не удалось прочитать изображение. Возможно, файл повреждён."));
      }, { once: true });
      image.src = objectUrl;
    });
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Не удалось уменьшить изображение."));
        }
      }, type, quality);
    });
  }

  function createStoragePath(folder, type) {
    if (!user) {
      throw new Error("Сессия администратора завершена. Войдите снова.");
    }
    const randomPart = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return `${user.id}/${folder ? folder + "/" : ""}${Date.now()}-${randomPart}.${extensionForType(type)}`;
  }

  function getPublicUrl(bucket, path) {
    if (!client) {
      return "";
    }
    const { data } = client.storage.from(bucket).getPublicUrl(path);
    return data && data.publicUrl ? data.publicUrl : "";
  }

  function extensionForType(type) {
    if (type === "image/png") {
      return "png";
    }
    if (type === "image/webp") {
      return "webp";
    }
    return "jpg";
  }
})();
