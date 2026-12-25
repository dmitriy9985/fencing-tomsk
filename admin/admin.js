(function () {
  "use strict";

  const MAX_SOURCE_FILE_SIZE = 10 * 1024 * 1024;
  const MAX_UPLOAD_FILE_SIZE = 5 * 1024 * 1024;
  const MAX_IMAGE_SIDE = 1920;
  const MAX_ADDITIONAL_PHOTOS = 10;
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const STORAGE_BUCKET = "news-images";
  const ADMIN_SECTIONS = new Set(["news", "calendar", "results", "gallery", "home", "training", "partners"]);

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
  let newsItems = [];
  let editingItem = null;
  let previewObjectUrl = "";
  let additionalPhotos = [];
  let additionalPhotoKey = 0;
  let additionalLoadToken = 0;
  let busy = false;
  let activeSection = "";

  let newsBlockSchema = false;
  let newsCoverFitSchema = false;
  let newsPhotosReady = false;
  let retiredPhotoIds = [];
  let recoveredLocalPhotos = [];
  const blockRoot = document.getElementById("news-block-editor");
  const blockEditor = blockRoot && window.FFTONewsBlockEditor?.mount({
    root: blockRoot,
    onChange() {
      if (!elements.editorPanel.hidden) window.SiteAdmin.setDirty("news", true);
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

  window.SiteAdmin.registerSection("news", { discardChanges: () => closeEditor(true) });
  bindEvents();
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
    elements.image.addEventListener("change", handlePreviewImage);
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
    updateSectionFromHash();
    await loadNews();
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
      currentUser = null;
      newsItems = [];
      closeEditor(true);
      window.SiteAdmin.clearSession();
      activeSection = "";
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
    elements.refreshButton.disabled = true;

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

      newsItems = Array.isArray(data) ? data : [];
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

  function openCreateForm() {
    if (!elements.editorPanel.hidden && !window.SiteAdmin.confirmDiscard("news")) {
      return;
    }
    window.SiteAdmin.stopDraft("news");
    editingItem = null;
    resetAdditionalPhotos();
    elements.newsForm.reset();
    newsPhotosReady = true;
    setCoverFit(null);
    blockEditor?.set(null, "", newsBlockSchema);
    elements.date.value = todayAsInputValue();
    elements.editorTitle.textContent = "Новая новость";
    elements.imageHelp.textContent = "JPG, JPEG, PNG или WEBP. Для новой новости фотография обязательна. До 10 МБ.";
    clearPreviewObjectUrl();
    setPreviewImage("");
    elements.editorPanel.hidden = false;
    window.SiteAdmin.setDirty("news", false);
    bindNewsDraft();
    updatePreview();
    elements.title.focus({ preventScroll: true });
    elements.editorPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function openEditForm(id) {
    if (!elements.editorPanel.hidden && !window.SiteAdmin.confirmDiscard("news")) {
      return;
    }
    const item = newsItems.find((candidate) => String(candidate.id) === String(id));
    if (!item) {
      showMessage("Новость не найдена. Обновите список.", "error");
      return;
    }

    window.SiteAdmin.stopDraft("news");
    editingItem = item;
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
    if(editingItem?.id===item.id)bindNewsDraft();
    elements.editorPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function bindNewsDraft() {
    window.SiteAdmin.bindDraft("news",editingItem?.id??"new",elements.newsForm,{
      version:editingItem?.updated_at??null,operationScope:"news:"+(editingItem?.id??"new"),
      capture:()=>({blocks:blockEditor?.snapshot(),crop:newsCrop.changed()?newsCrop.value():undefined,removed:[...retiredPhotoIds],photos:additionalPhotos.map(p=>({
        kind:p.kind,id:p.id,imagePath:p.imagePath,caption:p.caption,altText:p.altText,fileName:p.file?.name
      }))}),
      restore:d=>{
        if(!d)return;
        blockEditor?.restore(d.blocks);
        if("crop" in d)newsCrop.restore(d.crop);
        const byId=new Map(additionalPhotos.map(p=>[String(p.id),p]));
        if(d.photos){
          const restored=d.photos.filter(p=>p.kind==="existing").map(p=>{
            const existing=byId.get(String(p.id));return existing&&{...existing,caption:p.caption,altText:p.altText};
          }).filter(Boolean);
          const used=new Set(restored.map(p=>String(p.id)));
          additionalPhotos=[...restored,...additionalPhotos.filter(p=>p.kind==="existing"&&!used.has(String(p.id))&&!d.removed?.some(id=>String(id)===String(p.id)))];
          retiredPhotoIds=d.removed||[];
          const lost=d.photos.filter(p=>p.kind==="new");
          recoveredLocalPhotos=lost;
          if(lost.length)showMessage("Снова выберите файлы: "+lost.map(p=>p.fileName).join(", ")+". Подписи и ссылки блоков восстановлены.","error");
        }
        renderAdditionalPhotos();updatePreview();
      }
    });
  }

  function closeEditor(skipConfirmation) {
    if (!skipConfirmation && !window.SiteAdmin.confirmDiscard("news")) {
      return;
    }
    window.SiteAdmin.stopDraft("news");
    editingItem = null;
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
    elements.previewStatus.textContent = elements.published.checked ? "Опубликовано" : "Черновик";
    elements.previewStatus.className = elements.published.checked
      ? "status status-published"
      : "status status-draft";
  }

  function handlePreviewImage() {
    clearPreviewObjectUrl();
    const file = elements.image.files && elements.image.files[0];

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
      window.SiteAdmin.setDirty("news", true);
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
    recoveredLocalPhotos = [];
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

    files.forEach((file) => {
      const old=recoveredLocalPhotos.find(p=>p.fileName===file.name);
      if(old)recoveredLocalPhotos=recoveredLocalPhotos.filter(p=>p!==old);
      additionalPhotos.push({
        kind: "new",
        key: `new-${++additionalPhotoKey}`,
        file,
        previewUrl: URL.createObjectURL(file),
        imagePath: old?.imagePath || createStoragePath(file.type, "additional"),
        caption: old?.caption || "",
        altText: old?.altText || ""
      });
    });
    window.SiteAdmin.setDirty("news", true);
    renderAdditionalPhotos();
  }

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
    window.SiteAdmin.setDirty("news", true);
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
    window.SiteAdmin.setDirty("news",true);
    renderAdditionalPhotos();
  }

  async function saveNews(event) {
    event.preventDefault();
    if (!client || !currentUser || busy || !elements.newsForm.reportValidity()) {
      return;
    }

    const selectedFile = elements.image.files && elements.image.files[0];
    if (!editingItem && !selectedFile) {
      showMessage("Для новой новости выберите фотографию.", "error");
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
    elements.newsForm.inert = true;
    setBusy(true, elements.saveButton, "Сохраняем…");
    hideMessage();
    try {
      if (selectedFile) {
        const cover=await window.SiteAdmin.uploadAsset(STORAGE_BUCKET,"",selectedFile,"news-cover");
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
        p_cover_fit:newsCoverFitSchema?elements.coverFit.value||null:null
      });
      // Returned retired paths are deliberately retained. No irreversible Storage
      // delete during a content write; a separate verified orphan cleanup is required.
      if(!keepDraft)window.SiteAdmin.clearDraft("news");
      window.SiteAdmin.setDirty("news", false);
      closeEditor(true);
      await loadNews();
      showMessage(response.retired_paths?.length?"Новость сохранена. Прежние файлы оставлены до проверки ссылок.":"Новость сохранена.","success");
    } catch(error){
      if(!(await window.SiteAdmin.showConflict(error,"news",editingItem?.id,{...payload,blocks:doc,photos:requestedPhotos.map(p=>({id:p.id,imagePath:p.imagePath,caption:p.caption,altText:p.altText}))},elements.newsForm)))
        showMessage(readableError(error,"Не удалось сохранить новость. Правки и выбранные материалы остались в форме; повтор не создаст дубль."),"error");
    } finally {
      elements.newsForm.inert = false;
      setBusy(false, elements.saveButton, "Сохранить");
    }
  }

  async function deleteNews(id) {
    if(!client||!currentUser||busy)return;
    const item=newsItems.find(x=>String(x.id)===String(id));
    if(!item)return;
    if(!elements.editorPanel.hidden&&!window.SiteAdmin.confirmDiscard("news"))return;
    busy=true;window.SiteAdmin.setSectionBusy("news",true);setListButtonsDisabled(true);
    try {
      const [refs,images]=await Promise.all([
        client.from("competition_results").select("id,title").eq("news_id",item.id),
        client.from("news_photos").select("id,image_path").eq("news_id",item.id)
      ]);
      if(refs.error||images.error)throw refs.error||images.error;
      if(refs.data?.length){
        if(item.published&&window.confirm("Новость связана с результатами: "+refs.data.map(r=>r.title).join("; ")+". Скрыть вместо удаления?")){
          await window.SiteAdmin.saveRevision("news","news",item,{published:false});
          await loadNews();showMessage("Новость скрыта; связи сохранены.","success");
        }else showMessage("Удаление недоступно: есть связанные результаты.","error");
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

  function updateSectionFromHash() {
    const requestedSection = window.location.hash.slice(1).toLowerCase();
    const nextSection = ADMIN_SECTIONS.has(requestedSection) ? requestedSection : "news";
    const expectedHash = `#${nextSection}`;

    if (window.location.hash !== expectedHash) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${expectedHash}`
      );
    }

    if (activeSection && activeSection !== nextSection && !window.SiteAdmin.confirmDiscard(activeSection)) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#${activeSection}`
      );
      return;
    }

    if (activeSection && activeSection !== nextSection) {
      window.SiteAdmin.discardSection(activeSection);
    }

    activeSection = nextSection;

    elements.adminSections.forEach((section) => {
      section.hidden = section.dataset.adminSection !== activeSection;
    });

    elements.sectionLinks.forEach((link) => {
      if (link.dataset.sectionLink === activeSection) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });

    window.SiteAdmin.activateSection(activeSection);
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
