(function () {
  "use strict";

  const sectionName = "results";
  const api = window.SiteAdmin;
  const elements = {
    add: document.getElementById("results-add-button"), editor: document.getElementById("results-editor"),
    editorTitle: document.getElementById("results-editor-title"), close: document.getElementById("results-close-button"),
    form: document.getElementById("results-form"), date: document.getElementById("results-date"),
    dateLabel: document.getElementById("results-date-label"), title: document.getElementById("results-title"),
    city: document.getElementById("results-city"), category: document.getElementById("results-category"),
    event: document.getElementById("results-event"), news: document.getElementById("results-news"),
    protocol: document.getElementById("results-protocol"), entries: document.getElementById("results-entries"),
    addEntry: document.getElementById("results-add-entry"), text: document.getElementById("results-text"),
    otherParticipants: document.getElementById("results-other-participants"),
    published: document.getElementById("results-published"), save: document.getElementById("results-save-button"),
    cancel: document.getElementById("results-cancel-button"), refresh: document.getElementById("results-refresh-button"),
    sort: document.getElementById("results-sort"), list: document.getElementById("results-list"),
    previewDate: document.getElementById("results-preview-date"), previewTitle: document.getElementById("results-preview-title"),
    previewText: document.getElementById("results-preview-text"), previewCategory: document.getElementById("results-preview-category"),
    previewStatus: document.getElementById("results-preview-status")
  };

  let items = [];
  let calendarEvents = [];
  let eventById = new Map();
  let newsItems = [];
  let formEntries = [];
  let removedEntryIds = new Set();
  let nextEntryKey = 1;
  let editingItem = null;
  let loaded = false;
  let working = false, tournamentContext=null, tournamentOrigin=null;
  let scopePreview = null, previewGeneration = 0, previewTimer = null, previewKey = null, selectedEvent = "";
  const scopeSource = document.getElementById("results-scope-source");
  const scopeCount = document.getElementById("results-scope-count");
  const scopeReasons = document.getElementById("results-scope-reasons");
  const scopeRows = document.getElementById("results-scope-row-list");
  const scopeArchive = document.getElementById("results-scope-archive");
  const scopeArchiveRows = document.getElementById("results-scope-archive-list");
  const scopeConfirm = document.getElementById("results-scope-confirm");
  const reasonLabels = {draft:"Черновик",scope_unconfirmed:"Тип не подтверждён",all_participants:"ФФТО — все участники",confirmed_tomsk:"Томск / Томская область",mixed_origin:"Смешанное происхождение",unknown_origin:"Происхождение не указано",other_region:"Другой регион",archive_preserved:"Историческая видимость сохранена"};

  const sports = window.FFTOSportsSeason;
  const season = document.getElementById("results-season");
  const seasonPreview = document.getElementById("results-preview-season");
  const scope = document.getElementById("results-scope");
  const entryNav = document.getElementById("results-entry-nav");
  const entrySearch = document.getElementById("results-entry-search");
  const pageSize = 10;
  let entryPage = 0;
  const batch = window.FFTOResultEditor.setup({
    entries: () => formEntries, scope: () => scope.value,
    onChange:()=>{if(!elements.editor.hidden){api.setDirty(sectionName,true);updatePreview();}},
    append: rows => {
      const first = formEntries.length;
      formEntries.push(...rows.map(createFormEntry));
      entrySearch.value = "";
      entryPage = Math.floor(first / pageSize);
      renderEntryEditor(); updatePreview(); api.setDirty(sectionName, true);
    }
  });
  const correction=window.FFTOProtocolEditor?.setup({
    item:()=>editingItem,entries:()=>formEntries,
    isClean:()=>Boolean(editingItem)&&!removedEntryIds.size&&JSON.stringify(formEntries.map(window.FFTOProtocolRevision.row))===JSON.stringify(editingItem.entries.map(window.FFTOProtocolRevision.row)),
    apply:rows=>{formEntries=rows.map(createFormEntry);entrySearch.value="";entryPage=0;renderEntryEditor();updatePreview();api.setDirty(sectionName,true);},
    onChange:()=>{if(!elements.editor.hidden){api.setDirty(sectionName,true);updatePreview();}}
  })||{reset(){},load(){},restore(){},snapshot(){return null;},metadata(){return null;},hasPending(){return false;},valid(){return true;}};
  entrySearch.addEventListener("input", () => { entryPage = 0; renderEntryEditor(); });
  scope.addEventListener("change", () => batch.render());
  scopeConfirm.addEventListener("change", updateSaveAvailability);
  bindEvents();
  api.registerSection(sectionName, { activate, openRoute, reset, discardChanges });

  function bindEvents() {
    elements.add.addEventListener("click", openCreateForm);
    elements.close.addEventListener("click", () => closeEditor(true));
    elements.cancel.addEventListener("click", () => closeEditor(true));
    elements.addEntry.addEventListener("click", () => addEntry());
    elements.form.addEventListener("submit", saveItem);
    elements.refresh.addEventListener("click", loadAll);
    elements.sort.addEventListener("change", renderList);
    season.addEventListener("change", renderList);
    elements.form.addEventListener("input", handleFormInput);
    elements.form.addEventListener("change", handleFormInput);
  }

  async function activate(){await loadAll();}
  function openRoute(route,stillActive){
    if(!loaded||!stillActive())return;
    const event=route.event&&route.event!=="none"?eventById.get(String(route.event)):null;
    if(route.event&&route.event!=="none"&&!event){api.showMessage("Турнир не найден. Запись не привязана.","error");return;}
    if(route.id==="new"){openCreateForm(null,event);return;}
    if(route.id!=null){
      const item=items.find(x=>Number(x.id)===Number(route.id));if(!item){api.showMessage("Протокол не найден.","error");return;}
      openEditForm(item);
      if(route.event==="none"||event){
        if(editingItem!==item)return;
        if(event&&item.event_id&&Number(item.event_id)!==Number(event.id)){api.showMessage("Протокол уже относится к другому турниру. Сначала проверьте прежнюю связь в редакторе.","error");return;}
        tournamentOrigin=event?.id||item.event_id;elements.event.value=event?String(event.id):"";
        syncOrganizer(true);renderResultContext(event,route.event==="none");
        api.setDirty(sectionName,true);updatePreview();
      }
    }
  }
  function renderResultContext(event,detaching=false){
    elements.form.querySelector(".t3-context")?.remove();
    if(!event&&!detaching)return;
    const panel=api.createElement("div",{className:"t3-context"});
    panel.append(api.createElement("strong",{text:detaching?"Снятие связи с турниром: проверьте тип и видимость.":"Турнир: "+event.title}));
    if(event)panel.append(api.createElement("p",{text:"Место по карточке: "+(event.location||"не указано")+". Проверьте город и категорию. "+(!window.FFTOAdminRoute?.exactDay(event)?"Укажите день зачёта вручную.":"Проверьте предложенную дату зачёта.")}));
    if(tournamentOrigin){const a=api.createElement("a",{text:"Материалы турнира"});a.href="#tournament/"+tournamentOrigin;panel.append(a);}
    elements.form.prepend(panel);
  }

  async function loadAll() {
    const client = api.getClient();
    if (!client) return;
    loaded=false;elements.add.disabled=true;
    elements.list.replaceChildren(api.createStateBlock("Загружаем результаты…", "loading-state"));
    elements.refresh.disabled = true;
    try {
      const [resultsResponse, eventsResponse, newsResponse] = await Promise.all([
        client.from("competition_results").select(`
          id,competition_date,date_label,title,result_scope,result_text,other_participants,category,city,event_id,news_id,protocol_url,
          published,created_at,updated_at,
          history:competition_result_text_history(result_text,other_participants,saved_at),
          entries:competition_result_entries(
            id,place,participant_name,participant_city,weapon,age_category,competition_format,team_members,sort_order,created_at,updated_at
          )
        `).order("competition_date", { ascending: false }).order("created_at", { ascending: false }),
        client.from("competition_events")
          .select("id,title,start_date,end_date,date_precision,date_month,date_year,sort_date,location,category_label,weapon_label,published,result_scope")
          .order("sort_date", { ascending: false }),
        client.from("news").select("id,title,date,published").order("date", { ascending: false }).order("created_at", { ascending: false })
      ]);
      if (resultsResponse.error) throw resultsResponse.error;
      if (eventsResponse.error) throw eventsResponse.error;
      if (newsResponse.error) throw newsResponse.error;
      items = (Array.isArray(resultsResponse.data) ? resultsResponse.data : []).map(normalizeItem);
      calendarEvents = Array.isArray(eventsResponse.data) ? eventsResponse.data : [];
      eventById = new Map(calendarEvents.map(item => [String(item.id), item]));
      sports.options(season, items.map(item => sports.forResult(withEvent(item))), season.value || sports.current());
      newsItems = Array.isArray(newsResponse.data) ? newsResponse.data : [];
      populateReferenceOptions();
      loaded = true;elements.add.disabled=false;
      renderList();
    } catch (error) {
      elements.list.replaceChildren(api.createStateBlock("Не удалось загрузить результаты."));
      api.showMessage(api.readableError(error, "Не удалось загрузить результаты."), "error");
    } finally {
      elements.refresh.disabled = false;
    }
  }

  function normalizeItem(item) {
    const entries = Array.isArray(item.entries) ? [...item.entries] : [];
    entries.sort((left, right) => numberValue(left.sort_order) - numberValue(right.sort_order) || numberValue(left.place) - numberValue(right.place));
    return { ...item, entries };
  }

  function populateReferenceOptions() {
    replaceSelectOptions(elements.event, "Не связано с календарём", calendarEvents.map((item) => ({
      value: String(item.id),
      label: `${formatEventDate(item)} — ${item.title}${item.location ? `, ${item.location}` : ""}${item.result_scope ? ` · ${item.result_scope === "away" ? "Выездное" : "ФФТО"}` : " · Тип не подтверждён"}`
    })));
    replaceSelectOptions(elements.news, "Без связанной новости", newsItems.map((item) => ({
      value: String(item.id),
      label: `${api.formatDate(item.date)} — ${item.title}${item.published ? "" : " (черновик)"}`
    })));
  }

  function replaceSelectOptions(select, firstLabel, options) {
    const currentValue = select.value;
    const fragment = document.createDocumentFragment();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = firstLabel;
    fragment.append(empty);
    options.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      fragment.append(option);
    });
    select.replaceChildren(fragment);
    select.value = options.some((item) => item.value === currentValue) ? currentValue : "";
  }

  function renderList() {
    if (items.length === 0) {
      elements.list.replaceChildren(api.createStateBlock("Результатов пока нет. Нажмите «Добавить результат»."));
      return;
    }
    const direction = elements.sort.value === "asc" ? 1 : -1;
    const sorted = items.filter(item => {
      const joined = withEvent(item);
      return sports.matches(season.value, sports.forResult(joined), sports.boundsForResult(joined), item.competition_date);
    }).sort((left, right) => String(left.competition_date || "").localeCompare(String(right.competition_date || "")) * direction);
    if (!sorted.length) {
      elements.list.replaceChildren(api.createStateBlock("За выбранный сезон результатов нет."));
      return;
    }
    const fragment = document.createDocumentFragment();
    sorted.forEach((item) => fragment.append(createRow(item)));
    elements.list.replaceChildren(fragment);
  }

  function createRow(item) {
    const row = api.createElement("article", { className: "record-row" });
    const content = api.createElement("div", { className: "record-row-content" });
    const date = api.createElement("p", { className: "record-meta", text: [item.date_label || api.formatDate(item.competition_date), item.city].filter(Boolean).join(" · ") });
    const title = api.createElement("h3", { text: item.title });
    const entryCount = item.entries.length;
    const summary = api.createElement("p", {
      className: "record-summary preserve-lines",
      text: entryCount > 0 ? `${entryCount} ${entryWord(entryCount)}` : (item.result_text || "Призовые места не указаны")
    });
    const meta = api.createElement("div", { className: "record-status-line" });
    meta.append(api.createElement("span", { className: "tag", text:
      item.result_scope === "away" ? "Выездное · Томск и Томская область" : item.result_scope === "ffto" ? "ФФТО · все участники" : "Архив" }));
    meta.append(api.createElement("span", { className: "tag", text: seasonText(sports.forResult(withEvent(item))) }));
    if (item.category) meta.append(api.createElement("span", { className: "tag", text: item.category }));
    if (item.protocol_url) meta.append(api.createElement("span", { className: "tag", text: "Есть протокол" }));
    meta.append(createStatus(item.published));
    content.append(date, title, summary, meta);
    const actions = api.createElement("div", { className: "record-actions" });
    actions.append(
      createButton(item.published ? "В черновик" : "Опубликовать", "button button-secondary button-small", () => togglePublished(item)),
      createButton("Изменить", "button button-secondary button-small", () => openEditForm(item)),
      createButton("Удалить", "button button-danger button-small", () => deleteItem(item))
    );
    row.append(content, actions);
    return row;
  }

  function openCreateForm(_click,event=null) {
    if (!prepareForAnotherForm()) return;
    editingItem = null;
    resetFormState();
    tournamentContext=event;tournamentOrigin=event?.id??null;
    elements.date.value=event?(window.FFTOAdminRoute?.exactDay(event)||""):api.todayAsInputValue();
    if(event){elements.event.value=String(event.id);elements.title.value=event.title;elements.category.value=event.category_label||"";const location=String(event.location||"").trim();if(/^[\p{L}.-]+(?: [\p{L}.-]+){0,2}$/u.test(location)&&!/(?:улица|ул\.|зал|дом|дворец|центр)/iu.test(location))elements.city.value=location;renderResultContext(event);}
    syncOrganizer(false);
    elements.editorTitle.textContent = "Новый результат";
    elements.editor.hidden = false;
    api.setDirty(sectionName, false);
    updatePreview();
    bindResultDraft();
    window.FFTOAdminRoute?.remember({section:"results",id:"new",event:event?.id});
    focusEditor();
  }

  function openEditForm(item) {
    if (!prepareForAnotherForm()) return;
    editingItem = item;
    resetFormState();
    scope.value = item.result_scope || "";
    elements.date.value = item.competition_date || "";
    elements.dateLabel.value = item.date_label || "";
    elements.title.value = item.title || "";
    elements.city.value = item.city || "";
    elements.category.value = item.category || "";
    elements.event.value = item.event_id == null ? "" : String(item.event_id);
    elements.news.value = item.news_id == null ? "" : String(item.news_id);
    elements.protocol.value = item.protocol_url || "";
    elements.text.value = item.result_text || "";
    elements.otherParticipants.value = item.other_participants || "";
    elements.published.checked = Boolean(item.published);
    const history = document.getElementById("results-legacy-history");
    const notes = [...(item.history || [])].sort((a,b)=>String(b.saved_at).localeCompare(String(a.saved_at)));
    history.hidden = notes.length === 0;
    history.querySelector("div").replaceChildren(...notes.map(note=>api.createElement("p", {
      className:"preserve-lines", text:[api.formatDate(note.saved_at.slice(0,10)), note.result_text, note.other_participants].filter(Boolean).join("\n")
    })));
    syncOrganizer(false);
    formEntries = item.entries.map((entry) => createFormEntry(entry));
    renderEntryEditor();
    correction.load();
    elements.editorTitle.textContent = "Изменение результата";
    elements.editor.hidden = false;
    api.setDirty(sectionName, false);
    updatePreview();
    bindResultDraft();
    window.FFTOAdminRoute?.remember({section:"results",id:item.id});
    const backup=api.readLocal?.("result-format-backup:"+item.id);
    if(backup?.entries?.length){
      const panel=api.createElement("details",{className:"t2-format-backup"});
      panel.append(api.createElement("summary",{text:"Локальная копия составов из ранее сменённого формата"}));
      const pre=api.createElement("pre",{text:backup.entries.map(e=>e.participant_name+"\n"+e.team_members).join("\n\n")});
      pre.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere";panel.append(pre);
      elements.form.prepend(panel);
    }
    focusEditor();
  }

  function bindResultDraft(){
    api.bindDraft?.(sectionName,editingItem?.id??("new"+(tournamentContext?"@"+tournamentContext.id:"")),elements.form,{
      version:editingItem?.updated_at??null,
      operationScope:"result:"+(editingItem?.id??"new"),
      // Never restore a checked archive confirmation or a cached token: re-review T1.
      exclude:["results-scope-confirm","protocol-revision-approval","protocol-pdf-text","results-import-pdf-approval","results-import-pdf-text"],
      capture:()=>({entries:structuredClone(formEntries),removed:[...removedEntryIds],page:entryPage,
        search:entrySearch.value,batch:batch.snapshot(),correction:correction.snapshot()}),
      restore:d=>{
        if(!d)return;
        if(Array.isArray(d.entries)){
          formEntries=d.entries.map(e=>({...e,key:nextEntryKey++}));
          removedEntryIds=new Set(d.removed||[]);
        }
        entrySearch.value=d.search||"";entryPage=Number(d.page)||0;
        syncOrganizer(false);clearScopePreview();renderEntryEditor();
        batch.restore(d.batch);correction.restore(d.correction);updatePreview();
      }
    });
  }

  function resetFormState() {
    api.stopDraft?.(sectionName);
    elements.form.querySelector(".t2-format-backup")?.remove();
    elements.form.querySelector(".t3-context")?.remove();tournamentContext=null;tournamentOrigin=null;
    elements.form.reset();
    selectedEvent = "";
    scope.disabled = false;
    scope.value = "";
    clearScopePreview();
    const history = document.getElementById("results-legacy-history");
    history.hidden=true; history.open=false; history.querySelector("div").replaceChildren();
    entryPage = 0; entrySearch.value = ""; batch.clear();correction.reset();
    const archived = Boolean(editingItem && !editingItem.result_scope);
    scope.required = !archived;
    scope.options[0].disabled = !archived;
    scope.options[0].textContent = archived ? "Архив · организатор не указан" : "Выберите тип соревнования";
    formEntries = [];
    removedEntryIds = new Set();
    renderEntryEditor();
  }

  function prepareForAnotherForm() { return elements.editor.hidden || api.confirmDiscard(sectionName); }
  function focusEditor() {
    elements.title.focus({ preventScroll: true });
    elements.editor.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function closeEditor(ask) {
    if (ask && !api.confirmDiscard(sectionName)) return;
    discardChanges();
  }
  function discardChanges() {
    editingItem = null;
    elements.editor.hidden = true;
    resetFormState();
    api.setDirty(sectionName, false);
  }

  function addEntry(source) {
    if (formEntries.length >= 1000) { api.showMessage("В одном протоколе допускается до 1000 строк.", "error"); return; }
    entrySearch.value = "";
    entryPage = Math.floor(formEntries.length / pageSize);
    formEntries.push(createFormEntry(source));
    renderEntryEditor();
    api.setDirty(sectionName, true);
    updatePreview();
  }

  function createFormEntry(source) {
    const entry = source || {};
    return {
      key: nextEntryKey++, id: entry.id == null ? null : entry.id,
      place: entry.place == null ? 1 : numberValue(entry.place), participant_name: entry.participant_name || "",
      participant_city: entry.participant_city || "", weapon: entry.weapon ?? "Шпага", age_category: entry.age_category || "",
      competition_format: entry.competition_format === "team" ? "team" : "individual",
      team_members: Array.isArray(entry.team_members) ? entry.team_members.join("\n") : ""
    };
  }

  function renderEntryEditor() {
    const key = text => String(text || "").toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
    const q = key(entrySearch.value);
    const matches = formEntries.map((entry, index) => ({entry, index}))
      .filter(({entry}) => !q || key([entry.participant_name, entry.participant_city, entry.team_members].join(" ")).includes(q));
    entryPage = Math.max(0, Math.min(entryPage, Math.ceil(matches.length / pageSize) - 1));
    window.FFTOResultEditor.pager(entryNav, entryPage, matches.length, pageSize, next => {
      entryPage = next; renderEntryEditor();
    });
    if (!matches.length) {
      elements.entries.replaceChildren(api.createStateBlock(q ? "Совпадений нет." : "Строки протокола пока не добавлены."));
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const {entry, index} of matches.slice(entryPage * pageSize, (entryPage + 1) * pageSize)) {
      fragment.append(createEntryCard(entry, index));
    }
    elements.entries.replaceChildren(fragment);
  }

  function createEntryCard(entry, index) {
    const card = api.createElement("article", { className: "result-entry-editor" });
    card.dataset.entryKey = String(entry.key);
    const heading = api.createElement("div", { className: "result-entry-editor-heading" });
    heading.append(api.createElement("h4", { text: `Результат ${index + 1}` }));
    const controls = api.createElement("div", { className: "result-entry-controls" });
    controls.append(
      createButton("↑", "icon-button icon-button-small", () => moveEntry(index, -1), "Поднять результат"),
      createButton("↓", "icon-button icon-button-small", () => moveEntry(index, 1), "Опустить результат"),
      createButton("Удалить", "button button-danger button-small", () => removeEntry(index))
    );
    heading.append(controls);
    const firstGrid = api.createElement("div", { className: "form-grid result-entry-grid" });
    firstGrid.append(
      createLabeledInput("Место", "number", "place", entry.place, { min: "1", max: "999", required: true }),
      createLabeledInput("Спортсмен или команда", "text", "participant_name", entry.participant_name, { maxlength: "300", required: true }),
      createLabeledInput("Оружие", "text", "weapon", entry.weapon, { maxlength: "100" })
    );
    const secondGrid = api.createElement("div", { className: "form-grid result-entry-grid result-entry-grid-secondary" });
    secondGrid.append(
      createLabeledInput("Город / регион участника или команды", "text", "participant_city", entry.participant_city, { maxlength: "150", required: entry.id == null }),
      createLabeledInput("Возрастная категория", "text", "age_category", entry.age_category, { maxlength: "150" }),
      createFormatSelect(entry.competition_format)
    );
    const membersLabel = api.createElement("label", { className: "result-team-members-field" });
    membersLabel.append(document.createTextNode("Состав команды — по одному человеку в строке"));
    const members = document.createElement("textarea");
    members.dataset.entryField = "team_members";
    members.rows = 3;
    members.maxLength = 2000;
    members.value = entry.team_members;
    members.disabled = entry.competition_format !== "team";
    membersLabel.hidden = entry.competition_format !== "team";
    membersLabel.append(members);
    card.append(heading, firstGrid, secondGrid, membersLabel);
    if(entry.competition_format!=="team"&&entry.team_members.trim())card.append(api.createElement("p",{className:"muted",text:"Состав сохранён в черновике. Верните командный формат, чтобы использовать его."}));
    return card;
  }

  function createLabeledInput(labelText, type, field, value, attributes) {
    const label = api.createElement("label", { text: labelText });
    const input = document.createElement("input");
    input.type = type;
    input.dataset.entryField = field;
    input.value = value == null ? "" : String(value);
    Object.entries(attributes || {}).forEach(([name, attributeValue]) => {
      if (name === "required") input.required = Boolean(attributeValue);
      else input.setAttribute(name, attributeValue);
    });
    label.append(input);
    return label;
  }

  function createFormatSelect(value) {
    const label = api.createElement("label", { text: "Формат" });
    const select = document.createElement("select");
    select.dataset.entryField = "competition_format";
    [{ value: "individual", label: "Личный" }, { value: "team", label: "Командный" }].forEach((item) => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      select.append(option);
    });
    select.value = value;
    label.append(select);
    return label;
  }

  function moveEntry(index, offset) {
    const target = index + offset;
    if (target < 0 || target >= formEntries.length) return;
    [formEntries[index], formEntries[target]] = [formEntries[target], formEntries[index]];
    renderEntryEditor();
    api.setDirty(sectionName, true);
    updatePreview();
  }

  function removeEntry(index) {
    const [removed] = formEntries.splice(index, 1);
    if (removed && removed.id != null) removedEntryIds.add(removed.id);
    renderEntryEditor();
    api.setDirty(sectionName, true);
    updatePreview();
  }

  function handleFormInput(event) {
    const field = event.target.dataset.entryField;
    if (field) {
      const card = event.target.closest("[data-entry-key]");
      const entry = card && formEntries.find((item) => String(item.key) === card.dataset.entryKey);
      if (entry) {
        entry[field] = field === "place" ? numberValue(event.target.value) : event.target.value;
        if (field === "competition_format") {
          // Keep team composition during reversible format switches; only the selected
          // server format determines the persisted team_members on deliberate save.
          renderEntryEditor();
        }
      }
    }
    if (event.target === entrySearch || event.target.id === "results-import-file" || event.target === scopeConfirm) return;
    if (event.target === elements.event) {syncOrganizer(true);if(tournamentContext||tournamentOrigin)renderResultContext(eventById.get(elements.event.value),!elements.event.value);}
    if (field && batch.hasPending()) batch.render();
    if (!elements.editor.hidden) {
      api.setDirty(sectionName, true);
      updatePreview();
    }
  }

  function withEvent(item) { return { ...item, event: eventById.get(String(item.event_id)) }; }
  function seasonText(value) { return value ? "Сезон " + value : "Сезон уточняется"; }

  function updatePreview() {
    seasonPreview.textContent = seasonText(sports.forResult(withEvent({
      event_id: elements.event.value, competition_date: elements.date.value
    })));
    elements.previewDate.textContent = elements.dateLabel.value.trim() || (elements.date.value ? api.formatDate(elements.date.value) : "Дата соревнования");
    elements.previewTitle.textContent = elements.title.value.trim() || "Название соревнования";
    elements.previewText.textContent = formEntries.length > 0
      ? `${formEntries.length} ${entryWord(formEntries.length)}`
      : (elements.text.value.trim() || "Призовые места пока не добавлены.");
    elements.previewCategory.textContent = [elements.city.value.trim(), elements.category.value.trim()].filter(Boolean).join(" · ");
    elements.previewCategory.hidden = !elements.previewCategory.textContent;
    setStatus(elements.previewStatus, elements.published.checked);
    scheduleScopePreview();
  }

  function syncOrganizer(changed) {
    const eventId = elements.event.value;
    const inherited = eventById.get(eventId)?.result_scope;
    const previous = scope.value;
    const switched = changed && selectedEvent !== eventId;
    selectedEvent = eventId;
    if (inherited === "away" || inherited === "ffto") {
      // Moving an existing, already classified protocol to a conflicting event must not silently rewrite its type.
      if (editingItem?.result_scope && editingItem.result_scope !== inherited) {
        scope.value = editingItem.result_scope;
        scope.disabled = false;
        scopeSource.textContent = "Конфликт: у турнира подтверждён другой тип. Сохранение возможно только после устранения конфликта.";
      } else {
        scope.value = inherited;
        scope.disabled = true;
        scopeSource.textContent = "Тип подтверждён в карточке турнира: " + (inherited === "away" ? "выездное" : "ФФТО") + ".";
      }
    } else {
      scope.disabled = false;
      if (switched) scope.value = "";
      scopeSource.textContent = editingItem && !scope.value ? "Архив: тип пока не подтверждён." : "Тип турнира не подтверждён. Выберите явно.";
    }
    if (previous !== scope.value) batch.render();
  }
  function buildScopeArgs() {
    return {p_id:editingItem?.id ?? null,p_result:{
      result_scope: scope.value || null, competition_date: elements.date.value, date_label: elements.dateLabel.value.trim() || null,
      title: elements.title.value.trim(), city: elements.city.value.trim(), category: elements.category.value.trim(),
      event_id: optionalNumber(elements.event.value), news_id: optionalNumber(elements.news.value),
      protocol_url: elements.protocol.value.trim() || null, result_text: elements.text.value.trim(),
      other_participants: elements.otherParticipants.value.trim() || null, published: elements.published.checked
    },p_entries:formEntries.map((entry,index)=>({...entryPayload(entry,index),id:entry.id})),p_removed_ids:[...removedEntryIds]};
  }
  function updateSaveAvailability() {
    elements.save.disabled = working || Boolean(elements.save.dataset.t2Resolved) || !scopePreview || Boolean(scopePreview.conflict) ||
      (!scope.value && !editingItem) || (scopePreview.requires_confirmation && !scopeConfirm.checked);
  }
  function clearScopePreview() {
    previewGeneration++; clearTimeout(previewTimer); previewKey=null; scopePreview=null; scopeConfirm.checked=false;
    scopeArchive.hidden=true; scopeReasons.hidden=true; scopeRows.replaceChildren(); scopeArchiveRows.replaceChildren();
    scopeCount.textContent="Ожидается проверка сервера."; updateSaveAvailability();
  }
  function scheduleScopePreview() {
    if (elements.editor.hidden) return;
    const key=JSON.stringify(buildScopeArgs());
    if(key===previewKey) return;
    clearScopePreview();
    previewKey=key;
    if (!scope.value && !editingItem) {scopeCount.textContent="Укажите организатора. Сохранение недоступно."; return;}
    const version=previewGeneration;
    previewTimer=setTimeout(()=>refreshScopePreview(version),250);
  }
  async function refreshScopePreview(version) {
    try {
      const {data,error}=await api.getClient().rpc("preview_competition_result_scope",buildScopeArgs());
      if (version!==previewGeneration || elements.editor.hidden) return;
      if(error) throw error;
      if(!data || typeof data.public_count!=="number" || typeof data.hidden_count!=="number") throw Error("Некорректный ответ проверки.");
      renderScopePreview(data);
    } catch(error) {
      if(version!==previewGeneration) return;
      previewKey=null;
      scopeCount.textContent="Проверка видимости недоступна: "+api.readableError(error,"повторите после изменения формы");
      updateSaveAvailability();
    }
  }
  function renderScopePreview(data) {
    scopePreview=data;
    scopeCount.textContent=(data.conflict ? `Сохранение заблокировано: ${data.conflict}. ` : "")+
      `Всего: ${data.total}. Публичных: ${data.public_count}. Скрытых: ${data.hidden_count}.`+
      (elements.published.checked ? "" : " Черновик не виден посетителям.");
    scopeRows.replaceChildren(...(data.rows||[]).map((r,i)=>api.createElement("li",{text:`${i+1}. ${formEntries[r.index]?.participant_name || (r.id ? "Строка №"+r.id : "Строка")} — ${r.public?"публичная":"скрытая"}: ${reasonLabels[r.reason]||r.reason||"проверьте данные"}`})));
    scopeReasons.hidden=!scopeRows.children.length;
    scopeArchiveRows.replaceChildren(...(data.archive||[]).map(r=>api.createElement("li",{text:`${r.title||"Протокол"} (№${r.id}): публичных ${r.before_public} → ${r.after_public}${r.hidden_ids?.length?`, скрываемых строк: ${r.hidden_ids.length}`:""}${r.has_text?", имеется архивный текст":""}.`} )));
    scopeArchive.hidden=!data.requires_confirmation && !scopeArchiveRows.children.length;
    scopeConfirm.disabled=!data.requires_confirmation || Boolean(data.conflict);
    updateSaveAvailability();
  }

  async function saveItem(event) {
    event.preventDefault();
    if (working || !elements.form.reportValidity()) return;
    if (!elements.title.value.trim()) {
      elements.title.setCustomValidity("Укажите название соревнования.");
      elements.title.reportValidity();
      elements.title.setCustomValidity("");
      return;
    }
    if (elements.protocol.value && !/^https?:\/\//i.test(elements.protocol.value.trim())) {
      elements.protocol.setCustomValidity("Ссылка на протокол должна начинаться с http:// или https://.");
      elements.protocol.reportValidity();
      elements.protocol.setCustomValidity("");
      return;
    }
    if (!correction.valid()) {api.showMessage("Строки после сверки изменились. Восстановите проверенные значения или отмените форму и повторите сравнение.", "error");return;}
    if (correction.hasPending()) {api.showMessage("Завершите или отмените сравнение протокола.", "error"); return;}
    if (batch.hasPending()) {api.showMessage("Добавьте проверенные строки или отмените импорт перед сохранением.", "error"); return;}
    if (!scope.value && formEntries.some(e => e.id == null || editingItem?.entries.some(old =>
      old.id === e.id && (old.participant_name !== e.participant_name.trim() || (old.participant_city || "") !== e.participant_city.trim())))) {
      api.showMessage("Укажите тип соревнования до изменения участников архивного протокола.", "error"); return;
    }
    if (scope.value === "away" && (elements.text.value.trim() || elements.otherParticipants.value.trim())) {
      api.showMessage("Для выездной публикации перенесите имена из свободного текста в строки с подтверждённым городом или регионом. Исходный текст не удаляется автоматически.", "error"); return;
    }
    const invalid = formEntries.findIndex(entry => !Number.isInteger(entry.place) || entry.place < 1 || entry.place > 999 ||
      !entry.participant_name.trim() || ((!entry.id || editingItem?.entries.find(old => old.id === entry.id)?.participant_city) && !entry.participant_city.trim()));
    if (invalid >= 0) {
      entrySearch.value = ""; entryPage = Math.floor(invalid / pageSize); renderEntryEditor();
      api.showMessage(`Строка ${invalid + 1}: проверьте место (1–999), имя и город / регион.`, "error");
      return;
    }
    if (!scopePreview || scopePreview.conflict || (scopePreview.requires_confirmation && !scopeConfirm.checked)) {
      api.showMessage("Сначала дождитесь проверки видимости и подтвердите изменения архива.","error");return;
    }
    const args=buildScopeArgs();
    const confirmed=scopePreview.requires_confirmation ? scopePreview.confirmation_token : null;
    const operationScope="result:"+(editingItem?.id??"new");
    const metadata=correction.metadata(),operation=metadata?"protocol_revision":"result";
    const operationPayload={...args,p_expected_updated_at:editingItem?.updated_at??null,p_scope_confirmation:confirmed,...(metadata||{})};
    const pending=api.hasExactPendingOperation?.(operationScope,operation,operationPayload);
    const hiddenMembers=formEntries.filter(x=>x.competition_format!=="team"&&x.team_members.trim());
    if(!pending&&hiddenMembers.length&&!window.confirm("В личный формат не будут записаны составы команд в "+hiddenMembers.length+" строках. Локальная копия останется в этой вкладке. Продолжить?"))return;
    setWorking(true, elements.save, "Сохраняем…");
    api.hideMessage();let returnEvent=null;
    try {
      if(!pending){
        const check=await api.getClient().rpc("preview_competition_result_scope",args);
        if(check.error) throw check.error;
        if (JSON.stringify(buildScopeArgs())!==JSON.stringify(args)) {
          api.showMessage("Форма изменилась. Проверьте видимость заново.","error"); return;
        }
        if(!check.data || check.data.conflict || (check.data.requires_confirmation && (!confirmed || confirmed!==check.data.confirmation_token))) {
          scopeConfirm.checked=false;renderScopePreview(check.data||{conflict:"Проверка не выполнена",total:0,public_count:0,hidden_count:0});
          api.showMessage("Последствия изменились. Проверьте видимость и подтвердите заново.","error");return;
        }
      }
      // Exact replay can return the committed receipt before re-running the T1 guard;
      // if no receipt exists, the guarded server function still recomputes confirmation.
      const result=await api.saveOperation(operationScope,operation,operationPayload);
      if(tournamentOrigin)returnEvent=operationPayload.p_result.event_id||tournamentOrigin;
      if(hiddenMembers.length)api.writeLocal("result-format-backup:"+result.id,{entries:hiddenMembers.map(e=>({id:e.id,participant_name:e.participant_name,team_members:e.team_members}))});
      else api.clearDraft(sectionName);
      api.setDirty(sectionName, false);
      discardChanges();
      await loadAll();
      api.showMessage(result.duplicate_source?"Этот файл уже подтверждён: повторная запись не сделана.":metadata?"Исправление сохранено. Проверьте связанные новости; авторский текст не изменён.":"Результат сохранён.", "success");
    } catch (error) {
      if(error.code==="PT409"){
        scopeConfirm.checked=false;clearScopePreview();scheduleScopePreview();
      }
      if(!(await api.showConflict(error,"competition_results",editingItem?.id,operationPayload,elements.form,"*,entries:competition_result_entries(*)")))
        api.showMessage(api.readableError(error,"Не удалось сохранить результат. Правки остались в форме."),"error");

    } finally {
      setWorking(false, elements.save, "Сохранить");
      if(returnEvent)window.FFTOAdminRoute.navigate({section:"tournament",id:returnEvent});
    }
  }

  function entryPayload(entry, sortOrder) {
    return {
      participant_city: entry.participant_city.trim() || null, place: numberValue(entry.place), participant_name: entry.participant_name.trim(), weapon: entry.weapon.trim(),
      age_category: entry.age_category.trim(), competition_format: entry.competition_format,
      team_members: entry.competition_format === "team"
        ? entry.team_members.split(/\r?\n/).map((member) => member.trim()).filter(Boolean) : [],
      sort_order: sortOrder
    };
  }

  async function togglePublished(item) {
    if (working) return;
    if (!item.result_scope) {
      openEditForm(item);
      if (editingItem !== item || elements.editor.hidden) return;
      elements.published.checked = !item.published;
      updatePreview();
      api.setDirty(sectionName,true);
      api.showMessage("Проверьте последствия изменения видимости архивного протокола и подтвердите их перед сохранением.", "error"); return;
    }
    setWorking(true);
    try {
      await api.saveRevision(sectionName,"competition_results",item,{published:!item.published});
      await loadAll();
      api.showMessage(item.published ? "Результат снят с публикации." : "Результат опубликован.", "success");
    } catch (error) {
      api.showMessage(api.readableError(error, "Не удалось изменить публикацию результата."), "error");
    } finally { setWorking(false); }
  }

  async function deleteItem(item) {
    if(working)return;
    if(item.published){
      if(window.confirm("Результат «"+item.title+"» опубликован. Связанные строки: "+item.entries.length+". Скрыть вместо удаления?")){
        await togglePublished(item);
      }
      return;
    }
    const links=[item.event_id&&"турнир №"+item.event_id,item.news_id&&"новость №"+item.news_id].filter(Boolean);
    if(!window.confirm("Удалить черновик «"+item.title+"» и "+item.entries.length+" строк протокола? "+(links.length?"Будут сняты связи: "+links.join(", ")+". ":"")+"Связанные материалы останутся. Действие необратимо."))return;
    if(editingItem?.id===item.id&&!api.confirmDiscard(sectionName))return;
    setWorking(true);
    try{
      await api.deleteRevision(sectionName,"competition_results",item);
      if(editingItem?.id===item.id){api.clearDraft(sectionName);discardChanges();}
      await loadAll();api.showMessage("Результат удалён.","success");
    }catch(error){api.showMessage(api.readableError(error,"Не удалось удалить результат. Протокол с историей исправлений необходимо снять с публикации, история не удаляется."),"error");}
    finally{setWorking(false);}
  }

  function createButton(text, className, handler, ariaLabel) {
    const button = api.createElement("button", { text, className });
    button.type = "button";
    if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", handler);
    return button;
  }
  function createStatus(published) { const status = api.createElement("span"); setStatus(status, published); return status; }
  function setStatus(element, published) {
    element.textContent = published ? "Опубликовано" : "Черновик";
    element.className = published ? "status status-published" : "status status-draft";
  }
  function setWorking(value, button, busyText) {
    working = value;
    api.setSectionBusy(sectionName, value);
    elements.form.inert=value;
    document.querySelectorAll('[data-admin-section="results"] button').forEach((control) => { control.disabled = value; });
    if (button) button.textContent = value ? busyText : "Сохранить";
    if (!value) updateSaveAvailability();
  }
  function formatEventDate(item) {
    if (item.date_precision === "month" && item.date_month && item.date_year) {
      return new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" })
        .format(new Date(Date.UTC(item.date_year, item.date_month - 1, 1)));
    }
    return api.formatDate(item.start_date || item.sort_date) || "Дата не указана";
  }
  function entryWord(value) {
    const lastTwo = value % 100;
    if (lastTwo >= 11 && lastTwo <= 14) return "результатов";
    const last = value % 10;
    if (last === 1) return "результат";
    if (last >= 2 && last <= 4) return "результата";
    return "результатов";
  }
  function numberValue(value) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; }
  function optionalNumber(value) { return value ? Number(value) : null; }
  function reset() {
    items = []; calendarEvents = []; eventById.clear(); newsItems = []; loaded = false; working = false;
    season.value = "";
    discardChanges();
    elements.list.replaceChildren();
  }
})();
