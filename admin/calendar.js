(function () {
  "use strict";

  const sectionName = "calendar";
  const api = window.SiteAdmin;
  const schedule = window.FFTOCompetitionSchedule;
  const MONTHS_NOMINATIVE = [
    "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
    "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
  ];
  const MONTHS_GENITIVE = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря"
  ];
  const elements = {
    add: document.getElementById("calendar-add-button"),
    editor: document.getElementById("calendar-editor"),
    editorTitle: document.getElementById("calendar-editor-title"),
    close: document.getElementById("calendar-close-button"),
    form: document.getElementById("calendar-form"),
    title: document.getElementById("calendar-title"),
    datePrecision: document.getElementById("calendar-date-precision"),
    exactDateFields: document.getElementById("calendar-exact-date-fields"),
    dateModeHint: document.getElementById("calendar-date-mode-hint"),
    monthDateFields: document.getElementById("calendar-month-date-fields"),
    startDate: document.getElementById("calendar-start-date"),
    endDate: document.getElementById("calendar-end-date"),
    dateMonth: document.getElementById("calendar-date-month"),
    dateYear: document.getElementById("calendar-date-year"),
    location: document.getElementById("calendar-location"),
    description: document.getElementById("calendar-description"),
    category: document.getElementById("calendar-category"),
    override: document.getElementById("calendar-status-override"),
    eligibility: document.getElementById("calendar-eligibility"),
    eventStatusPreview: document.getElementById("calendar-preview-event-status"),
    eligibilityPreview: document.getElementById("calendar-preview-eligibility"),
    shortLabel: document.getElementById("calendar-short-label"),
    participantGroups: document.getElementById("calendar-participant-groups"),
    addGroup: document.getElementById("calendar-add-participant-group"),
    weapon: document.getElementById("calendar-weapon"),
    scheduleRows: document.getElementById("calendar-schedule-rows"),
    addScheduleRow: document.getElementById("calendar-add-schedule-row"),
    previewSchedule: document.getElementById("calendar-preview-schedule"),
    startTime: document.getElementById("calendar-start-time"),
    meetingTime: document.getElementById("calendar-meeting-time"),
    zone: document.getElementById("calendar-zone"),
    contact: document.getElementById("calendar-contact"),
    regulation: document.getElementById("calendar-regulation"),
    documentTitle: document.getElementById("calendar-document-title"),
    documentUrl: document.getElementById("calendar-document-url"),
    published: document.getElementById("calendar-published"),
    save: document.getElementById("calendar-save-button"),
    cancel: document.getElementById("calendar-cancel-button"),
    refresh: document.getElementById("calendar-refresh-button"),
    period: document.getElementById("calendar-period"),
    publication: document.getElementById("calendar-publication"),
    list: document.getElementById("calendar-list"),
    previewDate: document.getElementById("calendar-preview-date"),
    previewTitle: document.getElementById("calendar-preview-title"),
    previewLocation: document.getElementById("calendar-preview-location"),
    previewDescription: document.getElementById("calendar-preview-description"),
    previewCategory: document.getElementById("calendar-preview-category"),
    previewStatus: document.getElementById("calendar-preview-status")
  };

  const sports = window.FFTOSportsSeason;
  const season = document.getElementById("calendar-season");
  const seasonPreview = document.getElementById("calendar-preview-season");
  let items = [];
  let supportsPublicMeta = false;
  let editingItem = null;
  let loaded = false;
  let working = false;

  bindEvents();
  api.registerSection(sectionName, { activate, openRoute, reset, discardChanges });

  function bindEvents() {
    elements.add.addEventListener("click", openCreateForm);
    document.getElementById("calendar-program-copy")?.addEventListener("click",copyPreviousProgram);
    elements.close.addEventListener("click", () => closeEditor(true));
    elements.cancel.addEventListener("click", () => closeEditor(true));
    elements.addGroup.addEventListener("click", () => {
      appendParticipantGroup().focus();
      api.setDirty(sectionName, true);
    });
    elements.addScheduleRow.addEventListener("click", () => {
      if (elements.scheduleRows.childElementCount >= schedule.maxRows) {
        api.showMessage(`Допустимо не более ${schedule.maxRows} строк расписания.`, "error");
        return;
      }
      appendScheduleRow({ date: elements.startDate.value }).focus();
      api.setDirty(sectionName, true);
      updatePreview();
    });
    elements.form.addEventListener("submit", saveItem);
    elements.refresh.addEventListener("click", loadItems);
    season.addEventListener("change", renderList);
    elements.period.addEventListener("change", renderList);
    elements.publication.addEventListener("change", renderList);
    elements.datePrecision.addEventListener("change", () => {
      syncDateFields();
      if (!elements.editor.hidden) {
        api.setDirty(sectionName, true);
        updatePreview();
      }
    });
    elements.form.addEventListener("input", () => {
      if (!elements.editor.hidden) {
        api.setDirty(sectionName, true);
        updatePreview();
      }
    });
  }

  async function activate(){await loadItems();}
  function openRoute(route,stillActive){
    if(!loaded||!stillActive())return;
    if(route.id==="new")openCreateForm();
    else if(route.id!=null){
      const item=items.find(x=>Number(x.id)===Number(route.id));
      if(item&&stillActive())openEditForm(item);else api.showMessage("Событие не найдено.","error");
    }
  }
  function programOptions(show){
    const panel=document.getElementById("calendar-copy-program"),select=document.getElementById("calendar-program-source");
    if(!panel||!select)return;
    panel.hidden=!show;panel.open=false;
    const available=items.filter(e=>e.schedule?.length||e.participant_groups?.length||e.start_time||e.meeting_time);
    select.replaceChildren(new Option("Выберите событие",""),...available.map(e=>new Option(formatEventDate(e)+" · "+e.title,String(e.id))));
  }
  function copyPreviousProgram(){
    if(editingItem||elements.editor.hidden)return;
    const source=items.find(x=>String(x.id)===document.getElementById("calendar-program-source").value);
    if(!source)return;
    const existing=elements.participantGroups.querySelector("input")&&[...elements.participantGroups.querySelectorAll("input")].some(x=>x.value.trim())||elements.scheduleRows.children.length||elements.startTime.value||elements.meetingTime.value;
    if(existing&&!confirm("Подставить программу другого события вместо введённых групп и времён? Остальные поля и даты самого турнира не меняются."))return;
    const copied=window.FFTOAdminRoute?.copyProgram(source);
    if(!copied)return;
    showParticipantGroups(copied.groups);showSchedule(copied.schedule);
    elements.startTime.value=copied.start_time.slice(0,5);elements.meetingTime.value=copied.meeting_time.slice(0,5);elements.zone.value=copied.time_zone;
    api.setDirty(sectionName,true);updatePreview();
    api.showMessage("Программа подставлена. Укажите новые даты строк и проверьте часы/пояс.","success");
  }

  async function loadItems() {
    const client = api.getClient();
    if (!client) {
      return;
    }
    loaded=false;elements.add.disabled=true;
    elements.list.replaceChildren(api.createStateBlock("Загружаем события…", "loading-state"));
    elements.refresh.disabled = true;
    try {
      const base = "id,title,start_date,end_date,date_precision,date_month,date_year,sort_date,location,description,category_label,short_label,participant_groups,weapon_label,schedule,start_time,meeting_time,time_zone,organizer_contact,regulation_url,document_title,document_url,published,created_at,updated_at";
      const query = fields => client.from("competition_events").select(fields)
        .order("sort_date", { ascending: true }).order("created_at", { ascending: false });
      let { data, error } = await query(base + ",status_override,eligibility_note");
      if (sports.missingMeta(error)) {
        ({ data, error } = await query(base));
        supportsPublicMeta = false;
      } else {
        supportsPublicMeta = !error;
      }
      elements.eligibility.disabled = elements.override.disabled = !supportsPublicMeta;
      document.getElementById("calendar-meta-unavailable").hidden = supportsPublicMeta;
      if (error) {
        throw error;
      }
      items = Array.isArray(data) ? data : [];
      sports.options(season, items.map(sports.forEvent), season.value || sports.current());
      loaded = true;elements.add.disabled=false;
      renderList();
    } catch (error) {
      elements.list.replaceChildren(api.createStateBlock("Не удалось загрузить календарь."));
      api.showMessage(api.readableError(error, "Не удалось загрузить календарь."), "error");
    } finally {
      elements.refresh.disabled = false;
    }
  }

  function renderList() {
    if (items.length === 0) {
      elements.list.replaceChildren(api.createStateBlock("Событий пока нет. Нажмите «Добавить событие»."));
      return;
    }
    const date = sports.today();
    const sorted = window.CalendarFilter.select(items, elements.period.value, elements.publication.value, date, season.value);
    if (sorted.length === 0) {
      elements.list.replaceChildren(api.createStateBlock("Событий по выбранным фильтрам нет."));
      return;
    }
    const fragment = document.createDocumentFragment();
    let previous = "";
    sorted.forEach((item) => {
      const status = sports.eventStatus(item, date);
      const label = item.status_override ? "Перенесённые и отменённые" : status === "past" ? "Завершённые" : status === "unknown" ? "Дата уточняется" : "Текущие и предстоящие";
      if (elements.period.value === "all" && label !== previous) {
        fragment.append(api.createElement("h3", { className: "record-meta", text: label }));
      }
      previous = label;
      fragment.append(createRow(item));
    });
    elements.list.replaceChildren(fragment);
  }

  function createRow(item) {
    const row = api.createElement("article", { className: "record-row" });
    const content = api.createElement("div", { className: "record-row-content" });
    const date = api.createElement("p", { className: "record-meta", text: formatEventDate(item) });
    const title = api.createElement("h3", { text: item.title });
    const details = api.createElement("p", {
      className: "record-summary",
      text: [item.location, item.category_label].filter(Boolean).join(" · ") || "Место и категория не указаны"
    });
    const status = createStatus(item.published);
    content.append(date, title, details, api.createElement("span", { className: "tag", text: sports.statusLabel(sports.publicStatus(item)) }), status, api.createElement("span", { className: "tag", text: sports.forEvent(item) || "Сезон уточняется" }));

    const actions = api.createElement("div", { className: "record-actions" });
    if (item.published) {
      const link = api.createElement("a", { text: "Карточка", className: "button button-secondary button-small" });
      link.href = "/calendar/event/?id=" + encodeURIComponent(item.id);
      link.target = "_blank";
      link.rel = "noopener";
      actions.append(link);
    }
    const materialLink=api.createElement("a",{text:"Материалы",className:"button button-secondary button-small"});materialLink.href="#tournament/"+item.id;actions.append(materialLink);
    actions.append(
      createButton(item.published ? "В черновик" : "Опубликовать", "button button-secondary button-small", () => togglePublished(item)),
      createButton("Изменить", "button button-secondary button-small", () => openEditForm(item)),
      createButton("Удалить", "button button-danger button-small", () => deleteItem(item))
    );
    row.append(content, actions);
    return row;
  }

  function openCreateForm() {
    if (!prepareForAnotherForm()) {
      return;
    }
    api.stopDraft?.(sectionName);
    editingItem = null;
    elements.form.reset();
    elements.datePrecision.value = "exact";
    showParticipantGroups([]);
    showSchedule([]);
    const today = window.CalendarFilter.today();
    elements.startDate.value = today;
    elements.dateYear.value = today.slice(0, 4);
    elements.editorTitle.textContent = "Новое событие";
    elements.editor.hidden = false;
    api.setDirty(sectionName, false);
    syncDateFields();
    updatePreview();
    programOptions(true);
    bindCalendarDraft();
    window.FFTOAdminRoute?.remember({section:"calendar",id:"new"});
    focusEditor();
  }

  function openEditForm(item) {
    if (!prepareForAnotherForm()) {
      return;
    }
    api.stopDraft?.(sectionName);
    editingItem = item;
    elements.form.reset();
    elements.title.value = item.title || "";
    elements.datePrecision.value = normalizePrecision(item.date_precision);
    elements.startDate.value = item.start_date || "";
    elements.endDate.value = item.end_date || "";
    elements.dateMonth.value = item.date_month ? String(item.date_month) : "";
    elements.dateYear.value = item.date_year ? String(item.date_year) : "";
    elements.location.value = item.location || "";
    elements.description.value = item.description || "";
    elements.category.value = item.category_label || "";
    elements.override.value = item.status_override || "";
    elements.eligibility.value = item.eligibility_note || "";
    elements.shortLabel.value = item.short_label || "";
    elements.weapon.value = item.weapon_label || "";
    showParticipantGroups(item.participant_groups);
    showSchedule(item.schedule);
    elements.startTime.value = (item.start_time || "").slice(0, 5);
    elements.meetingTime.value = (item.meeting_time || "").slice(0, 5);
    elements.zone.value = item.time_zone || "";
    elements.contact.value = item.organizer_contact || "";
    elements.regulation.value = item.regulation_url || "";
    elements.documentTitle.value = item.document_title || "";
    elements.documentUrl.value = item.document_url || "";
    elements.published.checked = Boolean(item.published);
    elements.editorTitle.textContent = "Изменение события";
    elements.editor.hidden = false;
    api.setDirty(sectionName, false);
    syncDateFields();
    updatePreview();
    programOptions(false);
    bindCalendarDraft();
    window.FFTOAdminRoute?.remember({section:"calendar",id:item.id});
    focusEditor();
  }

  function bindCalendarDraft(){
    api.bindDraft?.(sectionName,editingItem?.id??"new",elements.form,{version:editingItem?.updated_at??null,operationScope:"calendar:competition_events:"+(editingItem?.id??"new"),
      capture:()=>({groups:[...elements.participantGroups.children].map(row=>{const [label,years]=row.querySelectorAll("input");return {label:label.value,birth_years:years.value};}),schedule:readSchedule().map(x=>x.entry)}),
      restore:d=>{showParticipantGroups(d?.groups||[]);showSchedule(d?.schedule||[]);syncDateFields();updatePreview();}
    });
  }
  function showParticipantGroups(groups) {
    elements.participantGroups.replaceChildren();
    if (groups?.length) groups.forEach(appendParticipantGroup);
    else appendParticipantGroup();
  }

  function appendParticipantGroup(group = {}) {
    const row = api.createElement("div", { className: "calendar-participant-group" });
    function field(label, value, maxLength, placeholder) {
      const wrapper = api.createElement("label", { text: label });
      const input = document.createElement("input");
      input.type = "text";
      input.value = value || "";
      input.maxLength = maxLength;
      input.placeholder = placeholder;
      wrapper.append(input);
      row.append(wrapper);
      return input;
    }
    const category = field("Возрастная категория", group.label, 64, "Юниоры и юниорки");
    field("Годы рождения", group.birth_years, 48, "2007–2013");
    row.append(createButton("Убрать группу", "button button-secondary button-small", () => {
      row.remove();
      elements.addGroup.focus();
      api.setDirty(sectionName, true);
    }));
    elements.participantGroups.append(row);
    return category;
  }

  function showSchedule(rows) {
    elements.scheduleRows.replaceChildren();
    if (Array.isArray(rows)) rows.forEach(appendScheduleRow);
  }

  function appendScheduleRow(entry = {}) {
    const row = api.createElement("div", { className: "calendar-schedule-row" });
    function field(label, key, type, limit) {
      const wrapper = api.createElement("label", { text: label });
      const input = document.createElement("input");
      input.type = type;
      input.name = key;
      input.value = entry[key] || "";
      if (limit) input.maxLength = limit;
      wrapper.append(input);
      row.append(wrapper);
      return input;
    }
    const date = field("Дата", "date", "date");
    field("Возрастная категория / группа", "category", "text", 120);
    field("Время сбора", "meeting_time", "time");
    field("Время начала", "start_time", "time");
    field("Примечание", "note", "text", 300);
    row.append(createButton("Убрать строку", "button button-secondary button-small", () => {
      row.remove();
      elements.addScheduleRow.focus();
      api.setDirty(sectionName, true);
      updatePreview();
    }));
    elements.scheduleRows.append(row);
    return date;
  }

  function readSchedule() {
    return Array.from(elements.scheduleRows.children, row => {
      const fields = [...row.querySelectorAll("input")];
      return {
        fields,
        entry: Object.fromEntries(fields.map(input => [input.name, input.value.trim() || null]))
      };
    });
  }

  function prepareForAnotherForm() {
    if (!elements.editor.hidden && !api.confirmDiscard(sectionName)) {
      return false;
    }
    return true;
  }

  function focusEditor() {
    elements.title.focus({ preventScroll: true });
    elements.editor.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function closeEditor(ask) {
    if (ask && !api.confirmDiscard(sectionName)) {
      return;
    }
    discardChanges();
  }

  function discardChanges() {
    api.stopDraft?.(sectionName);
    editingItem = null;
    elements.editor.hidden = true;
    elements.form.reset();
    elements.participantGroups.replaceChildren();
    showSchedule([]);
    api.setDirty(sectionName, false);
  }

  function updatePreview() {
    const formDate = readFormDateState();
    const dateLabel = formatEventDate(formDate);
    seasonPreview.textContent = seasonText(sports.forEvent(formDate));
    elements.eventStatusPreview.textContent = sports.statusLabel(sports.publicStatus({ ...formDate, status_override: elements.override.value }));
    const admission = elements.eligibility.value.trim();
    elements.eligibilityPreview.hidden = !admission;
    elements.eligibilityPreview.textContent = admission ? "Кто допускается: " + admission : "";
    elements.previewDate.textContent = dateLabel || "Дата события";
    elements.previewTitle.textContent = elements.title.value.trim() || "Название события";
    elements.previewLocation.textContent = elements.location.value.trim() || "Место проведения";
    window.FFTOTextPreview(elements.previewDescription, elements.description.value, "Описание события появится здесь.", 3);
    elements.previewSchedule.innerHTML = schedule.render(readSchedule().map(row => row.entry), elements.zone.value.trim());
    elements.previewCategory.textContent = elements.category.value.trim();
    elements.previewCategory.hidden = !elements.previewCategory.textContent;
    setStatus(elements.previewStatus, elements.published.checked);
  }

  async function saveItem(event) {
    event.preventDefault();
    syncDateFields();
    if (working || !elements.form.reportValidity()) {
      return;
    }
    if (!elements.title.value.trim()) {
      elements.title.setCustomValidity("Укажите название события.");
      elements.title.reportValidity();
      elements.title.setCustomValidity("");
      return;
    }
    const datePrecision = normalizePrecision(elements.datePrecision.value);
    if (datePrecision !== "month" && elements.endDate.value && elements.endDate.value < elements.startDate.value) {
      elements.endDate.setCustomValidity("Дата окончания не может быть раньше даты начала.");
      elements.endDate.reportValidity();
      elements.endDate.setCustomValidity("");
      return;
    }

    const hasTime = Boolean(elements.startTime.value || elements.meetingTime.value || readSchedule().some(x=>x.entry.start_time||x.entry.meeting_time));
    const zone = elements.zone.value.trim();
    if (hasTime) {
      try {
        if (!zone) throw new RangeError();
        new Intl.DateTimeFormat("ru", { timeZone: zone });
      } catch {
        return reportInvalid(elements.zone, "Укажите часовой пояс, например Asia/Tomsk.");
      }
    }
    const documentTitle = elements.documentTitle.value.trim();
    const documentUrl = elements.documentUrl.value.trim();
    if (Boolean(documentTitle) !== Boolean(documentUrl)) {
      return reportInvalid(documentTitle ? elements.documentUrl : elements.documentTitle,
        "Для дополнительного документа нужны и название, и ссылка.");
    }
    const participantGroups = [];
    for (const group of elements.participantGroups.children) {
      const [category, years] = group.querySelectorAll("input");
      const label = category.value.trim();
      const birthYears = years.value.trim().replace(/\s*[-–—]\s*/g, "–").replace(/\s*,\s*/g, ", ");
      if (birthYears && !/^(?:\d{4} и (?:младше|старше)|\d{4}(?:–\d{4})?(?:, \d{4}(?:–\d{4})?)*)$/.test(birthYears)) {
        return reportInvalid(years, "Укажите год, диапазон 2007–2013, список через запятую или, например, «2012 и младше».");
      }
      if (birthYears.split(", ").some(range => {
        const [from, to] = range.split("–");
        return to && from > to;
      })) {
        return reportInvalid(years, "Укажите годы в диапазоне от меньшего к большему.");
      }
      if (label || birthYears) {
        participantGroups.push({ ...(label && { label }), ...(birthYears && { birth_years: birthYears }) });
      }
    }
    const scheduleRows = [];
    for (const { fields: [date, category], entry } of readSchedule()) {
      if (!entry.date) return reportInvalid(date, "Укажите дату строки расписания.");
      if (datePrecision !== "month" && (entry.date < elements.startDate.value
          || entry.date > (elements.endDate.value || elements.startDate.value))) {
        return reportInvalid(date, "Дата строки должна попадать в даты соревнования.");
      }
      if (!entry.category) return reportInvalid(category, "Укажите возрастную категорию или название группы.");
      scheduleRows.push(entry);
    }
    const payload = {
      title: elements.title.value.trim(),
      date_precision: datePrecision,
      start_date: datePrecision === "month" ? null : elements.startDate.value,
      end_date: datePrecision === "month" ? null : (elements.endDate.value || null),
      date_month: datePrecision === "month" ? Number.parseInt(elements.dateMonth.value, 10) : null,
      date_year: datePrecision === "month" ? Number.parseInt(elements.dateYear.value, 10) : null,
      location: elements.location.value.trim(),
      description: elements.description.value.trim(),
      category_label: elements.category.value.trim(),
      ...(supportsPublicMeta && { status_override: elements.override.value || null, eligibility_note: elements.eligibility.value.trim() || null }),
      short_label: elements.shortLabel.value.trim(),
      participant_groups: participantGroups,
      schedule: scheduleRows,
      weapon_label: elements.weapon.value.trim() || null,
      start_time: elements.startTime.value || null,
      meeting_time: elements.meetingTime.value || null,
      time_zone: hasTime ? zone : null,
      organizer_contact: elements.contact.value.trim() || null,
      regulation_url: elements.regulation.value.trim() || null,
      document_title: documentTitle || null,
      document_url: documentUrl || null,
      published: elements.published.checked
    };

    setWorking(true, elements.save, "Сохраняем…");
    api.hideMessage();let returnEvent=null;
    try {
      const saved=await api.saveRevision(sectionName,"competition_events",editingItem,payload);
      if(!editingItem&&window.FFTOAdminRoute?.parse(location.hash).id==="new")returnEvent=saved.id;
      window.FFTOAdminRoute?.remember({section:"tournament",id:saved.id});
      api.clearDraft(sectionName);
      api.setDirty(sectionName, false);
      discardChanges();
      await loadItems();
      api.showMessage("Событие сохранено.", "success");
    } catch (error) {
      if(!(await api.showConflict(error,"competition_events",editingItem?.id,payload,elements.form)))api.showMessage(api.readableError(error,"Не удалось сохранить событие. Правки остались в форме."),"error");
    } finally {
      setWorking(false, elements.save, "Сохранить");
      if(returnEvent)window.FFTOAdminRoute.navigate({section:"tournament",id:returnEvent});
    }
  }

  function reportInvalid(input, message) {
    input.setCustomValidity(message);
    input.reportValidity();
    input.setCustomValidity("");
  }

  async function togglePublished(item) {
    if (working) {
      return;
    }
    setWorking(true);
    try {
      await api.saveRevision(sectionName,"competition_events",item,{published:!item.published});
      await loadItems();
      api.showMessage(item.published ? "Событие снято с публикации." : "Событие опубликовано.", "success");
    } catch (error) {
      api.showMessage(api.readableError(error, "Не удалось изменить публикацию события."), "error");
    } finally {
      setWorking(false);
    }
  }

  async function deleteItem(item) {
    if(working||!api.confirmDiscard(sectionName))return;
    setWorking(true);
    try{
      const client=api.getClient();
      const links=await Promise.all([
        client.from("competition_results").select("id,title").eq("event_id",item.id),
        client.from("gallery_albums").select("id,title").eq("event_id",item.id),
        client.from("competition_event_partners").select("partner_id").eq("event_id",item.id),
        client.from("competition_event_news").select("news_id").eq("event_id",item.id)
      ]);
      const bad=links.find(x=>x.error);if(bad)throw bad.error;
      const counts=links.map(x=>x.data?.length||0);
      if(counts.some(Boolean)){
        const summary="Связаны протоколы: "+counts[0]+", альбомы: "+counts[1]+", партнёры: "+counts[2]+", прямые новости: "+counts[3]+". "+[...links[0].data,...links[1].data].map(x=>x.title).join("; ");
        if(item.published&&window.confirm(summary+" Скрыть событие вместо удаления?")){
          await api.saveRevision(sectionName,"competition_events",item,{published:false});
          await loadItems();api.showMessage("Событие скрыто, связанные материалы сохранены.","success");
        }else api.showMessage(summary+" Удаление не выполнено.","error");
        return;
      }
      if(!window.confirm("Удалить событие «"+item.title+"»? Связанные материалы проверены."))return;
      await api.deleteRevision(sectionName,"competition_events",item);
      if(editingItem?.id===item.id){api.clearDraft(sectionName);discardChanges();}
      await loadItems();api.showMessage("Событие удалено.","success");
    }catch(error){api.showMessage(api.readableError(error,"Не удалось удалить событие."),"error");}
    finally{setWorking(false);}
  }

  function createButton(text, className, handler) {
    const button = api.createElement("button", { text, className });
    button.type = "button";
    button.addEventListener("click", handler);
    return button;
  }

  function createStatus(published) {
    const status = api.createElement("span");
    setStatus(status, published);
    return status;
  }

  function setStatus(element, published) {
    element.textContent = published ? "Опубликовано" : "Черновик";
    element.className = published ? "status status-published" : "status status-draft";
  }

  function syncDateFields() {
    const precision = normalizePrecision(elements.datePrecision.value);
    const monthOnly = precision === "month";
    elements.exactDateFields.hidden = monthOnly;
    elements.monthDateFields.hidden = !monthOnly;
    elements.dateModeHint.hidden = precision !== "approximate";
    elements.startDate.required = !monthOnly;
    elements.dateMonth.required = monthOnly;
    elements.dateYear.required = monthOnly;
  }

  function readFormDateState() {
    return {
      date_precision: normalizePrecision(elements.datePrecision.value),
      start_date: elements.startDate.value || null,
      end_date: elements.endDate.value || null,
      date_month: elements.dateMonth.value ? Number.parseInt(elements.dateMonth.value, 10) : null,
      date_year: elements.dateYear.value ? Number.parseInt(elements.dateYear.value, 10) : null
    };
  }

  function normalizePrecision(value) {
    return value === "month" || value === "approximate" ? value : "exact";
  }

  function formatEventDate(item) {
    const precision = normalizePrecision(item.date_precision);
    if (precision === "month") {
      const month = MONTHS_NOMINATIVE[Number(item.date_month) - 1];
      return month && item.date_year ? `${month} ${item.date_year} · Дата уточняется` : "";
    }
    const exactDate = formatExactDateRange(item.start_date, item.end_date);
    return precision === "approximate" && exactDate ? `Ориентировочно ${exactDate}` : exactDate;
  }

  function formatExactDateRange(startValue, endValue) {
    const start = parseDate(startValue);
    const end = parseDate(endValue) || start;
    if (!start || !end) {
      return "";
    }
    const startDay = start.getUTCDate();
    const endDay = end.getUTCDate();
    const startMonth = MONTHS_GENITIVE[start.getUTCMonth()];
    const endMonth = MONTHS_GENITIVE[end.getUTCMonth()];
    const startYear = start.getUTCFullYear();
    const endYear = end.getUTCFullYear();

    if (startYear === endYear && start.getUTCMonth() === end.getUTCMonth()) {
      const days = startDay === endDay ? String(startDay) : `${startDay}–${endDay}`;
      return `${days} ${startMonth} ${startYear}`;
    }
    if (startYear === endYear) {
      return `${startDay} ${startMonth} – ${endDay} ${endMonth} ${startYear}`;
    }
    return `${startDay} ${startMonth} ${startYear} – ${endDay} ${endMonth} ${endYear}`;
  }

  function parseDate(value) {
    if (!value) {
      return null;
    }
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function setWorking(value, button, busyText) {
    working = value;
    api.setSectionBusy(sectionName, value);
    document.querySelectorAll('[data-admin-section="calendar"] button').forEach((control) => {
      control.disabled = value;
    });
    if (button) {
      button.textContent = value ? busyText : "Сохранить";
    }
  }

  function seasonText(value) { return value ? "Сезон " + value : "Сезон уточняется"; }

  function reset() {
    items = [];
    season.value = "";
    elements.period.value = "all";
    elements.publication.value = "all";
    loaded = false;
    working = false;
    discardChanges();
    elements.list.replaceChildren();
  }
})();
