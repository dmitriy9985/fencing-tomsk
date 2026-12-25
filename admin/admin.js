(function () {
  "use strict";

  const MAX_SOURCE_FILE_SIZE = 10 * 1024 * 1024;
  const MAX_UPLOAD_FILE_SIZE = 5 * 1024 * 1024;
  const MAX_IMAGE_SIDE = 1920;
  const MAX_ADDITIONAL_PHOTOS = 10;
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const STORAGE_BUCKET = "news-images";
  const ADMIN_SECTIONS = new Set(["desk","tournament","news", "calendar", "results", "gallery", "home", "training", "partners"]);

  const elements = {
    message: document.getElementById("message"),
    configPanel: document.getElementById("config-panel"),
    loginPanel: document.getElementById("login-panel"),
    loginForm: document.getElementById("login-form"),
    loginEmail: document.getElementById("login-email"),
    loginPassword: document.getElementById("login-password"),
    loginButton: document.getElementById("login-button"),
    dashboard: document.getElementById("dashboard"),
    accountLabel: document.getElementById("account-label"),
    sectionLinks: document.querySelectorAll("[data-section-link]"),
    adminSections: document.querySelectorAll("[data-admin-section]"),
    addButton: document.getElementById("add-button"),
    logoutButton: document.getElementById("logout-button"),
    refreshButton: document.getElementById("refresh-button"),
    newsList: document.getElementById("news-list"),
    editorPanel: document.getElementById("editor-panel"),
    editorTitle: document.getElementById("editor-title"),
    closeEditorButton: document.getElementById("close-editor-button"),
    cancelButton: document.getElementById("cancel-button"),
    newsForm: document.getElementById("news-form"),
    title: document.getElementById("news-title"),
    date: document.getElementById("news-date"),
    summary: document.getElementById("news-summary"),
    content: document.getElementById("news-content"),
    image: document.getElementById("news-image"),
    imageHelp: document.getElementById("image-help"),
    coverFit: document.getElementById("news-cover-fit"),
    coverFitField: document.getElementById("news-cover-fit-field"),
    coverCrop: document.getElementById("news-cover-crop"),
    additionalImages: document.getElementById("news-additional-images"),
    additionalImagesHelp: document.getElementById("additional-images-help"),
    additionalPhotos: document.getElementById("news-additional-photos"),
    published: document.getElementById("news-published"),
    saveButton: document.getElementById("save-button"),
    previewImage: document.getElementById("preview-image"),
    previewImagePlaceholder: document.getElementById("preview-image-placeholder"),
    previewDate: document.getElementById("preview-date"),
    previewTitle: document.getElementById("preview-title"),
    previewSummary: document.getElementById("preview-summary"),
    previewFullText: document.getElementById("preview-full-text"),
    previewStatus: document.getElementById("preview-status")
  };

  let client = null;
  let currentUser = null;
  let newsItems = [],newsLoadedOk=false;
  let editingItem = null;
  let previewObjectUrl = "";
  let additionalPhotos = [];
  let additionalPhotoKey = 0;
  let additionalLoadToken = 0;
  let busy = false;
  let activeSection = "",activeRoute=null,routeGeneration=0,newsEventContext=null;

  let newsBlockSchema = false;
  let newsCoverFitSchema = false;
  let newsPhotosReady = false;
  let retiredPhotoIds = [];
  let recoveredLocalPhotos = [], recoveredCoverNeeded=false, unifiedCover=null, unifiedCoverHash=null, unifiedCoverPath=null, lastNewsFocus=null;
  let draftController=null, mediaSelection=null;
  const blockRoot = document.getElementById("news-block-editor");
  const blockEditor = blockRoot && window.FFTONewsBlockEditor?.mount({
    root: blockRoot,
    onChange() {
      if (!elements.editorPanel.hidden) { window.SiteAdmin.setDirty("news", true); draftController?.changed(); }
      updatePreview();
    }
  });

  function previewPhotos() {
    return additionalPhotos.map(photo => ({
      image_path: photo.imagePath,
      image_url: photo.kind === "new" ? photo.previewUrl : photo.imageUrl,
      caption: photo.caption,
      alt_text: photo.altText
    }));
  }

  function syncNewsBlockPhotos() {
    blockEditor?.setPhotos(previewPhotos());
    if (!elements.editorPanel.hidden) updatePreview();
  }

  window.SiteAdmin.registerSection("news", { activate:loadNews,openRoute:openNewsRoute,discardChanges: () => closeEditor(true) });
  bindEvents();
  draftController=window.FFTONewsPrivateDraft?.setup({root:document.getElementById("news-draft-tools"),form:elements.newsForm,panel:elements.editorPanel,api:window.SiteAdmin,capture:capturePrivateNewsDraft,restore:restorePrivateNewsDraft,canEdit:()=>!busy,isPublished:()=>Boolean(editingItem?.published),publishedSnapshot:()=>editingItem?{title:editingItem.title,summary:editingItem.summary,content:editingItem.content,blocks:editingItem.content_blocks,cover_fit:editingItem.cover_fit}:null});
  mediaSelection=window.FFTONewsMediaSelection?.setup({root:document.getElementById("news-media-sheet"),api:window.SiteAdmin,applyToNews:applyUnifiedMedia,revokeFromNews:revokeUnifiedMedia,isBusy:()=>busy});
  start();

  async function start() {
    const config = window.SUPABASE_CONFIG;

    if (!isConfigured(config)) {
      showOnly("config");
      return;
    }

    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      showOnly("config");
      showMessage("Не удалось загрузить библиотеку Supabase. Проверьте подключение к интернету.", "error");
      return;
    }

    client = window.supabase.createClient(config.url, config.anonKey);

    try {
      const { data, error } = await client.auth.getSession();
      if (error) {
        throw error;
      }

      if (data.session && data.session.user) {
        await enterDashboard(data.session.user);
      } else {
        showOnly("login");
      }
    } catch (error) {
      showOnly("login");
      showMessage(readableError(error, "Не удалось проверить текущий вход."), "error");
    }
  }

  function bindEvents() {
    elements.loginForm.addEventListener("submit", handleLogin);
    elements.logoutButton.addEventListener("click", handleLogout);
    elements.addButton.addEventListener("click", openCreateForm);
    elements.refreshButton.addEventListener("click", loadNews);
    elements.closeEditorButton.addEventListener("click", () => closeEditor(false));
    elements.cancelButton.addEventListener("click", () => closeEditor(false));
    elements.newsForm.addEventListener("submit", saveNews);
    elements.newsForm.addEventListener("focusin",e=>{lastNewsFocus=e.target;});

    [elements.title, elements.date, elements.summary, elements.content, elements.published]
      .forEach((field) => field.addEventListener("input", () => {
        if (!elements.editorPanel.hidden) {
          window.SiteAdmin.setDirty("news", true);
        }
        updatePreview();
      }));

    elements.coverFit.addEventListener("change", () => {
      applyCoverPreview();
      if (!elements.editorPanel.hidden) window.SiteAdmin.setDirty("news", true);
    });
    elements.image.addEventListener("change", () => {unifiedCover=null;unifiedCoverHash=null;unifiedCoverPath=null;handlePreviewImage();});
    elements.additionalImages.addEventListener("change", handleAdditionalImages);
    elements.previewImage.addEventListener("error", () => setPreviewImage(""));
    window.addEventListener("hashchange", updateSectionFromHash);
  }

  async function handleLogin(event) {
    event.preventDefault();
    if (!client || busy || !elements.loginForm.reportValidity()) {
      return;
    }

    setBusy(true, elements.loginButton, "Входим…");
    hideMessage();

    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: elements.loginEmail.value.trim(),
        password: elements.loginPassword.value
      });

      if (error) {
        throw error;
      }

      if (!data.user) {
        throw new Error("Пользователь не найден.");
      }

      elements.loginPassword.value = "";
      await enterDashboard(data.user);
    } catch (error) {
      showMessage(readableError(error, "Не удалось войти. Проверьте email и пароль."), "error");
    } finally {
      setBusy(false, elements.loginButton, "Войти");
    }
  }

  async function enterDashboard(user) {
    const { data, error } = await client
      .from("admin_users")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error || !data) {
      await client.auth.signOut();
      showOnly("login");
      throw new Error("Для этого пользователя не выдан доступ администратора.");
    }

    currentUser = user;
    window.SiteAdmin.setSession(client, user);
    elements.accountLabel.textContent = user.email ? `Вы вошли как ${user.email}` : "Выполнен вход администратора";
    showOnly("dashboard");
    await updateSectionFromHash();
  }

  async function handleLogout() {
    if (!client || busy) {
      return;
    }

    if (activeSection && !window.SiteAdmin.confirmDiscard(activeSection)) {
      return;
    }

    setBusy(true, elements.logoutButton, "Выходим…");
    try {
      await client.auth.signOut();
    } finally {
      draftController?.logout();
      currentUser = null;
      newsItems = [];newsLoadedOk=false;
      closeEditor(true);
      window.SiteAdmin.clearSession();
      activeSection = "";activeRoute=null;routeGeneration++;
      window.dispatchEvent(new Event("ffto-admin-logout"));
      showOnly("login");
      setBusy(false, elements.logoutButton, "Выйти");
      showMessage("Вы вышли из админки.", "success");
    }
  }

  async function loadNews() {
    if (!client || !currentUser) {
      return;
    }

    renderLoading();
    newsLoadedOk=false;elements.addButton.disabled=true;elements.refreshButton.disabled = true;

    try {
      const query = fields => client.from("news").select(fields)
        .order("date", { ascending: false }).order("created_at", { ascending: false });
      const base = "id,title,date,date_label,summary,content,image_url,image_path,published,created_at,updated_at";
      const { data, error, newsFields } = await window.FFTOCover.readNews(query, base, { blocks: true });
      if (!error) {
        newsBlockSchema = newsFields.has("content_blocks");
        newsCoverFitSchema = newsBlockSchema && newsFields.has("cover_fit");
      }

      if (error) {
        throw error;
      }

      newsItems = Array.isArray(data) ? data : [];newsLoadedOk=true;elements.addButton.disabled=false;
      renderNewsList();
    } catch (error) {
      elements.newsList.replaceChildren(createStateBlock("Не удалось загрузить список новостей.", "empty-state"));
      showMessage(readableError(error, "Не удалось загрузить список новостей."), "error");
    } finally {
      elements.refreshButton.disabled = false;
    }
  }

  function renderLoading() {
    elements.newsList.replaceChildren(createStateBlock("Загружаем новости…", "loading-state"));
  }

  function renderNewsList() {
    if (newsItems.length === 0) {
      elements.newsList.replaceChildren(createStateBlock("Новостей пока нет. Нажмите «Добавить новость».", "empty-state"));
      return;
    }

    const fragment = document.createDocumentFragment();
    newsItems.forEach((item) => fragment.append(createNewsRow(item)));
    elements.newsList.replaceChildren(fragment);
  }

  function createNewsRow(item) {
    const row = document.createElement("article");
    row.className = "news-row";

    const imageWrap = document.createElement("div");
    imageWrap.className = "news-row-image";

    if (item.image_url) {
      const image = document.createElement("img");
      image.src = resolveAdminImageUrl(item.image_url);
      image.alt = "";
      image.loading = "lazy";
      image.addEventListener("error", () => {
        imageWrap.textContent = "Нет фото";
      }, { once: true });
      imageWrap.append(image);
    } else {
      imageWrap.textContent = "Нет фото";
    }

    const content = document.createElement("div");
    content.className = "news-row-content";

    const date = document.createElement("p");
    date.className = "news-row-date";
    date.textContent = item.date_label || formatDate(item.date);

    const title = document.createElement("h3");
    title.textContent = item.title;

    const status = document.createElement("span");
    status.className = item.published ? "status status-published" : "status status-draft";
    status.textContent = item.published ? "Опубликовано" : "Черновик";
    content.append(date, title, status);

    const actions = document.createElement("div");
    actions.className = "news-actions";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "button button-secondary button-small";
    editButton.textContent = "Изменить";
    editButton.addEventListener("click", () => void openEditForm(item.id));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "button button-danger button-small";
    deleteButton.textContent = "Удалить";
    deleteButton.addEventListener("click", () => deleteNews(item.id));

    actions.append(editButton, deleteButton);
    row.append(imageWrap, content, actions);
    return row;
  }

  function renderNewsEventContext(event){
    elements.newsForm.querySelector(".t3-news-event-context")?.remove();
    if(!event)return;
    const panel=document.createElement("div");panel.className="t3-context t3-news-event-context";
    panel.append(document.createTextNode("Новая новость будет связана с турниром: "+event.title+". Дата новости остаётся отдельной."));
    const p=document.createElement("p"),a=document.createElement("a");a.href="#tournament/"+event.id;a.textContent="Материалы турнира";p.append(a);panel.append(p);
    elements.newsForm.prepend(panel);
  }
  async function openNewsRoute(route,stillActive){
    if(!newsLoadedOk||!stillActive())return;
    if(route.id==="new"){
      let event=null;
      if(route.event){
        const response=await client.from("competition_events").select("id,title,updated_at").eq("id",route.event).maybeSingle();
        if(response.error||!response.data){showMessage("Турнир не найден или недоступен. Новость не создаётся без подтверждённой связи.","error");return;}
        event=response.data;
      }
      if(stillActive())openCreateForm(null,event);
    }else if(route.id!=null&&stillActive())await openEditForm(route.id);
  }

  function openCreateForm(_click,event=null) {
    if(mediaSelection?.isBusy())return;
    if (!elements.editorPanel.hidden && !window.SiteAdmin.confirmDiscard("news")) {
      return;
    }
    window.SiteAdmin.stopDraft("news");
    editingItem = null;newsEventContext=event;
    resetAdditionalPhotos();
    elements.newsForm.reset();renderNewsEventContext(event);
    if(event)elements.title.value=event.title;
    newsPhotosReady = true;
    setCoverFit(null);
    blockEditor?.set(null, "", newsBlockSchema);
    elements.date.value = todayAsInputValue();
    elements.editorTitle.textContent = "Новая новость";
    elements.imageHelp.textContent = "JPG, JPEG, PNG или WEBP. Обложка нужна для публикации; приватный черновик можно сохранить без неё. До 10 МБ.";
    clearPreviewObjectUrl();
    setPreviewImage("");
    elements.editorPanel.hidden = false;
    window.SiteAdmin.setDirty("news", false);
    bindNewsDraft();mediaSelection?.open(event?.id);
    window.FFTOAdminRoute?.remember({section:"news",id:"new",event:event?.id});
    updatePreview();
    elements.title.focus({ preventScroll: true });
    elements.editorPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function renderProtocolNotice(item){
    const box=document.getElementById("news-protocol-warning");
    if(!box)return;box.hidden=true;box.replaceChildren();
    try{
      const client=window.SiteAdmin.getClient();
      const [direct,eventLinks]=await Promise.all([
        client.from("competition_results").select("id,title").eq("news_id",item.id),
        client.from("competition_event_news").select("event_id").eq("news_id",item.id)
      ]);
      if(direct.error||eventLinks.error)throw direct.error||eventLinks.error;
      const byId=new Map((direct.data||[]).map(r=>[r.id,r]));
      const events=[...new Set((eventLinks.data||[]).map(l=>l.event_id))];
      if(events.length){const related=await client.from("competition_results").select("id,title").in("event_id",events);
        if(related.error)throw related.error;for(const r of related.data||[])byId.set(r.id,r);}
      const results=[...byId.values()];
      if(editingItem?.id!==item.id||!results.length)return;
      const {data:versions,error:versionError}=await client.from("competition_result_protocol_versions").select("id,result_id,version_no,confirmed_at").in("result_id",results.map(r=>r.id)).order("version_no",{ascending:false});
      if(versionError)throw versionError;if(editingItem?.id!==item.id)return;
      const latest=new Map();for(const v of versions||[])if(!latest.has(v.result_id))latest.set(v.result_id,v);
      if(!latest.size)return;
      const title=document.createElement("strong");title.textContent="Проверьте расхождения с исправленными протоколами";box.append(title);
      const note=document.createElement("p");note.textContent="Авторский текст не изменён автоматически. Сверьте указанные результаты перед следующей публикацией.";box.append(note);
      for(const result of results){const v=latest.get(result.id);if(!v)continue;const link=document.createElement("a");link.href="#results/"+result.id;link.textContent=result.title+" · версия "+v.version_no;const p=document.createElement("p");p.append(link);box.append(p);}
      box.hidden=false;
    }catch{if(editingItem?.id===item.id){box.textContent="Проверка исправленных протоколов недоступна; при изменении новости сверяйте официальный источник.";box.hidden=false;}}
  }
  async function openEditForm(id) {
    if(mediaSelection?.isBusy())return;
    if (!elements.editorPanel.hidden && !window.SiteAdmin.confirmDiscard("news")) {
      return;
    }
    const item = newsItems.find((candidate) => String(candidate.id) === String(id));
    if (!item) {
      showMessage("Новость не найдена. Обновите список.", "error");
      return;
    }

    window.SiteAdmin.stopDraft("news");
    editingItem = item;newsEventContext=null;renderNewsEventContext(null);void renderProtocolNotice(item);
    resetAdditionalPhotos();
    elements.newsForm.reset();
    elements.title.value = item.title || "";
    elements.date.value = item.date || "";
    elements.summary.value = item.summary || "";
    setCoverFit(item);
    elements.content.value = item.content || "";
    blockEditor?.set(item.content_blocks, elements.content.value, false);
    elements.published.checked = Boolean(item.published);
    elements.editorTitle.textContent = "Изменение новости";
    elements.imageHelp.textContent = "Оставьте поле пустым, чтобы сохранить текущую фотографию. Новый файл: JPG, JPEG, PNG или WEBP, до 10 МБ.";
    clearPreviewObjectUrl();
    setPreviewImage(resolveAdminImageUrl(item.image_url));
    elements.editorPanel.hidden = false;
    window.SiteAdmin.setDirty("news", false);
    updatePreview();
    renderAdditionalLoading();
    await loadAdditionalPhotos(item.id);
    if(editingItem?.id===item.id){bindNewsDraft();mediaSelection?.open(null);window.FFTOAdminRoute?.remember({section:"news",id:item.id});}
    elements.editorPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function newsDraftKey(){return String(editingItem?.id??("new"+(newsEventContext?"@"+newsEventContext.id:"")));}
  function captureNewsExtras(){return {blocks:blockEditor?.snapshot(),crop:newsCrop.changed()?newsCrop.value():undefined,removed:[...retiredPhotoIds],coverPending:Boolean(unifiedCover||elements.image.files?.[0]||recoveredCoverNeeded),coverFileName:(unifiedCover||elements.image.files?.[0])?.name,photos:additionalPhotos.map(p=>({kind:p.kind,id:p.id,imagePath:p.imagePath,caption:p.caption,altText:p.altText,unifiedHash:p.unifiedHash,fileName:p.file?.name})).concat(recoveredLocalPhotos)};}
  function restoreNewsExtras(d){
    if(!d)return;blockEditor?.restore(d.blocks);if("crop" in d)newsCrop.restore(d.crop);
    recoveredCoverNeeded=Boolean(d.coverPending&&!(unifiedCover||elements.image.files?.[0]));
    const byId=new Map(additionalPhotos.map(p=>[String(p.id),p]));
    if(d.photos){additionalPhotos.filter(p=>p.kind==="new"&&p.previewUrl).forEach(p=>URL.revokeObjectURL(p.previewUrl));const restored=d.photos.filter(p=>p.kind==="existing").map(p=>{const existing=byId.get(String(p.id));return existing&&{...existing,caption:p.caption,altText:p.altText};}).filter(Boolean);
      const used=new Set(restored.map(p=>String(p.id)));additionalPhotos=[...restored,...additionalPhotos.filter(p=>p.kind==="existing"&&!used.has(String(p.id))&&!d.removed?.some(id=>String(id)===String(p.id)))];
      retiredPhotoIds=d.removed||[];recoveredLocalPhotos=d.photos.filter(p=>p.kind==="new");
      if(recoveredLocalPhotos.length||recoveredCoverNeeded)showMessage("Файлы не хранятся в черновике. Выберите заново обложку/фото в прежнем порядке; подписи и ссылки блоков восстановлены.","error");
    }renderAdditionalPhotos();updatePreview();
  }
  function capturePrivateNewsDraft(){const fields=Array.from(elements.newsForm.elements).filter(x=>x.id&&["news-title","news-date","news-summary","news-content","news-cover-fit","news-block-mode","news-published"].includes(x.id)).map(x=>[x.id,x.type==="checkbox"?x.checked:x.value]);
    const cards=[...blockRoot.querySelectorAll(".news-block-card")],card=lastNewsFocus?.closest?.(".news-block-card");return {fields,extra:captureNewsExtras(),position:card?cards.indexOf(card):null};}
  function restorePrivateNewsDraft(snapshot){for(const [id,value] of snapshot.fields||[]){const node=document.getElementById(id);if(!node||!elements.newsForm.contains(node)||!["news-title","news-date","news-summary","news-content","news-cover-fit","news-block-mode","news-published"].includes(id))continue;if(node.type==="checkbox")node.checked=Boolean(value);else node.value=value;}
    // Restoring a draft is not permission to publish it. Keep current published status and require usual explicit save.
    elements.published.checked=Boolean(editingItem?.published);restoreNewsExtras(snapshot.extra);applyCoverPreview();updatePreview();if(Number.isInteger(snapshot.position)){const card=blockRoot.querySelectorAll(".news-block-card")[snapshot.position];if(card){card.scrollIntoView({block:"center"});lastNewsFocus=card.querySelector("textarea,input,button");}}}
  function bindNewsDraft(){window.SiteAdmin.bindDraft("news",newsDraftKey(),elements.newsForm,{version:editingItem?.updated_at??null,operationScope:"news:"+(editingItem?.id??"new"),capture:captureNewsExtras,restore:restoreNewsExtras});draftController?.open(newsDraftKey(),editingItem?.updated_at??null);}

  function closeEditor(skipConfirmation) {
    if(mediaSelection?.isBusy())return;
    if (!skipConfirmation && !window.SiteAdmin.confirmDiscard("news")) {
      return;
    }
    draftController?.close();mediaSelection?.close();
    window.SiteAdmin.stopDraft("news");
    editingItem = null;newsEventContext=null;renderNewsEventContext(null);const warning=document.getElementById("news-protocol-warning");if(warning){warning.hidden=true;warning.replaceChildren();}
    resetAdditionalPhotos();
    elements.editorPanel.hidden = true;
    elements.newsForm.reset();
    blockEditor?.set(null, "", false);
    clearPreviewObjectUrl();
    setPreviewImage("");
    window.SiteAdmin.setDirty("news", false);
  }

  function updatePreview() {
    elements.previewTitle.textContent = elements.title.value.trim() || "Заголовок новости";
    elements.previewDate.textContent = elements.date.value ? formatDate(elements.date.value) : "Дата новости";
    window.FFTOTextPreview(elements.previewSummary, elements.summary.value, "Краткое описание появится здесь.", 3);
    const preview = blockEditor?.getPreview();
    if (preview) {
      elements.previewFullText.innerHTML = window.FFTONewsBlocks.render(preview, previewPhotos(), {
        preview: true, storageOrigin: window.SUPABASE_CONFIG?.url, title: elements.title.value
      }) || "<p>Заполните первый блок новости.</p>";
    } else if (blockEditor?.get()) {
      elements.previewFullText.textContent = "Предпросмотр появится после заполнения блоков.";
    } else {
      window.FFTOTextPreview(elements.previewFullText, elements.content.value, "Полный текст появится здесь.", 3);
    }
    elements.previewStatus.textContent = elements.published.checked ? (editingItem?.published?"Опубликовано · предпросмотр правок":"Будет опубликовано после сохранения") : "Черновик";
    elements.previewStatus.className = elements.published.checked
      ? "status status-published"
      : "status status-draft";
  }

  function handlePreviewImage() {
    clearPreviewObjectUrl();
    const file = unifiedCover || (elements.image.files && elements.image.files[0]);

    if (!file) {
      setPreviewImage(editingItem ? resolveAdminImageUrl(editingItem.image_url) : "");
      return;
    }

    const validationError = validateImage(file);
    if (validationError) {
      elements.image.value = "";
      setPreviewImage(editingItem ? resolveAdminImageUrl(editingItem.image_url) : "");
      showMessage(validationError, "error");
      return;
    }

    recoveredCoverNeeded=false;
    previewObjectUrl = URL.createObjectURL(file);
    setPreviewImage(previewObjectUrl, null);
    window.SiteAdmin.setDirty("news", true);
  }

  function setCoverFit(item) {
    elements.coverFitField.hidden = !newsCoverFitSchema;
    elements.coverFit.disabled = !newsCoverFitSchema;
    elements.coverFit.value = item
      ? (["contain", "cover"].includes(item.cover_fit) ? item.cover_fit : "")
      : (newsCoverFitSchema ? "contain" : "");
  }

  const newsCrop = window.createCoverCropEditor(elements.coverCrop, {
    defaults: [50, 27],
    onChange() {
      applyCoverPreview();
      window.SiteAdmin.setDirty("news", true);draftController?.changed();
    }
  });

  function applyCoverPreview() {
    const mode = newsCoverFitSchema ? elements.coverFit.value : "";
    const position = newsCrop.changed() ? newsCrop.value() : coverPreviewPosition;
    window.FFTOCover.applyNews(elements.previewImage, mode, position);
    // Keep legacy manual crop available when the new selector has no explicit choice.
    elements.coverCrop.hidden = elements.previewImage.hidden || mode === "contain";
  }

  let coverPreviewPosition = null;
  function setPreviewImage(source, position = editingItem?.cover_position) {
    coverPreviewPosition = position || null;
    newsCrop.show(source, position);
    if (source) {
      elements.previewImage.src = source;
      elements.previewImage.hidden = false;
      elements.previewImagePlaceholder.hidden = true;
    } else {
      elements.previewImage.removeAttribute("src");
      elements.previewImage.hidden = true;
      elements.previewImagePlaceholder.hidden = false;
    }
    applyCoverPreview();
  }

  function clearPreviewObjectUrl() {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = "";
    }
  }

  function resetAdditionalPhotos() {
    additionalLoadToken += 1;
    newsPhotosReady = false;
    retiredPhotoIds = [];
    recoveredLocalPhotos = [];recoveredCoverNeeded=false;unifiedCover=null;unifiedCoverHash=null;unifiedCoverPath=null;lastNewsFocus=null;
    additionalPhotos.forEach((photo) => {
      if (photo.kind === "new" && photo.previewUrl) {
        URL.revokeObjectURL(photo.previewUrl);
      }
    });
    additionalPhotos = [];
    elements.additionalImages.value = "";
    renderAdditionalPhotos();
  }

  function renderAdditionalLoading() {
    elements.additionalPhotos.replaceChildren(
      createStateBlock("Загружаем дополнительные фотографии…", "additional-photo-state")
    );
  }

  async function loadAdditionalPhotos(newsId) {
    const token = ++additionalLoadToken;
    const { data, error } = await client
      .from("news_photos")
      .select("id,news_id,image_url,image_path,caption,alt_text,sort_order,created_at")
      .eq("news_id", newsId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (token !== additionalLoadToken || !editingItem || String(editingItem.id) !== String(newsId)) {
      return;
    }

    if (error) {
      additionalPhotos = [];
      elements.additionalPhotos.replaceChildren(
        createStateBlock(
          isMissingNewsPhotosTable(error)
            ? "Дополнительные фотографии недоступны. Сначала примените миграцию news-multiple-photos.sql."
            : readableError(error, "Не удалось загрузить дополнительные фотографии."),
          "additional-photo-state additional-photo-state-error"
        )
      );
      elements.additionalImages.disabled = true;
      return;
    }

    newsPhotosReady = true;
    blockEditor?.set(editingItem.content_blocks, elements.content.value, newsBlockSchema);
    elements.additionalImages.disabled = false;
    additionalPhotos = (Array.isArray(data) ? data : []).map((photo) => ({
      kind: "existing",
      id: photo.id,
      newsId: photo.news_id,
      imageUrl: photo.image_url,
      imagePath: photo.image_path,
      caption: photo.caption || "",
      altText: photo.alt_text || "",
      createdAt: photo.created_at
    }));
    renderAdditionalPhotos();
  }

  function handleAdditionalImages() {
    const files = Array.from(elements.additionalImages.files || []);
    elements.additionalImages.value = "";
    if (files.length === 0) {
      return;
    }

    if (additionalPhotos.length + files.length > MAX_ADDITIONAL_PHOTOS) {
      showMessage(`Можно добавить не более ${MAX_ADDITIONAL_PHOTOS} дополнительных фотографий.`, "error");
      return;
    }

    for (const file of files) {
      const validationError = validateImage(file);
      if (validationError) {
        showMessage(`${file.name}: ${validationError}`, "error");
        return;
      }
    }

    const anonymous=recoveredLocalPhotos.filter(p=>!p.fileName);
    if(anonymous.length&&anonymous.length===files.length&&!window.confirm("Связать выбранные файлы с отсутствующими местами черновика в указанном порядке? Проверьте соответствие исходных снимков."))return;
    if(anonymous.length&&anonymous.length!==files.length){showMessage("Для черновика с другого устройства выберите все отсутствующие фото в прежнем порядке.","error");return;}
    files.forEach((file,index) => {
      const old=recoveredLocalPhotos.find(p=>p.fileName===file.name)||anonymous[index];
      if(old)recoveredLocalPhotos=recoveredLocalPhotos.filter(p=>p!==old);
      additionalPhotos.push({
        kind: "new",
        key: `new-${++additionalPhotoKey}`,
        file,unifiedHash:old?.unifiedHash,
        previewUrl: URL.createObjectURL(file),
        imagePath: old?.imagePath || createStoragePath(file.type, "additional"),
        caption: old?.caption || "",
        altText: old?.altText || ""
      });
    });
    window.SiteAdmin.setDirty("news", true);draftController?.changed();
    renderAdditionalPhotos();
  }

  function applyUnifiedMedia({cover,photos}){
    const additions=photos.filter(r=>!additionalPhotos.some(p=>p.unifiedHash===r.hash));
    if(additionalPhotos.length+additions.length>MAX_ADDITIONAL_PHOTOS)throw Error("В статье не более 10 дополнительных фотографий. Сократите выбор.");
    if(cover&&unifiedCoverHash!==cover.hash){unifiedCover=new File([cover.file],cover.file.name,{type:cover.file.type,lastModified:cover.file.lastModified});unifiedCoverHash=cover.hash;const k="news-a5-cover:"+newsDraftKey()+":"+cover.hash;unifiedCoverPath=window.SiteAdmin.readLocal(k)||createStoragePath(cover.file.type,"");if(!window.SiteAdmin.writeLocal(k,unifiedCoverPath)){unifiedCover=null;unifiedCoverHash=null;unifiedCoverPath=null;throw Error("Журнал обложки недоступен. Файл не назначен.");}elements.image.value="";handlePreviewImage();}
    for(const row of additions){const file=new File([row.file],row.file.name,{type:row.file.type,lastModified:row.file.lastModified});const previous=recoveredLocalPhotos.find(p=>p.unifiedHash===row.hash);if(previous)recoveredLocalPhotos=recoveredLocalPhotos.filter(p=>p!==previous);
      additionalPhotos.push({kind:"new",key:`new-${++additionalPhotoKey}`,file,unifiedHash:row.hash,previewUrl:URL.createObjectURL(file),imagePath:previous?.imagePath||createStoragePath(file.type,"additional"),caption:row.caption,altText:row.alt});}
    for(const row of photos){const existing=additionalPhotos.find(p=>p.unifiedHash===row.hash);if(existing){existing.caption=row.caption;existing.altText=row.alt;}}
    const ordered=photos.map(r=>additionalPhotos.find(p=>p.unifiedHash===r.hash)).filter(Boolean);let position=0;additionalPhotos=additionalPhotos.map(p=>ordered.includes(p)?ordered[position++]:p);
    window.SiteAdmin.setDirty("news",true);draftController?.changed();renderAdditionalPhotos();return "Фото назначены редактору. Разместите их в блоках статьи; файлы не отправлены.";}

  function revokeUnifiedMedia(row){if(unifiedCoverHash===row.hash){unifiedCover=null;unifiedCoverHash=null;unifiedCoverPath=null;clearPreviewObjectUrl();setPreviewImage(editingItem?resolveAdminImageUrl(editingItem.image_url):"");}
    const denied=additionalPhotos.filter(p=>p.unifiedHash===row.hash);for(const photo of denied){if(blockEditor?.removePath(photo.imagePath)===false){showMessage("Формат блока неизвестен; публикация заблокирована до проверки ссылок.","error");}if(photo.previewUrl)URL.revokeObjectURL(photo.previewUrl);}
    additionalPhotos=additionalPhotos.filter(p=>p.unifiedHash!==row.hash);window.SiteAdmin.setDirty("news",true);draftController?.changed();renderAdditionalPhotos();}

  function renderAdditionalPhotos() {
    if (!elements.additionalPhotos) {
      return;
    }

    syncNewsBlockPhotos();
    const remaining = MAX_ADDITIONAL_PHOTOS - additionalPhotos.length;
    elements.additionalImages.disabled = remaining === 0;
    elements.additionalImagesHelp.textContent = remaining > 0
      ? `Добавлено: ${additionalPhotos.length} из ${MAX_ADDITIONAL_PHOTOS}. Можно выбрать ещё ${remaining}.`
      : `Добавлено максимальное количество: ${MAX_ADDITIONAL_PHOTOS}.`;

    if (additionalPhotos.length === 0) {
      elements.additionalPhotos.replaceChildren(
        createStateBlock("Дополнительных фотографий пока нет.", "additional-photo-state")
      );
      return;
    }

    const fragment = document.createDocumentFragment();
    additionalPhotos.forEach((photo, index) => fragment.append(createAdditionalPhotoEditor(photo, index)));
    elements.additionalPhotos.replaceChildren(fragment);
  }

  function createAdditionalPhotoEditor(photo, index) {
    const card = document.createElement("article");
    card.className = "additional-photo-item";

    const imageWrap = document.createElement("div");
    imageWrap.className = "additional-photo-preview";
    const image = document.createElement("img");
    image.src = photo.kind === "new" ? photo.previewUrl : resolveAdminImageUrl(photo.imageUrl);
    image.alt = "";
    image.addEventListener("error", () => {
      imageWrap.textContent = "Не удалось показать фото";
    }, { once: true });
    imageWrap.append(image);

    const fields = document.createElement("div");
    fields.className = "additional-photo-fields";
    const number = document.createElement("b");
    number.textContent = `Фотография ${index + 1}`;

    const captionLabel = document.createElement("label");
    captionLabel.textContent = "Подпись";
    const caption = document.createElement("input");
    caption.type = "text";
    caption.maxLength = 500;
    caption.value = photo.caption;
    caption.addEventListener("input", () => {
      photo.caption = caption.value;
      syncNewsBlockPhotos();
      window.SiteAdmin.setDirty("news", true);
    });
    captionLabel.append(caption);

    const altLabel = document.createElement("label");
    altLabel.textContent = "Описание для доступности";
    const altText = document.createElement("input");
    altText.type = "text";
    altText.maxLength = 300;
    altText.value = photo.altText;
    altText.addEventListener("input", () => {
      photo.altText = altText.value;
      syncNewsBlockPhotos();
      window.SiteAdmin.setDirty("news", true);
    });
    altLabel.append(altText);

    const actions = document.createElement("div");
    actions.className = "additional-photo-actions";
    actions.append(
      createPhotoAction("↑", "Переместить фотографию выше", index === 0, () => moveAdditionalPhoto(index, -1)),
      createPhotoAction("↓", "Переместить фотографию ниже", index === additionalPhotos.length - 1, () => moveAdditionalPhoto(index, 1)),
      createPhotoAction("Удалить", "Удалить фотографию", false, () => void removeAdditionalPhoto(photo))
    );

    fields.append(number, captionLabel, altLabel, actions);
    card.append(imageWrap, fields);
    return card;
  }

  function createPhotoAction(text, label, disabled, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = text === "Удалить"
      ? "button button-danger button-small"
      : "button button-secondary button-small";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    button.disabled = disabled;
    button.addEventListener("click", action);
    return button;
  }

  function moveAdditionalPhoto(index, direction) {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= additionalPhotos.length) {
      return;
    }
    const selected = additionalPhotos[index];
    additionalPhotos[index] = additionalPhotos[nextIndex];
    additionalPhotos[nextIndex] = selected;
    window.SiteAdmin.setDirty("news", true);draftController?.changed();
    renderAdditionalPhotos();
  }

  async function removeAdditionalPhoto(photo) {
    if (busy) return;
    if (blockEditor?.referencesPath(photo.imagePath)) {
      showMessage("Сначала уберите фотографию из блочной статьи, в том числе если блоки временно скрыты.", "error");
      return;
    }
    if(photo.kind==="existing"){
      if(!newsBlockSchema){showMessage("Нужен атомарный редактор. Удаление не выполнено.","error");return;}
      if(!window.confirm("Убрать фотографию из новости при следующем сохранении? Файл останется в хранилище до проверки связей."))return;
      retiredPhotoIds.push(photo.id);
    } else URL.revokeObjectURL(photo.previewUrl);
    additionalPhotos=additionalPhotos.filter(item=>item!==photo);
    window.SiteAdmin.setDirty("news",true);draftController?.changed();
    renderAdditionalPhotos();
  }

  async function saveNews(event) {
    event.preventDefault();
    if (!client || !currentUser || busy || mediaSelection?.isBusy() || !elements.newsForm.reportValidity()) {
      return;
    }

    const selectedFile = unifiedCover || (elements.image.files && elements.image.files[0]);
    if(recoveredCoverNeeded&&!selectedFile){showMessage("Выберите обложку заново или отмените восстановленные правки.","error");return;}
    if(!elements.published.checked&&(unifiedCover||additionalPhotos.some(p=>p.unifiedHash))){showMessage("Фото подборки остаются на устройстве до публикации. Используйте кнопку «Черновик» для текста и структуры.","error");return;}
    if(editingItem?.published&&elements.published.checked&&!window.confirm("Сохранение изменит опубликованный материал. Проверьте предпросмотр. Продолжить?"))return;
    if ((!editingItem || !editingItem.image_url) && !selectedFile) {
      showMessage("Для сохранения новости нужна обложка. Без неё используйте «Черновик».", "error");
      elements.image.focus();
      return;
    }

    if (selectedFile) {
      const validationError = validateImage(selectedFile);
      if (validationError) {
        showMessage(validationError, "error");
        return;
      }
    }

    if (!newsBlockSchema) {
      showMessage("Атомарное сохранение недоступно. Чтобы не потерять фото, запись заблокирована до обновления схемы.", "error");
      return;
    }
    if(recoveredLocalPhotos.length){
      showMessage("Перед сохранением выберите повторно файлы из восстановленного черновика: "+recoveredLocalPhotos.map(p=>p.fileName).join(", "),"error");
      return;
    }
    const risk=blockEditor?.hiddenRisk()||[];
    if(risk.length&&!window.confirm("При сохранении в обычном формате в опубликованную версию не попадут: "+risk.join(", ")+". Локальная копия останется в этой вкладке. Продолжить?"))return;
    await saveStructuredNews(selectedFile, Boolean(risk.length));
  }

  async function saveStructuredNews(selectedFile,keepDraft=false) {
    if (editingItem && !newsPhotosReady) {
      showMessage("Не удалось получить список дополнительных фотографий. Откройте новость заново перед сохранением.", "error");
      return;
    }
    const doc = blockEditor?.get() ?? null;
    if (doc !== null) {
      const validation = window.FFTONewsBlocks.validate(doc, { paths: additionalPhotos.map(photo => photo.imagePath), authoringRosters: true });
      if (!validation.ok) {
        showMessage(validation.errors[0] || "Проверьте блоки новости и фотографии.", "error");
        return;
      }
    }
    const date = elements.date.value;
    const fallback = doc?.blocks.filter(block => block.type === "text").map(block => block.text).join("\n\n").trim();
    const payload = {
      title: elements.title.value.trim(), date,
      date_label: editingItem?.date === date ? editingItem.date_label : null,
      summary: elements.summary.value.trim(),
      content: doc ? Array.from(fallback || elements.summary.value.trim()).slice(0, 20000).join("") : elements.content.value.trim(),
      image_url: editingItem?.image_url || "", image_path: editingItem?.image_path || null,
      published: elements.published.checked
    };
    if (!payload.title || !payload.summary || !payload.content) {
      showMessage("Проверьте заголовок, краткое описание и текст.", "error");
      return;
    }
    if (newsCrop.changed() || (selectedFile && editingItem?.cover_position)) payload.cover_position = newsCrop.value();
    const requestedPhotos = additionalPhotos.map(photo => ({ ...photo }));
    const removedIds = [...retiredPhotoIds];
    const context=newsEventContext;let returnEvent=null;
    elements.newsForm.inert = true;
    setBusy(true, elements.saveButton, "Сохраняем…");
    hideMessage();
    try {
      if (selectedFile) {
        const cover=await window.SiteAdmin.uploadAsset(STORAGE_BUCKET,"",selectedFile,"news-cover",selectedFile===unifiedCover?unifiedCoverPath:null);
        payload.image_path=cover.path;payload.image_url=cover.url;
      }
      const photos = [];
      for (const photo of requestedPhotos) {
        const record = { id: photo.id ?? null, image_path: photo.imagePath,
          caption: photo.caption.trim() || null, alt_text: photo.altText.trim() || null };
        if (photo.kind === "new") record.image_url=(await window.SiteAdmin.uploadAsset(STORAGE_BUCKET,"additional",photo.file,"news-photo",photo.imagePath)).url;
        photos.push(record);
      }
      const response=await window.SiteAdmin.saveOperation("news:"+(editingItem?.id??"new"),"news",{
        p_id:editingItem?.id??null,p_expected_updated_at:editingItem?.updated_at??null,
        p_news:payload,p_blocks:doc,p_photos:photos,p_removed_ids:removedIds,
        p_cover_fit:newsCoverFitSchema?elements.coverFit.value||null:null,
        ...(context&&!editingItem?{p_event_id:context.id,p_event_expected:context.updated_at}:{})
      });
      // Returned retired paths are deliberately retained. No irreversible Storage
      // delete during a content write; a separate verified orphan cleanup is required.
      if(!keepDraft)window.SiteAdmin.clearDraft("news");
      window.SiteAdmin.setDirty("news", false);
      closeEditor(true);
      if(context)returnEvent=context.id;
      await loadNews();
      showMessage(response.retired_paths?.length?"Новость сохранена. Прежние файлы оставлены до проверки ссылок.":"Новость сохранена.","success");
    } catch(error){
      if(!(await window.SiteAdmin.showConflict(error,"news",editingItem?.id,{...payload,blocks:doc,photos:requestedPhotos.map(p=>({id:p.id,imagePath:p.imagePath,caption:p.caption,altText:p.altText}))},elements.newsForm)))
        showMessage(readableError(error,"Не удалось сохранить новость. Правки и выбранные материалы остались в форме; повтор не создаст дубль."),"error");
    } finally {
      elements.newsForm.inert = false;
      setBusy(false, elements.saveButton, "Сохранить");
      if(returnEvent)window.FFTOAdminRoute.navigate({section:"tournament",id:returnEvent});
    }
  }

  async function deleteNews(id) {
    if(!client||!currentUser||busy)return;
    const item=newsItems.find(x=>String(x.id)===String(id));
    if(!item)return;
    if(!elements.editorPanel.hidden&&!window.SiteAdmin.confirmDiscard("news"))return;
    busy=true;window.SiteAdmin.setSectionBusy("news",true);setListButtonsDisabled(true);
    try {
      const [refs,images,direct]=await Promise.all([
        client.from("competition_results").select("id,title").eq("news_id",item.id),
        client.from("news_photos").select("id,image_path").eq("news_id",item.id),
        client.from("competition_event_news").select("event_id").eq("news_id",item.id)
      ]);
      if(refs.error||images.error||direct.error)throw refs.error||images.error||direct.error;
      if(refs.data?.length||direct.data?.length){
        if(item.published&&window.confirm("Новость связана с материалами: "+[...refs.data.map(r=>r.title),...direct.data.map(x=>"турнир №"+x.event_id)].join("; ")+". Скрыть вместо удаления?")){
          await window.SiteAdmin.saveRevision("news","news",item,{published:false});
          await loadNews();showMessage("Новость скрыта; связи сохранены.","success");
        }else showMessage("Удаление недоступно: есть связанные материалы.","error");
        return;
      }
      if(!window.confirm("Удалить новость «"+item.title+"» и "+images.data.length+" записи фотографий? Файлы останутся в хранилище до проверки ссылок."))return;
      await window.SiteAdmin.deleteRevision("news","news",item);
      if(editingItem?.id===item.id){window.SiteAdmin.clearDraft("news");closeEditor(true);}
      await loadNews();showMessage("Новость удалена. Файлы не удалялись автоматически.","success");
    }catch(error){showMessage(window.SiteAdmin.readableError(error,"Не удалось удалить новость. Проверьте её текущую версию."),"error");}
    finally{busy=false;window.SiteAdmin.setSectionBusy("news",false);setListButtonsDisabled(false);}
  }

  function validateImage(file) {
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      return "Разрешены только изображения JPG, JPEG, PNG и WEBP.";
    }

    if (file.size > MAX_SOURCE_FILE_SIZE) {
      return "Файл слишком большой. Выберите изображение размером не более 10 МБ.";
    }

    return "";
  }

  async function prepareImage(file) {
    const image = await loadLocalImage(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE / image.naturalWidth, MAX_IMAGE_SIDE / image.naturalHeight);
    const shouldResize = scale < 1 || file.size > MAX_UPLOAD_FILE_SIZE;

    if (!shouldResize) {
      return file;
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { alpha: file.type === "image/png" });

    if (!context) {
      throw new Error("Браузер не смог подготовить изображение.");
    }

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const outputType = file.type;
    const blob = await canvasToBlob(canvas, outputType, outputType === "image/png" ? undefined : 0.86);

    if (blob.size > MAX_UPLOAD_FILE_SIZE) {
      throw new Error("После уменьшения фотография всё ещё больше 5 МБ. Выберите другой файл.");
    }

    return new File([blob], `news-image.${extensionForType(outputType)}`, {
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

  function createStoragePath(type, folder) {
    const randomPart = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const folderPrefix = folder ? `${folder}/` : "";
    return `${currentUser.id}/${folderPrefix}${Date.now()}-${randomPart}.${extensionForType(type)}`;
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

  function createStateBlock(text, className) {
    const block = document.createElement("div");
    block.className = className;
    block.textContent = text;
    return block;
  }

  function resolveAdminImageUrl(value) {
    if (!value) {
      return "";
    }

    try {
      if (/^(https?:|blob:|data:)/i.test(value)) {
        return new URL(value).href;
      }

      const cleanPath = value.replace(/^\.\//, "").replace(/^\//, "");
      return new URL(`../${cleanPath}`, document.baseURI).href;
    } catch (error) {
      return "";
    }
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

  function isConfigured(config) {
    return Boolean(
      config
      && typeof config.url === "string"
      && typeof config.anonKey === "string"
      && (config.url.startsWith("https://") || (window.isSecureContext && config.url === location.origin))
      && !config.url.includes("YOUR_SUPABASE")
      && config.anonKey.length > 20
      && !config.anonKey.includes("YOUR_SUPABASE")
    );
  }

  const navStateFields={training:["admin-training-date"],calendar:["calendar-period","calendar-publication","calendar-season"],results:["results-sort","results-season"],partners:["partner-event-search"]};
  function saveNavState(section){
    if(!section)return;
    const fields=(navStateFields[section]||[]).map(id=>[id,document.getElementById(id)?.value]);
    window.SiteAdmin.writeLocal("t3-nav:"+section,{scroll:Math.max(0,window.scrollY||0),fields});
  }
  function restoreNavState(section){
    const saved=window.SiteAdmin.readLocal("t3-nav:"+section);
    if(!saved)return;
    for(const [id,value] of saved.fields||[]){
      const field=document.getElementById(id);
      if(!field||value==null||(field.tagName==="SELECT"&&![...field.options].some(x=>x.value===value)))continue;
      if(field.value!==value){field.value=value;field.dispatchEvent(new Event("change",{bubbles:true}));if(field.tagName==="INPUT")field.dispatchEvent(new Event("input",{bubbles:true}));}
    }
    requestAnimationFrame(()=>window.scrollTo({top:Number(saved.scroll)||0,behavior:"instant"}));
  }
  function updateNavDisclosure(open){
    const nav=document.getElementById("admin-sections-nav"),button=document.getElementById("admin-nav-toggle");
    nav.classList.toggle("t3-nav-open",open);
    button.setAttribute("aria-expanded",String(open));
  }
  document.getElementById("admin-nav-toggle")?.addEventListener("click",e=>updateNavDisclosure(e.currentTarget.getAttribute("aria-expanded")!=="true"));
  async function updateSectionFromHash() {
    if(!currentUser)return;
    const routes=window.FFTOAdminRoute;
    const route=routes.parse(window.location.hash);
    if(activeRoute?.hash===route.hash)return;
    if(activeSection&&!window.SiteAdmin.confirmDiscard(activeSection)){
      window.history.replaceState(null,"",activeRoute?.hash||"#"+activeSection);return;
    }
    if(activeSection){saveNavState(activeSection);window.SiteAdmin.discardSection(activeSection);}
    hideMessage();
    activeRoute=route;activeSection=route.section;
    if(window.location.hash!==route.hash)window.history.replaceState(null,"",route.hash);
    elements.adminSections.forEach(section=>section.hidden=section.dataset.adminSection!==activeSection);
    elements.sectionLinks.forEach(link=>{
      if(link.dataset.sectionLink===(activeSection==="tournament"?"calendar":activeSection))link.setAttribute("aria-current","page");
      else link.removeAttribute("aria-current");
    });
    document.getElementById("admin-current-section").textContent=routes.labels[activeSection];
    updateNavDisclosure(false);
    if(route.id!=null)routes.remember(route);
    const token=++routeGeneration;
    await window.SiteAdmin.activateSection(activeSection,route,()=>token===routeGeneration);
    if(token!==routeGeneration)return;
    if(route.id==null)restoreNavState(activeSection);
  }

  function showOnly(panel) {
    elements.configPanel.hidden = panel !== "config";
    elements.loginPanel.hidden = panel !== "login";
    elements.dashboard.hidden = panel !== "dashboard";
  }

  function showMessage(text, type) {
    elements.message.textContent = text;
    elements.message.className = `message ${type || ""}`.trim();
    elements.message.hidden = false;
    elements.message.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function hideMessage() {
    elements.message.hidden = true;
    elements.message.textContent = "";
    elements.message.className = "message";
  }

  function setBusy(value, button, busyText) {
    if (value && !button.dataset.defaultText) {
      button.dataset.defaultText = button.textContent;
    }

    busy = value;
    if (currentUser && activeSection) {
      window.SiteAdmin.setSectionBusy(activeSection, value);
    }
    button.disabled = value;
    button.textContent = value ? busyText : button.dataset.defaultText || button.textContent;
  }

  function setListButtonsDisabled(disabled) {
    elements.newsList.querySelectorAll("button").forEach((button) => {
      button.disabled = disabled;
    });
  }

  function readableError(error, fallback) {
    if (!error || typeof error.message !== "string") {
      return fallback;
    }

    const normalized = error.message.toLowerCase();
    if (normalized.includes("invalid login credentials")) {
      return "Неверный email или пароль.";
    }
    if (normalized.includes("email not confirmed")) {
      return "Email администратора ещё не подтверждён.";
    }
    if (normalized.includes("row-level security") || normalized.includes("permission denied")) {
      return "Операция запрещена политиками безопасности. Проверьте настройку администратора и RLS.";
    }
    if (normalized.includes("failed to fetch") || normalized.includes("network")) {
      return "Нет связи с Supabase. Проверьте интернет и настройки проекта.";
    }

    return error.message || fallback;
  }

  function isMissingNewsPhotosTable(error) {
    const code = error && typeof error.code === "string" ? error.code : "";
    const message = error && typeof error.message === "string" ? error.message.toLowerCase() : "";
    return code === "42P01"
      || code === "PGRST205"
      || (message.includes("news_photos")
        && (message.includes("does not exist") || message.includes("schema cache")));
  }
})();
