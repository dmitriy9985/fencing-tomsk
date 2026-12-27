(function () {
  "use strict";

  const sectionName = "gallery";
  const bucket = "gallery-images";
  const api = window.SiteAdmin;
  const elements = {
    addAlbum: document.getElementById("gallery-add-album-button"),
    refresh: document.getElementById("gallery-refresh-button"),
    albumList: document.getElementById("gallery-album-list"),
    albumEditor: document.getElementById("gallery-album-editor"),
    albumEditorTitle: document.getElementById("gallery-album-editor-title"),
    albumClose: document.getElementById("gallery-album-close-button"),
    albumForm: document.getElementById("gallery-album-form"),
    albumTitle: document.getElementById("gallery-album-title"),
    albumDescription: document.getElementById("gallery-album-description"),
    albumEvent: document.getElementById("gallery-album-event"),
    albumDate: document.getElementById("gallery-album-date"),
    albumOrder: document.getElementById("gallery-album-order"),
    albumPublished: document.getElementById("gallery-album-published"),
    albumSave: document.getElementById("gallery-album-save-button"),
    albumCancel: document.getElementById("gallery-album-cancel-button"),
    photosPanel: document.getElementById("gallery-photos-panel"),
    selectedTitle: document.getElementById("gallery-selected-title"),
    closeAlbum: document.getElementById("gallery-close-album-button"),
    uploadForm: document.getElementById("gallery-upload-form"),
    files: document.getElementById("gallery-files"),
    upload: document.getElementById("gallery-upload-button"),
    photoList: document.getElementById("gallery-photo-list"),
    photoEditor: document.getElementById("gallery-photo-editor"),
    photoClose: document.getElementById("gallery-photo-close-button"),
    photoForm: document.getElementById("gallery-photo-form"),
    photoCaption: document.getElementById("gallery-photo-caption"),
    photoAlt: document.getElementById("gallery-photo-alt"),
    photoAlbum: document.getElementById("gallery-photo-album"),
    photoOrder: document.getElementById("gallery-photo-order"),
    photoSave: document.getElementById("gallery-photo-save-button"),
    photoCancel: document.getElementById("gallery-photo-cancel-button")
  };

  let albums = [];
  let competitions = null;
  let photos = [];
  let selectedAlbum = null;
  let editingAlbum = null;
  let editingPhoto = null;
  let loaded = false, tournamentContext=null;
  let uploadQueue=[];
  let deferredUploadRows=[];
  let loadedPhotoToken=0;
  let working = false;

  const galleryCrop = window.createCoverCropEditor(document.getElementById("gallery-cover-crop"), {
    defaults: [50, 50],
    onChange: () => api.setDirty(sectionName, true)
  });

  bindEvents();
  api.registerSection(sectionName, { activate, openRoute, reset, discardChanges });

  function bindEvents() {
    elements.addAlbum.addEventListener("click", openCreateAlbum);
    elements.refresh.addEventListener("click", loadAlbums);
    elements.albumClose.addEventListener("click", () => closeAlbumEditor(true));
    elements.albumCancel.addEventListener("click", () => closeAlbumEditor(true));
    elements.albumForm.addEventListener("submit", saveAlbum);
    elements.albumForm.addEventListener("input", markDirtyIfAlbumEditorOpen);
    elements.closeAlbum.addEventListener("click", closeSelectedAlbum);
    elements.uploadForm.addEventListener("submit", uploadPhotos);
    elements.files.addEventListener("change", () => {
      if(elements.files.files.length>0){
        const picked=Array.from(elements.files.files);
        const remembered=[...uploadQueue.map(x=>({...x,name:x.file.name,size:x.file.size,lastModified:x.file.lastModified})),...deferredUploadRows];
        const matched=new Set();
        const next=picked.map(file=>{
          const prior=remembered.find(x=>!matched.has(x)&&x.name===file.name&&x.size===file.size&&(x.lastModified==null||x.lastModified===file.lastModified));
          if(prior)matched.add(prior);
          return {...prior,file,albumId:selectedAlbum?.id,path:prior?.path||api.createStoragePath("albums/"+selectedAlbum.id,file.type)};
        });
        const unmatched=remembered.filter(x=>!matched.has(x));
        if(unmatched.length&&!window.confirm("Часть незавершённых файлов не выбрана. Отложить их до повторного выбора?")){elements.files.value="";return;}
        uploadQueue=next;deferredUploadRows=unmatched.map(x=>({name:x.name,size:x.size,lastModified:x.lastModified,path:x.path,order:x.order}));
        persistUploadQueue();elements.files.required=true;api.setDirty(sectionName,true);
      }
    });
    elements.photoClose.addEventListener("click", () => closePhotoEditor(true));
    elements.photoCancel.addEventListener("click", () => closePhotoEditor(true));
    elements.photoForm.addEventListener("submit", savePhoto);
    elements.photoForm.addEventListener("input", () => {
      if (!elements.photoEditor.hidden) {
        api.setDirty(sectionName, true);
      }
    });
  }

  async function activate(){await loadAlbums();if(selectedAlbum)await loadPhotos();}
  async function openRoute(route,stillActive){
    if(!loaded||!stillActive())return;
    if(route.id==="new"){
      const event=route.event?(competitions||[]).find(e=>Number(e.id)===Number(route.event)):null;
      if(route.event&&!event){api.showMessage("Турнир не найден. Альбом не создаётся без подтверждённой связи.","error");return;}
      openCreateAlbum(null,event);
    }else if(route.id!=null){
      const album=albums.find(a=>Number(a.id)===Number(route.id));
      if(album)await openAlbum(album);else api.showMessage("Альбом не найден.","error");
    }
  }
  function albumContext(e){
    elements.albumForm.querySelector(".t3-context")?.remove();
    if(!e)return;
    const panel=api.createElement("div",{className:"t3-context",text:"Альбом турнира: "+e.title+". Публикация самостоятельная."});
    const a=api.createElement("a",{text:"Материалы турнира"});a.href="#tournament/"+e.id;panel.append(document.createElement("br"),a);elements.albumForm.prepend(panel);
  }

  async function loadAlbums() {
    const client = api.getClient();
    if (!client) {
      return;
    }
    loaded=false;elements.addAlbum.disabled=true;
    elements.albumList.replaceChildren(api.createStateBlock("Загружаем альбомы…", "loading-state"));
    elements.refresh.disabled = true;
    try {
      const { data, error } = await client
        .from("gallery_albums")
        .select("id,title,description,event_date,event_id,published,sort_order,created_at,updated_at")
        .order("sort_order", { ascending: true })
        .order("event_date", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });
      if (error) {
        throw error;
      }
      albums = Array.isArray(data) ? data : [];
      loaded = true;
      if (selectedAlbum) {
        selectedAlbum = albums.find((album) => String(album.id) === String(selectedAlbum.id)) || null;
        if (!selectedAlbum) {
          clearSelectedAlbum();
        } else {
          setUploadTarget();
        }
      }
      const events = await client.from("competition_events").select("id,title,start_date,end_date,date_precision,published")
        .order("start_date", { ascending: false, nullsFirst: false }).order("id", { ascending: false });
      competitions = events.error ? null : events.data;
      if (!elements.albumEditor.hidden) {
        const eventId = elements.albumEvent.disabled ? editingAlbum?.event_id : elements.albumEvent.value;
        setAlbumEventOptions(eventId);
      }
      renderAlbums();elements.addAlbum.disabled=false;

    } catch (error) {
      elements.albumList.replaceChildren(api.createStateBlock("Не удалось загрузить альбомы."));
      api.showMessage(api.readableError(error, "Не удалось загрузить альбомы."), "error");
    } finally {
      elements.refresh.disabled = false;
    }
  }

  function renderAlbums() {
    if (albums.length === 0) {
      elements.albumList.replaceChildren(api.createStateBlock("Альбомов пока нет. Нажмите «Создать альбом»."));
      return;
    }
    const fragment = document.createDocumentFragment();
    albums.forEach((album) => fragment.append(createAlbumRow(album)));
    elements.albumList.replaceChildren(fragment);
  }

  function createAlbumRow(album) {
    const row = api.createElement("article", { className: "record-row" });
    if (selectedAlbum && String(selectedAlbum.id) === String(album.id)) {
      row.classList.add("record-row-selected");
    }
    const content = api.createElement("div", { className: "record-row-content" });
    const metaText = [album.event_date ? api.formatDate(album.event_date) : "Без даты", `Порядок: ${album.sort_order}`].join(" · ");
    const meta = api.createElement("p", { className: "record-meta", text: metaText });
    const title = api.createElement("h3", { text: album.title });
    const description = api.createElement("p", {
      className: "record-summary",
      text: album.description || "Описание не указано"
    });
    content.append(meta, title, description, createStatus(album.published));

    const actions = api.createElement("div", { className: "record-actions" });
    actions.append(
      createButton("Открыть", "button button-primary button-small", () => openAlbum(album)),
      createButton(album.published ? "В черновик" : "Опубликовать", "button button-secondary button-small", () => toggleAlbumPublished(album)),
      createButton("Изменить", "button button-secondary button-small", () => openEditAlbum(album)),
      createButton("Удалить", "button button-danger button-small", () => deleteAlbum(album))
    );
    if (album.published && window.FFTOAlbumShare) actions.append(window.FFTOAlbumShare.button(album.id, async () => {
      // Check the current cover, not the snapshot held by the album list.
      const {data,error} = await api.getClient().from("gallery_photos").select("id,image_url,sort_order,created_at")
        .eq("album_id",album.id).order("sort_order",{ascending:true}).order("created_at",{ascending:true}).order("id",{ascending:true}).limit(1);
      const cover = data?.[0]?.image_url;
      return error || !cover ? null : window.FFTOAlbumShare.expected(album,cover);
    }, message => api.showMessage(message,message.startsWith("Постоянная ссылка скопирована")?"success":"error")));
    row.append(content, actions);
    return row;
  }

  function markDirtyIfAlbumEditorOpen() {
    if (!elements.albumEditor.hidden) {
      api.setDirty(sectionName, true);
    }
  }

  function setAlbumEventOptions(eventId) {
    const select = elements.albumEvent;
    select.replaceChildren(new Option(competitions ? "Без привязки" : "Календарь недоступен", ""));
    select.disabled = !competitions;
    for (const event of competitions || []) {
      const label = [event.start_date, event.title, event.published ? "" : "черновик"].filter(Boolean).join(" · ");
      select.add(new Option(label, String(event.id)));
    }
    select.value = eventId ? String(eventId) : "";
  }

  function openCreateAlbum(_click,event=null) {
    if (!prepareForFormChange()) {
      return;
    }
    closePhotoEditor(false);
    api.stopDraft(sectionName);
    editingAlbum = null;tournamentContext=event;
    elements.albumForm.reset();
    elements.albumOrder.value = "0";
    setAlbumEventOptions(event?.id);
    albumContext(event);
    if(event){elements.albumTitle.value=event.title;elements.albumDate.value=window.FFTOAdminRoute?.exactDay(event)||"";}
    elements.albumEditorTitle.textContent = "Новый альбом";
    elements.albumEditor.hidden = false;
    api.setDirty(sectionName, false);
    api.bindDraft(sectionName,"album:"+(editingAlbum?.id??("new"+(event?"@"+event.id:""))),elements.albumForm,{version:editingAlbum?.updated_at??null,operationScope:"gallery:gallery_albums:"+(editingAlbum?.id??"new")});
    window.FFTOAdminRoute?.remember({section:"gallery",id:"new",event:event?.id});
    focusPanel(elements.albumEditor, elements.albumTitle);
  }

  function openEditAlbum(album) {
    if (!prepareForFormChange()) {
      return;
    }
    closePhotoEditor(false);
    api.stopDraft(sectionName);
    editingAlbum = album;tournamentContext=null;albumContext(null);
    elements.albumForm.reset();
    elements.albumTitle.value = album.title || "";
    elements.albumDescription.value = album.description || "";
    elements.albumDate.value = album.event_date || "";
    setAlbumEventOptions(album.event_id);
    elements.albumOrder.value = String(album.sort_order || 0);
    elements.albumPublished.checked = Boolean(album.published);
    elements.albumEditorTitle.textContent = "Изменение альбома";
    elements.albumEditor.hidden = false;
    api.setDirty(sectionName, false);
    api.bindDraft(sectionName,"album:"+(editingAlbum?.id??"new"),elements.albumForm,{version:editingAlbum?.updated_at??null,operationScope:"gallery:gallery_albums:"+(editingAlbum?.id??"new")});
    focusPanel(elements.albumEditor, elements.albumTitle);
  }

  function prepareForFormChange() {
    return api.confirmDiscard(sectionName);
  }

  function closeAlbumEditor(ask) {
    if (ask && !api.confirmDiscard(sectionName)) {
      return;
    }
    api.stopDraft(sectionName);
    editingAlbum = null;tournamentContext=null;albumContext(null);
    elements.albumEditor.hidden = true;
    elements.albumForm.reset();
    api.setDirty(sectionName, false);
  }

  async function saveAlbum(event) {
    event.preventDefault();
    if (working || !elements.albumForm.reportValidity()) {
      return;
    }
    if (!elements.albumTitle.value.trim()) {
      elements.albumTitle.setCustomValidity("Укажите название альбома.");
      elements.albumTitle.reportValidity();
      elements.albumTitle.setCustomValidity("");
      return;
    }
    const payload = {
      title: elements.albumTitle.value.trim(),
      description: elements.albumDescription.value.trim(),
      event_date: elements.albumDate.value || null,
      ...(!elements.albumEvent.disabled && { event_id: elements.albumEvent.value ? Number(elements.albumEvent.value) : null }),
      published: elements.albumPublished.checked,
      sort_order: Number(elements.albumOrder.value)
    };
    setWorking(true, elements.albumSave, "Сохраняем…");
    api.hideMessage();
    try {
      const creating=!editingAlbum;
      const data=await api.saveRevision(sectionName,"gallery_albums",editingAlbum,payload);
      api.clearDraft(sectionName);api.setDirty(sectionName,false);closeAlbumEditor(false);
      await loadAlbums();
      const savedAlbum=albums.find(a=>String(a.id)===String(data.id));
      if(!savedAlbum){
        if(creating)clearSelectedAlbum();
        api.showMessage("Альбом сохранён, ID "+data.id+". Не удалось подтвердить его в списке; загрузка закрыта до обновления.","error");
        return;
      }
      if(creating){
        // Target based exclusively on the returned ID, never the prior open album.
        await openAlbum(savedAlbum,true);
        window.FFTOAdminRoute?.remember({section:"gallery",id:savedAlbum.id});
      }else if(String(selectedAlbum?.id)===String(savedAlbum.id)){
        selectedAlbum=savedAlbum;setUploadTarget();
      }
      api.showMessage("Альбом «"+savedAlbum.title+"» сохранён.","success");
    }catch(error){
      if(!(await api.showConflict(error,"gallery_albums",editingAlbum?.id,payload,elements.albumForm)))api.showMessage(api.readableError(error,"Не удалось сохранить альбом."),"error");
    } finally {
      setWorking(false, elements.albumSave, "Сохранить");
    }
  }

  async function toggleAlbumPublished(album) {
    if (working) {
      return;
    }
    setWorking(true);
    try {
      await api.saveRevision(sectionName,"gallery_albums",album,{published:!album.published});
      await loadAlbums();
      api.showMessage(album.published ? "Альбом снят с публикации." : "Альбом опубликован.", "success");
    } catch (error) {
      api.showMessage(api.readableError(error, "Не удалось изменить публикацию альбома."), "error");
    } finally {
      setWorking(false);
    }
  }

  function setUploadTarget(){
    if(!selectedAlbum)return;
    elements.selectedTitle.textContent=selectedAlbum.title;
    elements.photosPanel.querySelector(".t3-album-return")?.remove();
    if(selectedAlbum.event_id){const a=api.createElement("a",{text:"Материалы турнира",className:"button button-secondary button-small t3-album-return"});a.href="#tournament/"+selectedAlbum.event_id;elements.selectedTitle.after(a);}
    if(!working)elements.upload.textContent="Загрузить в «"+selectedAlbum.title+"»";
  }

  function persistUploadQueue() {
    if(!selectedAlbum)return;
    const rows=[...uploadQueue.map(x=>({name:x.file.name,size:x.file.size,lastModified:x.file.lastModified,path:x.path,order:x.order})),...deferredUploadRows];
    api.writeLocal("gallery-upload:"+selectedAlbum.id,rows.length?rows:null);
  }
  async function openAlbum(album,internal=false) {
    if (!internal && !api.confirmDiscard(sectionName)) {
      return;
    }
    discardEditors();
    selectedAlbum = album;
    window.FFTOAdminRoute?.remember({section:"gallery",id:album.id});
    deferredUploadRows=api.readLocal("gallery-upload:"+album.id)||[];
    if(deferredUploadRows.length)api.showMessage("Есть незавершённая загрузка в «"+album.title+"». Выберите снова: "+deferredUploadRows.map(x=>x.name).join(", ")+". Уже записанные снимки не продублируются.","error");
    setUploadTarget();
    elements.photosPanel.hidden = false;
    renderAlbums();
    await loadPhotos();
    elements.photosPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function loadPhotos() {
    if (!selectedAlbum || !api.getClient()) {
      return;
    }
    const albumId=selectedAlbum.id,token=++loadedPhotoToken;
    elements.photoList.replaceChildren(api.createStateBlock("Загружаем фотографии…", "loading-state"));
    try {
      const { data, error } = await window.FFTOCover.read(fields => api.getClient()
        .from("gallery_photos")
        .select(fields)
        .eq("album_id", albumId)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }), "id,album_id,image_url,image_path,caption,alt_text,sort_order,created_at,updated_at");
      if (error) {
        throw error;
      }
      if(token!==loadedPhotoToken||String(albumId)!==String(selectedAlbum?.id))return;
      photos = Array.isArray(data) ? data : [];
      renderPhotos();
    } catch (error) {
      elements.photoList.replaceChildren(api.createStateBlock("Не удалось загрузить фотографии."));
      api.showMessage(api.readableError(error, "Не удалось загрузить фотографии."), "error");
    }
  }

  function renderPhotos() {
    if (photos.length === 0) {
      elements.photoList.replaceChildren(api.createStateBlock("В альбоме пока нет фотографий."));
      return;
    }
    const fragment = document.createDocumentFragment();
    photos.forEach((photo, index) => fragment.append(createPhotoCard(photo, index === 0)));
    elements.photoList.replaceChildren(fragment);
  }

  function createPhotoCard(photo, isCover) {
    const card = api.createElement("article", { className: "photo-card" });
    const imageWrap = api.createElement("div", { className: "photo-card-image" });
    const source = safeImageUrl(photo.image_url);
    if (source) {
      const image = document.createElement("img");
      image.src = source;
      image.alt = photo.alt_text || "";
      image.loading = "lazy";
      image.addEventListener("error", () => imageWrap.replaceChildren(api.createElement("span", { text: "Не удалось загрузить фото" })), { once: true });
      imageWrap.append(image);
    } else {
      imageWrap.textContent = "Нет изображения";
    }
    const content = api.createElement("div", { className: "photo-card-content" });
    content.append(
      api.createElement("p", { className: "photo-caption", text: photo.caption || "Без подписи" }),
      api.createElement("p", { className: "record-meta", text: `Порядок: ${photo.sort_order}` })
    );
    const actions = api.createElement("div", { className: "photo-card-actions" });
    if (isCover) {
      content.append(api.createElement("span", { className: "status status-published", text: "Обложка альбома" }));
    } else {
      actions.append(createButton("Сделать обложкой", "button button-secondary button-small", () => makeCover(photo)));
    }
    actions.append(
      createButton("Изменить", "button button-secondary button-small", () => openPhotoEditor(photo)),
      createButton("Удалить", "button button-danger button-small", () => deletePhoto(photo))
    );
    content.append(actions);
    card.append(imageWrap, content);
    return card;
  }

  async function makeCover(photo) {
    if (working || !selectedAlbum || photos[0]?.id === photo.id || !prepareForFormChange()) {
      return;
    }
    const albumId=selectedAlbum.id;
    const expected=photos.map(p=>({id:p.id,updated_at:p.updated_at})).sort((a,b)=>a.id-b.id);
    discardEditors();setWorking(true);api.hideMessage();
    try{
      await api.saveOperation("gallery:cover:"+albumId,"gallery_cover",{album:albumId,target:photo.id,expected});
      await loadPhotos();await loadAlbums();
      if(photos[0]?.id!==photo.id)throw new Error("Не удалось подтвердить обложку. Проверьте порядок снимков.");
      api.showMessage("Обложка альбома обновлена.","success");
    } catch (error) {
      await loadPhotos();
      api.showMessage(api.readableError(error, "Не удалось изменить обложку. Проверьте порядок снимков."), "error");
    } finally {
      setWorking(false);
    }
  }

  async function uploadPhotos(event) {
    event.preventDefault();
    if(working||!selectedAlbum)return;
    if(!uploadQueue.length)uploadQueue=Array.from(elements.files.files||[]).map(file=>({file,albumId:selectedAlbum.id,path:api.createStoragePath("albums/"+selectedAlbum.id,file.type)}));
    if(!uploadQueue.length)return;
    if(window.SUPABASE_CONFIG?.unifiedMedia===true){const target=selectedAlbum.id;if(!selectedAlbum.published){api.showMessage("В неопубликованный альбом новые файлы не отправляются: публичное хранилище. Оставьте их на устройстве до публикации.","error");return;}if(!window.confirm("Подтверждаете права на публичное размещение всех выбранных фото в опубликованном альбоме?"))return;setWorking(true,elements.upload,"Проверяем публикацию…");try{const fresh=await api.getClient().from("gallery_albums").select("id,published").eq("id",target).maybeSingle();if(fresh.error||!fresh.data?.published||selectedAlbum?.id!==target)throw Error("Альбом больше не подтверждён как опубликованный. Файлы не отправлены.");}catch(error){api.showMessage(api.readableError(error,"Не удалось проверить публикацию альбома."),"error");return;}finally{setWorking(false,elements.upload,"Загрузить в «"+(selectedAlbum?.title||"альбом")+"»");}}
    if(uploadQueue.some(x=>String(x.albumId)!==String(selectedAlbum.id))){
      api.showMessage("Очередь относится к другому альбому. Вернитесь в него; файлы не загружены.","error");return;
    }
    const error=uploadQueue.map(x=>api.validateImage(x.file)).find(Boolean);if(error){api.showMessage(error,"error");return;}
    const target=selectedAlbum.id,total=uploadQueue.length,initialOrder=photos.reduce((m,p)=>Math.max(m,Number(p.sort_order)||0),-1)+1;
    uploadQueue.forEach((entry,i)=>{if(entry.order==null)entry.order=initialOrder+i;});
    persistUploadQueue();
    setWorking(true,elements.upload,"Загружаем 0 из "+total+"…");api.hideMessage();
    let count=0;const failed=[];
    try{
      for(const entry of uploadQueue){
        elements.upload.textContent="Загружаем "+(count+failed.length+1)+" из "+total+"…";
        try{
          const asset=await api.uploadAsset(bucket,"albums/"+target,entry.file,"gallery-image",entry.path);
          const payload={album_id:target,image_url:asset.url,image_path:asset.path,caption:"",alt_text:"",sort_order:entry.order};
          await api.saveRevision(sectionName,"gallery_photos",null,payload,"gallery:upload:"+asset.path);
          count++;
        }catch(error){failed.push(entry);}
      }
      uploadQueue=failed;
      persistUploadQueue();
      elements.uploadForm.reset();
      elements.files.required=failed.length===0;
      api.setDirty(sectionName,failed.length>0);
      await loadPhotos();await loadAlbums();
      api.showMessage(failed.length?"Загружено "+count+" из "+total+". Остались: "+failed.map(x=>x.file.name).join(", ")+". Нажмите загрузку снова — повторятся только эти файлы.":"Загружено фотографий: "+count+".",failed.length?"error":"success");
    }finally{setWorking(false,elements.upload,"Загрузить в «"+selectedAlbum.title+"»");}
  }

  function openPhotoEditor(photo) {
    if (!api.confirmDiscard(sectionName)) {
      return;
    }
    closeAlbumEditor(false);
    api.stopDraft(sectionName);
    editingPhoto = photo;
    elements.photoForm.reset();
    galleryCrop.show(safeImageUrl(photo.image_url), photo.cover_position);
    elements.photoCaption.value = photo.caption || "";
    elements.photoAlt.value = photo.alt_text || "";
    elements.photoAlbum.replaceChildren(...albums.map((album) =>
      new Option(album.title, String(album.id))
    ));
    elements.photoAlbum.value = String(photo.album_id);
    elements.photoOrder.value = String(photo.sort_order || 0);
    elements.photoEditor.hidden = false;
    api.setDirty(sectionName, false);
    api.bindDraft(sectionName,"photo:"+photo.id,elements.photoForm,{version:photo.updated_at,operationScope:"gallery:gallery_photos:"+photo.id,capture:()=>({crop:galleryCrop.changed()?galleryCrop.value():undefined}),restore:d=>{if(d&&"crop" in d)galleryCrop.restore(d.crop);}});
    focusPanel(elements.photoEditor, elements.photoCaption);
  }

  function closePhotoEditor(ask) {
    if (ask && !api.confirmDiscard(sectionName)) {
      return;
    }
    api.stopDraft(sectionName);
    editingPhoto = null;
    elements.photoEditor.hidden = true;
    elements.photoForm.reset();
    api.setDirty(sectionName, false);
  }

  async function savePhoto(event) {
    event.preventDefault();
    if (working || !editingPhoto || !elements.photoForm.reportValidity()) {
      return;
    }
    const payload = {
      album_id: Number(elements.photoAlbum.value),
      caption: elements.photoCaption.value.trim(),
      alt_text: elements.photoAlt.value.trim(),
      sort_order: Number(elements.photoOrder.value),
      ...(galleryCrop.changed() && { cover_position: galleryCrop.value() })
    };
    setWorking(true, elements.photoSave, "Сохраняем…");
    try {
      await api.saveRevision(sectionName,"gallery_photos",editingPhoto,payload);
      api.clearDraft(sectionName);
      api.setDirty(sectionName, false);
      closePhotoEditor(false);
      await loadPhotos();
      api.showMessage("Фотография сохранена.", "success");
    } catch (error) {
      if(!(await api.showConflict(error,"gallery_photos",editingPhoto?.id,payload,elements.photoForm)))api.showMessage(api.readableError(error,"Не удалось сохранить фотографию."),"error");
    } finally {
      setWorking(false, elements.photoSave, "Сохранить");
    }
  }

  async function deletePhoto(photo) {
    if (working || !window.confirm("Удалить эту фотографию? Это действие нельзя отменить.")) {
      return;
    }
    setWorking(true);
    try {
      await api.deleteRevision(sectionName,"gallery_photos",photo);
      if(editingPhoto?.id===photo.id){api.clearDraft(sectionName);closePhotoEditor(false);}
      await loadPhotos();await loadAlbums();
      api.showMessage("Запись фотографии удалена. Файл оставлен до проверки ссылок.","success");
    } catch (error) {
      api.showMessage(api.readableError(error, "Не удалось удалить фотографию."), "error");
    } finally {
      setWorking(false);
    }
  }

  async function deleteAlbum(album) {
    if(working||!api.confirmDiscard(sectionName))return;
    setWorking(true);api.hideMessage();
    try{
      const {data:albumPhotos,error}=await api.getClient().from("gallery_photos").select("id,image_path").eq("album_id",album.id);
      if(error)throw error;
      const message="В альбоме «"+album.title+"» фотографий: "+albumPhotos.length+(album.event_id?". Альбом связан с турниром #"+album.event_id+".":".");
      if((albumPhotos.length||album.event_id)&&album.published){
        if(window.confirm(message+" Скрыть альбом вместо удаления?")){
          await api.saveRevision(sectionName,"gallery_albums",album,{published:false});
          await loadAlbums();api.showMessage("Альбом скрыт. Фотографии и связи сохранены.","success");
        }
        return;
      }
      if(album.event_id){api.showMessage(message+" Сначала снимите привязку к турниру.","error");return;}
      if(!window.confirm(message+" Удалить записи альбома и фотографий? Файлы останутся в хранилище до проверки ссылок."))return;
      await api.deleteRevision(sectionName,"gallery_albums",album);
      if(selectedAlbum?.id===album.id)clearSelectedAlbum();
      if(editingAlbum?.id===album.id){api.clearDraft(sectionName);closeAlbumEditor(false);}
      await loadAlbums();api.showMessage("Альбом удалён. Файлы не удалялись автоматически.","success");
    }catch(error){api.showMessage(api.readableError(error,"Не удалось удалить альбом."),"error");}
    finally{setWorking(false);}
  }

  function closeSelectedAlbum() {
    if (!api.confirmDiscard(sectionName)) {
      return;
    }
    clearSelectedAlbum();
    renderAlbums();
  }

  function clearSelectedAlbum() {
    loadedPhotoToken++;
    uploadQueue=[];
    deferredUploadRows=[];
    elements.files.required=true;
    selectedAlbum = null;
    photos = [];
    elements.photosPanel.hidden = true;
    elements.uploadForm.reset();
    elements.photoList.replaceChildren();
    closePhotoEditor(false);
  }

  function discardEditors() {
    api.stopDraft(sectionName);
    uploadQueue=[];
    deferredUploadRows=[];
    elements.files.required=true;
    editingAlbum = null;
    editingPhoto = null;
    elements.albumEditor.hidden = true;
    elements.photoEditor.hidden = true;
    elements.albumForm.reset();
    elements.photoForm.reset();
    elements.uploadForm.reset();
    api.setDirty(sectionName, false);
  }

  function discardChanges() {
    discardEditors();
  }

  function focusPanel(panel, field) {
    field.focus({ preventScroll: true });
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function createButton(text, className, handler) {
    const button = api.createElement("button", { text, className });
    button.type = "button";
    button.addEventListener("click", handler);
    return button;
  }

  function createStatus(published) {
    return api.createElement("span", {
      className: published ? "status status-published" : "status status-draft",
      text: published ? "Опубликовано" : "Черновик"
    });
  }

  function safeImageUrl(value) {
    if (!value) {
      return "";
    }
    try {
      const url = new URL(value, document.baseURI);
      return ["https:", "http:", "blob:", "data:"].includes(url.protocol) ? url.href : "";
    } catch (error) {
      return "";
    }
  }

  function setWorking(value, button, busyText) {
    working = value;
    api.setSectionBusy(sectionName, value);
    elements.uploadForm.inert=value;elements.albumForm.inert=value;elements.photoForm.inert=value;
    document.querySelectorAll('[data-admin-section="gallery"] button').forEach((control) => {
      control.disabled = value;
    });
    if (button) {
      button.textContent = value ? busyText : button === elements.upload ? "Загрузить" : "Сохранить";
    }
    if(!value)setUploadTarget();

  }

  function reset() {
    albums = [];
    competitions = null;
    photos = [];
    selectedAlbum = null;
    editingAlbum = null;
    editingPhoto = null;
    loaded = false;
    working = false;
    elements.albumList.replaceChildren();
    clearSelectedAlbum();
    closeAlbumEditor(false);
  }
})();
