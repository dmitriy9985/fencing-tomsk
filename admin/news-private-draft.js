/* T5 private draft controller. No Storage access; no publishing. Existing A2 remains local source. */
(() => {
  'use strict';
  const ttl=7*24*60*60*1000;
  const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const stable=value=>JSON.stringify(canonical(value));
  function setup({root,form,panel,api,capture,restore,canEdit,isPublished,publishedSnapshot}){
    const q=s=>root.querySelector(s),save=q('[data-draft-save]'),status=q('[data-draft-status]'),history=q('[data-draft-history]'),review=q('[data-draft-review]'),trust=q('[data-draft-trusted]'),preview=q('[data-draft-preview]'),published=q('[data-draft-published]');
    const prefix='ffto-news-private-draft:';let session=null,serial=0,timer=null,anchor=null,lastFocus=null;
    const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
    const btn=(text,action)=>{const n=node('button',text);n.type='button';n.className='button button-secondary button-small';n.onclick=action;return n;};
    const localKey=s=>prefix+s.actor+':'+s.key;
    const pendingKey=s=>'news-a6-pending:'+s.key;
    const syncEnabled=()=>window.SUPABASE_CONFIG?.newsDraftSync===true;
    const live=s=>session===s&&api.getUser()?.id===s.actor&&!panel.hidden;
    const describe=s=>isPublished()?' · Опубликованный материал не изменён':'';
    function say(s,text){if(live(s))status.textContent=text+describe(s);}
    function getTrusted(s){try{for(const key of Object.keys(localStorage))if(key.startsWith(prefix+s.actor+':')){const old=JSON.parse(localStorage.getItem(key));if(!old||old.expires<=Date.now())localStorage.removeItem(key);}const k=localKey(s),v=JSON.parse(localStorage.getItem(k));if(v&&v.expires>Date.now())return v;if(v)localStorage.removeItem(k);}catch{}return null;}
    function trusted(s,snapshot){if(!trust.checked)return true;try{localStorage.setItem(localKey(s),JSON.stringify({expires:Date.now()+ttl,articleVersion:s.articleVersion,snapshot}));return true;}catch{return false;}}
    function remoteSnapshot(){const data=structuredClone(capture()); // Exclude file names, crop source URLs, and any file bytes.
      if(data.extra?.photos)data.extra.photos=data.extra.photos.map(({fileName,...photo})=>photo);
      if(data.extra?.coverFileName)delete data.extra.coverFileName;
      return data;
    }
    function local(s){const snapshot=capture();api.setDirty('news',true);if(!trusted(s,snapshot)){say(s,'Не удалось сохранить доверенную копию; черновик остаётся в этой вкладке.');return false;}return true;}
    function compare(s,caption,snapshot,version){
      if(!live(s))return;review.replaceChildren(node('h4',caption));
      const same=version===s.articleVersion||(version&&s.articleVersion&&Date.parse(version)===Date.parse(s.articleVersion));
      if(!same)review.append(node('p','Версия опубликованной/серверной новости изменилась. Сопоставьте текст вручную; автоматической перезаписи нет.'));
      for(const [label,value] of [['Черновик',snapshot],['Текущая форма',capture()]]){const d=node('details');d.append(node('summary',label),node('pre',JSON.stringify(value,null,2)));review.append(d);}
      if(same)review.append(btn('Восстановить эту версию',()=>{
        if(!live(s)||!confirm('Заменить содержимое текущей формы выбранной версией черновика? Опубликованный материал не изменится.'))return;
        restore(snapshot);s.blocked=false;s.last=null;local(s);review.replaceChildren();say(s,'Черновик восстановлен на устройстве.');
      }));
      review.append(btn('Начать версию из текущей формы',()=>{if(confirm('Сохранить текущую форму как новую версию? Прежняя версия останется в истории.')){s.blocked=false;s.last=null;review.replaceChildren();void persist(s,true);}}),btn('Закрыть сравнение',()=>review.replaceChildren()));
    }
    async function read(s,revision=null){const {data,error}=await api.getClient().rpc('news_draft_read',{p_key:s.key,p_revision:revision});if(error)throw error;return data;}
    async function open(key,articleVersion){clearTimeout(timer);const actor=api.getUser()?.id;if(!actor)return;
      const s=session={key,actor,articleVersion:articleVersion??null,head:0,loaded:false,blocked:false,last:null,busy:false,serial:++serial};root.hidden=false;review.replaceChildren();trust.checked=!!getTrusted(s);anchor=null;lastFocus=null;preview.textContent='Просмотр';history.disabled=!syncEnabled();published.hidden=!isPublished();
      const retained=getTrusted(s);if(retained){review.append(node('p','На этом доверенном устройстве есть черновик.'),btn('Сравнить локальную копию',()=>compare(s,'Локальная копия',retained.snapshot,retained.articleVersion)));}
      say(s,syncEnabled()?'Проверяем серверный черновик…':'На устройстве · серверная синхронизация пока отключена.');
      if(!syncEnabled()){s.loaded=true;return;}
      try{const data=await read(s);if(!live(s))return;s.head=Number(data.head||0);s.loaded=true;
        const pending=api.readLocal(pendingKey(s));if(pending&&data.request_id===pending.request){api.writeLocal(pendingKey(s),null);s.last=stable(data.snapshot);}
        if(data.snapshot){s.blocked=true;s.remote=data;say(s,'Черновик на сервере · версия '+s.head+'. Выберите восстановление или сравнение.');review.append(node('p','Найден серверный черновик.'),btn('Сравнить и восстановить',()=>compare(s,'Серверная версия '+data.revision,data.snapshot,data.article_version)));}
        else say(s,'На устройстве · доступен серверный черновик.');
        if(pending&&data.request_id!==pending.request){s.blocked=true;review.append(node('p','Предыдущая попытка не подтверждена.'),btn('Проверить предыдущую попытку',()=>void persist(s,true)));}
      }catch(e){if(live(s)){s.loaded=false;say(s,'На устройстве · сервер недоступен. Черновик не опубликован.');}}
    }
    async function persist(s,manual=false){if(!live(s)||!canEdit())return;clearTimeout(timer);if(!local(s))return;
      if(!syncEnabled()){say(s,'Черновик на устройстве · серверная синхронизация отключена.');return;}
      if(s.busy||!s.loaded)return;
      const prior=api.readLocal(pendingKey(s));if(s.blocked&&!prior){say(s,'Сравните серверный черновик, прежде чем синхронизировать новые правки.');return;}
      if(prior&&!manual){say(s,'Предыдущий исход неизвестен. Нажмите «Черновик» для точной сверки.');return;}
      const snapshot=remoteSnapshot();if(!prior&&s.last===stable(snapshot)){say(s,'Черновик на сервере · версия '+s.head);return;}
      const req=prior||{request:crypto.randomUUID(),expected:s.head,articleVersion:s.articleVersion,snapshot};
      if(!api.writeLocal(pendingKey(s),req)){say(s,'Журнал недоступен. Серверный запрос не отправлен.');return;}
      s.busy=true;save.disabled=true;say(s,'Сохраняем приватный черновик…');
      try{const {data,error}=await api.getClient().rpc('news_draft_save',{p_key:s.key,p_expected:req.expected,p_request:req.request,p_article_version:req.articleVersion,p_snapshot:req.snapshot});if(error)throw error;if(!data?.revision||data.request_id!==req.request)throw Error('Не подтверждён серверный черновик.');if(!live(s))return;
        api.writeLocal(pendingKey(s),null);s.head=Number(data.revision);s.last=stable(req.snapshot);s.blocked=false;
        say(s,'Черновик на сервере · версия '+s.head);if(s.last!==stable(remoteSnapshot()))changed();
      }catch(e){if(!live(s))return;
        if(e.code==='PT409'||e.code==='22023'||e.code==='42501'){api.writeLocal(pendingKey(s),null);s.blocked=true;try{const fresh=await read(s);if(live(s)){s.head=Number(fresh.head);s.remote=fresh;if(fresh.snapshot)compare(s,'Изменения на другом устройстве',fresh.snapshot,fresh.article_version);}}catch{}say(s,'Конфликт / доступ: локальные правки не перезаписаны.');}
        else say(s,'Сохранение не подтверждено. Повторите «Черновик» с тем же ключом.');
      }finally{s.busy=false;if(live(s))save.disabled=false;}
    }
    function changed(){const s=session;if(!s||!live(s)||!canEdit())return;clearTimeout(timer);timer=setTimeout(()=>void persist(s),2200);say(s,'Изменения на устройстве · ожидают автосохранения.');}
    async function showHistory(){const s=session;if(!s||!live(s)||!syncEnabled())return;try{const data=await read(s);if(!live(s))return;review.replaceChildren(node('h4','Версии приватного черновика'));if(!data.versions?.length)review.append(node('p','Версий пока нет.'));
      for(const v of data.versions||[])review.append(btn('Версия '+v.revision+' · '+new Date(v.saved_at).toLocaleString('ru-RU'),async()=>{try{const item=await read(s,v.revision);if(live(s)&&item.snapshot)compare(s,'Версия '+v.revision,item.snapshot,item.article_version);}catch{say(s,'Версия недоступна.');}}));
      if(data.head>(data.versions?.length||0)){const l=node('label','Открыть более раннюю версию'),n=document.createElement('input');n.type='number';n.min=1;n.max=data.head;l.append(n,btn('Открыть',async()=>{const v=Number(n.value);if(!Number.isInteger(v)||v<1||v>data.head)return;try{const item=await read(s,v);if(live(s)&&item.snapshot)compare(s,'Версия '+v,item.snapshot,item.article_version);}catch{say(s,'Версия недоступна.');}}));review.append(l);}review.append(btn('Закрыть историю',()=>review.replaceChildren()));
    }catch{say(s,'Не удалось получить историю.');}}
    function close(){clearTimeout(timer);session=null;serial++;root.hidden=true;review.replaceChildren();save.disabled=false;}
    function logout(){const s=session,actor=s?.actor||api.getUser()?.id;close();if(actor){try{for(const k of Object.keys(localStorage))if(k.startsWith(prefix+actor+':'))localStorage.removeItem(k);}catch{}}}
    form.addEventListener('focusin',e=>{lastFocus=e.target;});form.addEventListener('input',changed);form.addEventListener('change',changed);
    trust.addEventListener('change',()=>{const s=session;if(!s||!live(s))return;if(trust.checked){if(!confirm('Сохранять текст на этом доверенном устройстве до 7 дней? Файлы фотографий не сохраняются.')){trust.checked=false;return;}local(s);}else try{localStorage.removeItem(localKey(s));}catch{}});
    save.onclick=()=>session&&void persist(session,true);history.onclick=showHistory;published.onclick=()=>{const s=session;if(!s||!live(s)||!isPublished())return;review.replaceChildren(node('h4','Сравнение с опубликованной версией'));for(const [label,value] of [['Опубликовано',publishedSnapshot()],['Текущая форма',capture()]]){const d=node('details');d.open=true;d.append(node('summary',label),node('pre',JSON.stringify(value,null,2)));review.append(d);}review.append(btn('Закрыть сравнение',()=>review.replaceChildren()));};
    preview.onclick=()=>{if(anchor){const target=anchor;anchor=null;preview.textContent='Просмотр';if(target.isConnected){target.scrollIntoView({block:'center'});target.focus({preventScroll:true});}return;}anchor=(lastFocus?.isConnected?lastFocus:form.querySelector('input'));preview.textContent='К редактору';panel.querySelector('.preview-wrap')?.scrollIntoView({block:'start'});};
    document.addEventListener('keydown',e=>{if(session&&live(session)&&canEdit()&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void persist(session,true);}});
    return {open,close,logout,changed};
  }
  window.FFTONewsPrivateDraft={setup};
})();
