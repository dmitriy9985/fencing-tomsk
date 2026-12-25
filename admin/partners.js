(function () {
  "use strict";

  const sectionName = "partners";
  const api = window.SiteAdmin;
  const { bucket, website, logoUrl } = window.FFTOCompetitionPartners;
  const get = id => document.getElementById(id);
  const elements = {
    add: get("partner-add"), refresh: get("partner-refresh"), list: get("partner-list"),
    editor: get("partner-editor"), heading: get("partner-editor-title"),
    form: get("partner-form"), preview: get("partner-logo-preview"), cancel: get("partner-cancel"),
    search: get("partner-event-search"), events: get("partner-events")
  };
  const fields = elements.form.elements;
  let competitions = [];
  let editing = null;
  let objectUrl = "";
  let working = false;

  elements.add.addEventListener("click", () => openEditor());
  elements.refresh.addEventListener("click", () => {
    if (api.confirmDiscard(sectionName)) {
      discardChanges();
      load();
    }
  });
  elements.cancel.addEventListener("click", () => {
    if (api.confirmDiscard(sectionName)) discardChanges();
  });
  elements.form.addEventListener("input", event => {
    if (event.target !== elements.search) api.setDirty(sectionName, true);
  });
  elements.search.addEventListener("input", () => {
    const query = elements.search.value.trim().toLocaleLowerCase("ru");
    for (const label of elements.events.children) {
      label.hidden = !label.textContent.toLocaleLowerCase("ru").includes(query);
    }
  });
  fields.logo.addEventListener("change", showLogo);
  elements.form.addEventListener("submit", save);
  api.registerSection(sectionName, { activate: load, openRoute, reset, discardChanges });
  let partnerRows=[];
  function openRoute(route,stillActive){if(elements.add.disabled||!stillActive())return;if(route.id==="new")openEditor();else if(route.id!=null){const partner=partnerRows.find(p=>Number(p.id)===Number(route.id));if(partner)openEditor(partner);else api.showMessage("Партнёр не найден.","error");}}

  async function load() {
    const client = api.getClient();
    partnerRows=[];elements.add.disabled = true;
    elements.refresh.disabled = true;
    elements.list.replaceChildren(api.createStateBlock("Загружаем партнёров…", "loading-state"));
    try {
      const [partners, events] = await Promise.all([
        readAll(() => client.from("competition_partners")
          .select("id,name,logo_path,website_url,sort_order,updated_at,events:competition_event_partners(event_id)")
          .order("sort_order").order("id")),
        readAll(() => client.from("competition_events")
          .select("id,title,start_date,date_year,published")
          .order("sort_date", { ascending: false }).order("id"))
      ]);
      if (client !== api.getClient()) return;
      competitions = events;partnerRows=partners;
      elements.list.replaceChildren(...(partners.length ? partners.map(createRow)
        : [api.createStateBlock("Партнёров пока нет.")]));
      elements.add.disabled = false;
    } catch (error) {
      if (client !== api.getClient()) return;
      elements.list.replaceChildren(api.createStateBlock("Не удалось загрузить партнёров."));
      api.showMessage(api.readableError(error, "Не удалось загрузить партнёров."), "error");
    } finally {
      elements.refresh.disabled = false;
    }
  }

  async function readAll(query) {
    const rows = [];
    const size = 200;
    for (let offset = 0; ; offset += size) {
      const { data, error } = await query().range(offset, offset + size - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < size) return rows;
    }
  }

  function button(text, handler, danger = false) {
    const control = api.createElement("button", {
      text, className: `button button-small ${danger ? "button-danger" : "button-secondary"}`
    });
    control.type = "button";
    control.addEventListener("click", handler);
    return control;
  }

  function createRow(partner) {
    const row = api.createElement("article", { className: "record-row" });
    const main = api.createElement("div", { className: "record-row-content" });
    const info = [`Порядок ${partner.sort_order}`, `Связанных соревнований: ${partner.events.length}`];
    main.append(api.createElement("h3", { text: partner.name }),
      api.createElement("p", { className: "record-meta", text: info.join(" · ") }));
    const actions = api.createElement("div", { className: "record-actions" });
    actions.append(button("Изменить", () => openEditor(partner)));
    if (!partner.events.length) actions.append(button("Удалить", () => remove(partner), true));
    row.append(main, actions);
    return row;
  }

  function openEditor(partner = null) {
    if (working || !api.confirmDiscard(sectionName)) return;
    discardChanges();
    editing = partner;
    elements.heading.textContent = partner ? "Изменение партнёра" : "Новый партнёр";
    fields.partner_name.value = partner?.name || "";
    fields.partner_website_url.value = partner?.website_url || "";
    fields.partner_sort_order.value = partner?.sort_order ?? 0;
    fields.logo.required = !partner;

    const selected = new Set((partner?.events || []).map(link => String(link.event_id)));
    elements.events.replaceChildren(...competitions.map(event => {
      const label = api.createElement("label", { className: "partner-event-option" });
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "event_id";
      checkbox.value = event.id;
      checkbox.checked = selected.has(String(event.id));
      const date = event.start_date ? api.formatDate(event.start_date) : event.date_year;
      const text = [event.title, date, !event.published && "Черновик"].filter(Boolean).join(" · ");
      label.append(checkbox, api.createElement("span", { text }));
      return label;
    }));
    elements.editor.hidden = false;
    api.bindDraft(sectionName,partner?.id??"new",elements.form,{version:partner?.updated_at??null,operationScope:"partners:"+(partner?.id??"new"),capture:()=>({name:fields.partner_name.value,address:fields.partner_website_url.value,order:fields.partner_sort_order.value,ids:new FormData(elements.form).getAll("event_id")}),restore:d=>{if(!d)return;fields.partner_name.value=d.name;fields.partner_website_url.value=d.address;fields.partner_sort_order.value=d.order;for(const c of elements.events.querySelectorAll("input"))c.checked=d.ids.includes(c.value);}});
    showLogo();
    window.FFTOAdminRoute?.remember({section:"partners",id:partner?.id??"new"});
    fields.partner_name.focus();
  }

  function showLogo() {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    const file = fields.logo.files[0];
    objectUrl = file && !api.validateImage(file) ? URL.createObjectURL(file) : "";
    const url = objectUrl || logoUrl(editing?.logo_path, window.SUPABASE_CONFIG.url);
    elements.preview.hidden = !url;
    if (url) elements.preview.src = url;
    else elements.preview.removeAttribute("src");
  }

  function discardChanges() {
    api.stopDraft(sectionName);
    editing = null;
    elements.editor.hidden = true;
    elements.form.reset();
    elements.events.replaceChildren();
    showLogo();
    api.setDirty(sectionName, false);
  }

  function reset() {
    discardChanges();
    competitions = [];partnerRows=[];
    elements.list.replaceChildren();
    elements.add.disabled = true;
  }

  async function save(event) {
    event.preventDefault();
    if (working || !elements.form.reportValidity()) return;
    const name = fields.partner_name.value.trim();
    const address = fields.partner_website_url.value.trim();
    const link = website(address);
    if (!name || (address && !link)) {
      api.showMessage(!name ? "Укажите название партнёра." : "Укажите действительную HTTPS-ссылку на сайт партнёра.", "error");
      return;
    }

    const client = api.getClient();
    const partner = editing;
    const file = fields.logo.files[0];
    const payload = {
      target_partner_id: partner?.id ?? null,
      partner_name: name,
      partner_website_url: link,
      partner_sort_order: Number(fields.partner_sort_order.value),
      target_event_ids: new FormData(elements.form).getAll("event_id")
    };
    await run(async () => {
      let path=partner?.logo_path;
      if(file)path=(await api.uploadAsset(bucket,"logos",file,"partner-logo")).path;
      try{
        await api.saveOperation("partners:"+(partner?.id??"new"),"partner",{id:partner?.id??null,expected:partner?.updated_at??null,fields:{...payload,partner_logo_path:path}});
      }catch(error){
        await api.showConflict(error,"competition_partners",partner?.id,{...payload,partner_logo_path:path},elements.form,"*,events:competition_event_partners(event_id)");
        throw error;
      }
      api.clearDraft(sectionName);
      discardChanges();
      return "Партнёр сохранён.";
    });
  }

  async function remove(partner) {
    if (working || !api.confirmDiscard(sectionName) || !window.confirm(`Удалить партнёра «${partner.name}»?`)) return;
    await run(async () => {
      await api.deleteRevision(sectionName,"competition_partners",partner);
      discardChanges();
      return "Партнёр удалён.";
    });
  }

  async function run(action) {
    working = true;
    api.setSectionBusy(sectionName, true);
    for (const control of elements.form.elements) control.disabled = true;
    elements.refresh.disabled = true;
    api.hideMessage();
    try {
      const message = await action();
      await load();
      api.showMessage(message, "success");
    } catch (error) {
      api.showMessage(api.readableError(error, "Не удалось сохранить изменения."), "error");
    } finally {
      working = false;
      api.setSectionBusy(sectionName, false);
      for (const control of elements.form.elements) control.disabled = false;
      elements.refresh.disabled = false;
    }
  }
})();
