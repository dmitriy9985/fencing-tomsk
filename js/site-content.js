(function () {
  "use strict";

  const config = window.SUPABASE_CONFIG;
  const publications = window.FFTO_PUBLICATIONS;
  const sports = window.FFTOSportsSeason;
  if (publications?.redirecting) return;
  const calendar = document.querySelector("#calendar-list");
  const detail = document.getElementById("event-detail");
  const dialog = document.getElementById("calendar-dialog");
  const calendarPage = document.body.dataset.page === "calendar";

  // A generated page may outlive yesterday's status, even when the API is offline.
  const snapshotPhase = detail?.querySelector("[data-phase-input]");
  if (sports && snapshotPhase) {
    try { applyPhase(detail, JSON.parse(snapshotPhase.dataset.phaseInput)); } catch { /* Keep build snapshot. */ }
  }

  if (!isConfigured(config) || (!calendarPage && typeof window.supabase?.createClient !== "function")) {
    if (!detail?.dataset.buildSnapshot) showCalendarError();
    showSnapshotNotices();
    return;
  }

  const client = calendarPage ? null : window.supabase.createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  const loaders = [];
  if (document.querySelector("#hero-kicker")) {
    loaders.push(loadHomeContent());
  }
  if (document.querySelector("#news-list")) {
    loaders.push(loadNews().catch((error) => { showSnapshotNotice("news-list"); throw error; }));
  }
  if (detail) {
    const id = document.body.dataset.publicationId || new URLSearchParams(location.search).get("id");
    loadCard(id, detail).then(title => {
      if (title) document.title = title + " · Федерация фехтования Томской области";
    });
  }
  if (dialog && typeof dialog.showModal === "function") setupCalendarDialog();
  if (calendar) {
    loaders.push(loadCalendar().catch((error) => { showCalendarError(); throw error; }));
  }
  if (document.querySelector("#results-list")) {
    loaders.push(loadResults());
  }
  if (document.querySelector("#gallery-albums")) {
    loaders.push(loadGallery().catch((error) => { showSnapshotNotice("gallery-albums"); throw error; }));
  }

  Promise.allSettled(loaders).then((results) => {
    results.forEach((result) => {
      if (result.status === "rejected") {
        console.warn("Не удалось обновить один из разделов.", result.reason);
      }
    });
  });

  async function loadHomeContent() {
    const result = await client
      .from("home_content")
      .select("id,hero_kicker,hero_title,hero_subtitle,hero_image_url,hero_image_alt,about_title,about_text")
      .eq("id", 1)
      .maybeSingle();

    if (result.error) {
      throw result.error;
    }
    if (!result.data) {
      renderEmptyHome();
      return;
    }

    const content = result.data;
    setText("#hero-kicker", content.hero_kicker);
    setHeroTitle(content.hero_title);
    document.querySelector("#hero-subtitle").innerHTML = window.FFTOMarkdown.inline(content.hero_subtitle);
    setText("#about-title", content.about_title);
    document.querySelector("#about-text").innerHTML = window.FFTOMarkdown.render(content.about_text, { firstHeading: 3 });

    if (content.hero_image_url && content.hero_image_url.trim()) {
      const image = document.querySelector("#hero-image");
      const fallbackSource = image.getAttribute("src");
      const fallbackSet = image.getAttribute("srcset");
      const fallbackAlt = image.alt;
      const resolvedUrl = resolveUrl(content.hero_image_url);

      if (resolvedUrl) {
        image.addEventListener("error", () => {
          image.src = fallbackSource;
          if (fallbackSet) image.srcset = fallbackSet;
          image.alt = fallbackAlt;
        }, { once: true });
        image.removeAttribute("srcset");
        image.src = resolvedUrl;
        image.alt = content.hero_image_alt || "Главное изображение Федерации фехтования Томской области";
      }
    }
  }

  async function loadNews() {
    const container = document.querySelector("#news-list");
    const limit = parseLimit(container.dataset.limit);
    const preview = container.dataset.mode === "preview";
    const result = await window.FFTOCover.readNews(fields => {
      const query = client.from("news").select(fields).eq("published", true)
        .order("date", { ascending: false }).order("created_at", { ascending: false });
      return limit ? query.limit(limit) : query;
    }, "id,title,date,date_label,summary,content,image_url,created_at");

    if (result.error) {
      throw result.error;
    }
    if (!Array.isArray(result.data)) {
      throw new Error("Получен некорректный ответ для новостей.");
    }

    if (result.data.length === 0) {
      container.replaceChildren(createEmptyState("Пока нет опубликованных новостей."));
      return;
    }

    const featured = createFeaturedNews(result.data[0], preview);
    if (result.data.length === 1) {
      container.classList.add("single");
      container.replaceChildren(featured);
      return;
    }

    const stream = document.createElement("div");
    stream.className = "news-stream";
    result.data.slice(1).forEach((item, index) => {
      stream.append(createNewsRow(item, index + 2, preview));
    });
    container.classList.remove("single");
    container.replaceChildren(featured, stream);
  }

  function createFeaturedNews(item, preview) {
    const article = document.createElement("article");
    article.className = "news-featured";

    const imageUrl = resolveUrl(item.image_url);
    if (imageUrl) {
      const image = document.createElement("img");
      image.src = imageUrl;
      image.alt = item.title || "Фотография к новости";
      image.loading = "lazy";
      image.addEventListener("error", () => {
        image.replaceWith(createImagePlaceholder("news-feature-placeholder"));
      }, { once: true });
      window.FFTOCover.applyNews(image, item.cover_fit, item.cover_position);
      article.append(image);
    } else {
      article.append(createImagePlaceholder("news-feature-placeholder"));
    }

    const body = document.createElement("div");
    body.className = "news-featured-body";
    appendNewsContent(body, item, preview);
    article.append(body);
    return article;
  }

  function createNewsRow(item, number, preview) {
    const article = document.createElement("article");
    article.className = "news-row";

    const content = document.createElement("div");
    content.className = "news-row-content";
    appendNewsContent(content, item, preview);

    const arrow = createIcon("/images/icons/arrow-right.svg", "row-arrow");

    if (preview) {
      article.append(content, arrow);
    } else {
      const index = document.createElement("span");
      index.className = "editorial-number";
      index.textContent = String(number).padStart(2, "0");

      article.append(index, content);

      const imageUrl = resolveUrl(item.image_url);
      if (imageUrl) {
        const thumbnail = document.createElement("figure");
        thumbnail.className = "news-row-thumbnail";

        const image = document.createElement("img");
        image.src = imageUrl;
        image.alt = item.title || "Фотография к новости";
        image.loading = "lazy";
        image.addEventListener("error", () => {
          thumbnail.remove();
          article.classList.remove("has-thumbnail");
        }, { once: true });

        window.FFTOCover.applyNews(image, item.cover_fit, item.cover_position);
        thumbnail.append(image);
        article.classList.add("has-thumbnail");
        article.append(thumbnail);
      }

      article.append(arrow);
    }
    return article;
  }

  function appendNewsContent(container, item, preview) {
    const time = document.createElement("time");
    if (item.date) {
      time.dateTime = item.date;
    }
    time.textContent = item.date_label || formatLongDate(item.date);

    const title = document.createElement("h3");
    const titleText = item.title || "Без заголовка";
    if (preview) {
      const link = document.createElement("a");
      link.className = "home-news-link";
      link.href = publications?.href("news", item.id) || "/news/?id=" + encodeURIComponent(item.id);
      link.textContent = titleText;
      title.append(link);
    } else {
      title.textContent = titleText;
    }

    const summaryText = (item.summary || item.content || "").trim();
    const summary = document.createElement("p");
    summary.textContent = window.FFTOMarkdown.plainText(summaryText);
    container.append(time, title, summary);

    if (!preview && item.content && item.content.trim() && item.content.trim() !== summaryText) {
      const details = document.createElement("details");
      details.className = "news-details";
      const toggle = document.createElement("summary");
      toggle.textContent = "Читать полностью";
      const fullText = document.createElement("div");
      fullText.innerHTML = window.FFTOMarkdown.render(item.content);
      details.append(toggle, fullText);
      container.append(details);
    }
  }

  async function loadCalendar() {
    const limit = parseLimit(calendar.dataset.limit);
    const today = sports.today();
    const columns = "id,title,start_date,end_date,date_precision,date_month,date_year,sort_date,location,category_label,participant_groups,weapon_label,published,created_at";
    const endpoint = new URL("/rest/v1/competition_events", config.url);
    endpoint.search = new URLSearchParams({
      select: columns + ",status_override,eligibility_note",
      published: "eq.true",
      order: "sort_date.asc,created_at.desc"
    });
    const select = document.getElementById("calendar-season");
    const headers = { apikey: config.anonKey };
    async function readPage() {
      let response = await fetch(endpoint, { headers });
      if (response.status === 400 && sports.missingMeta(await response.clone().json().catch(() => null))) {
        endpoint.searchParams.set("select", columns);
        response = await fetch(endpoint, { headers });
      }
      if (!response.ok) throw new Error(`Календарь: HTTP ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("Получен некорректный ответ для календаря.");
      return rows;
    }
    if (select) {
      // Read the archive in deterministic pages, not only PostgREST's first 1000 rows.
      const events = [];
      const pageSize = 250;
      endpoint.searchParams.set("limit", String(pageSize));
      endpoint.searchParams.set("order", "sort_date.asc,created_at.desc,id.asc");
      let page;
      do {
        endpoint.searchParams.set("offset", String(events.length));
        page = await readPage();
        events.push(...page);
      } while (page.length === pageSize);
      setupCalendarSeasons(select, events.filter(item => item.published === true));
      return;
    }
    // The compact home preview has no season filter.
    const events = await readPage();
    function isUpcoming(item) {
      if (item.published !== true || item.status_override) return false;
      return ["upcoming", "current"].includes(sports.eventStatus(item, today));
    }
    const upcoming = events.filter(isUpcoming);
    renderEvents(calendar, limit ? upcoming.slice(0, limit) : upcoming, "Ближайших соревнований пока нет.");
  }

  function setupCalendarSeasons(select, events) {
    const seasons = window.FFTOSportsSeason;
    const past = document.getElementById("calendar-past");
    const undated = document.getElementById("calendar-undated");
    const changed = document.getElementById("calendar-changed");
    const rows = events.map(item => ({ item, season: seasons.forEvent(item), bounds: seasons.bounds(item) }));
    const current = seasons.current();
    const available = rows.map(row => row.season);
    available.push(current);
    let rendered;
    function sync() {
      const requested = seasons.toSelection(location.search, current);
      if (requested === rendered) return;
      const selection = seasons.options(select, available, requested);
      const groups = {past: [], upcoming: [], unknown: [], changed: []};
      const today = seasons.today();
      for (const {item, season, bounds} of rows) {
        if (!seasons.matches(selection, season, bounds)) continue;
        const status = seasons.publicStatus(item, today);
        const group = ["postponed", "cancelled"].includes(status) ? "changed" : status === "current" ? "upcoming" : status;
        groups[group].push(item);
      }
      renderEvents(calendar, groups.upcoming, "Ближайших соревнований в выбранном периоде нет.");
      past.hidden = groups.past.length === 0;
      past.open = !groups.upcoming.length && !past.hidden;
      past.querySelector("summary").textContent = "Прошедшие соревнования: " + groups.past.length;
      past.querySelector(".event-list").replaceChildren(...groups.past.reverse().map(createEvent));
      changed.hidden = !groups.changed.length;
      changed.querySelector(".event-list").replaceChildren(...groups.changed.map(createEvent));
      undated.hidden = !groups.unknown.length;
      undated.querySelector(".event-list").replaceChildren(...groups.unknown.map(createEvent));
      rendered = requested;
    }
    sync();
    document.getElementById("calendar-filters").hidden = false;
    select.addEventListener("change", () => {
      const url = new URL(location.href);
      url.search = seasons.updatedSearch(location.search, select.value);
      history.pushState(history.state, "", url);
      sync();
    });
    window.addEventListener("popstate", sync);
  }

  function phaseBadge(item) {
    const badge = document.createElement("span");
    badge.className = "event-phase";
    badge.dataset.phase = sports.publicStatus(item);
    badge.textContent = sports.statusLabel(badge.dataset.phase);
    return badge;
  }
  function applyPhase(target, item) {
    const status = sports.publicStatus(item), badge = target.querySelector(".event-phase");
    if (badge) {
      badge.dataset.phase = status;
      badge.textContent = sports.statusLabel(status);
    }
    const archive = status === "past";
    let program = target.querySelector(".event-program");
    const times = target.querySelector(".event-times");
    if (archive && times) {
      if (!program) {
        program = document.createElement("details");
        program.className = "event-program";
        program.append(document.createElement("summary"));
        times.after(program);
      }
      program.querySelector("summary").after(times);
    }
    if (program) {
      program.open = !archive;
      program.querySelector("summary").textContent = archive ? "Архивная программа и подробности" : "Программа и подробности";
    }
    if (archive) {
      const links = target.querySelector("nav.result-actions"), title = target.querySelector("h1, h2");
      if (links && title) title.after(links);
    }
    if (!sports.mayExport(item, status)) target.querySelector(".event-calendar-options")?.remove();
  }
  function cardMessage(target, message) {
    const title = document.createElement(target === detail ? "h1" : "h2");
    title.textContent = "Соревнование";
    target.replaceChildren(title, createEmptyState(message));
  }

  async function loadCard(id, target, signal) {
    if (!/^[1-9]\d{0,18}$/.test(id || "")) {
      cardMessage(target, "Соревнование не найдено.");
      return;
    }
    const partners = window.FFTOCompetitionPartners;
    const endpoint = new URL("/rest/v1/competition_events", config.url);
    endpoint.search = new URLSearchParams({
      select: "id,title,start_date,end_date,date_precision,date_month,date_year,location,category_label,status_override,eligibility_note,description,start_time,meeting_time,time_zone,organizer_contact,regulation_url,document_title,document_url,participant_groups,weapon_label,schedule,updated_at,results:competition_results(id,competition_date,news:news(id,title)),albums:gallery_albums(id,title)" + partners.relation,
      id: "eq." + id, published: "eq.true", "results.published": "eq.true",
      "results.news.published": "eq.true", "albums.published": "eq.true", "results.order": "competition_date.desc,id.desc"
    });
    try {
      const options = { headers: { apikey: config.anonKey }, signal };
      let response = await fetch(endpoint, options);
      while (response.status === 400) {
        const error = await response.json().catch(() => null);
        const select = endpoint.searchParams.get("select");
        const missing = sports.missingMeta(error) ? ",status_override,eligibility_note" : partners.missingRelation(error) ? partners.relation
          : ["42703", "PGRST204"].includes(error?.code) && error.message?.includes("schedule") ? ",schedule" : "";
        if (!missing || !select.includes(missing)) break;
        endpoint.searchParams.set("select", select.replace(missing, ""));
        response = await fetch(endpoint, options);
      }
      if (!response.ok) throw new Error("HTTP " + response.status);
      const [item] = await response.json();
      if (signal?.aborted) return;
      if (!item) {
        cardMessage(target, "Соревнование не найдено или снято с публикации.");
        return;
      }
      const exportModule = sports.mayExport(item)
        ? await import("./event-calendar.mjs?v=calendar-export").catch(() => null)
        : null;
      if (signal?.aborted) return;
      const related = await import("./competition-links.mjs");
      if (signal?.aborted) return;
      renderCard(item, target, exportModule, related);
      return item.title;
    } catch {
      if (!signal?.aborted && !target.dataset.buildSnapshot) {
        cardMessage(target, "Не удалось загрузить соревнование. Обновите страницу позже.");
      }
    }
  }

  function setupCalendarDialog() {
    const card = dialog.querySelector(".tournament-card");
    const close = dialog.querySelector("button");
    const permalink = dialog.querySelector("a");
    let request;
    let opener;
    let activeId;
    let dismissing = false;

    function syncDialog() {
      const id = history.state?.calendarEvent;
      if (id === activeId) return;
      activeId = id;
      dismissing = false;
      request?.abort();
      const calendarFile = card.querySelector("a[download]");
      if (calendarFile) URL.revokeObjectURL(calendarFile.href);
      if (!id) {
        if (!dialog.open) return;
        dialog.close();
        document.documentElement.classList.remove("calendar-dialog-open");
        card.replaceChildren();
        opener?.focus({ preventScroll: true });
        return;
      }
      opener = document.querySelector(`a.event-detail-link[data-event-id="${CSS.escape(id)}"]`) || opener;
      permalink.href = publications?.href("event", id) || "/calendar/event/?id=" + encodeURIComponent(id);
      cardMessage(card, "Загружаем соревнование…");
      if (!dialog.open) {
        document.documentElement.classList.add("calendar-dialog-open");
        dialog.showModal();
      }
      dialog.scrollTop = 0;
      request = new AbortController();
      void loadCard(id, card, request.signal);
    }

    function dismiss() {
      if (dismissing || !dialog.open) return;
      dismissing = true;
      history.back();
    }

    document.querySelector(".calendar-section").addEventListener("click", event => {
      const link = event.target.closest("a.event-detail-link");
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      opener = link;
      history.pushState({ ...history.state, calendarEvent: link.dataset.eventId }, "");
      syncDialog();
    });
    close.addEventListener("click", dismiss);
    dialog.addEventListener("cancel", event => {
      event.preventDefault();
      dismiss();
    });
    let backdropPressed = false;
    dialog.addEventListener("pointerdown", event => { backdropPressed = event.target === dialog; });
    dialog.addEventListener("click", event => {
      if (backdropPressed && event.target === dialog) dismiss();
      backdropPressed = false;
    });
    window.addEventListener("popstate", syncDialog);
    syncDialog();
  }

  function renderCard(item, target, exportModule, related) {
    const content = document.createDocumentFragment();
    function element(tag, text) {
      const node = document.createElement(tag);
      node.textContent = text;
      return node;
    }
    function section(label) {
      const block = document.createElement("section");
      block.append(element("h2", label));
      content.append(block);
      return block;
    }
    function link(parent, text, url) {
      const a = element("a", text);
      a.className = "result-action";
      a.href = url;
      parent.append(a);
      return a;
    }
    const date = element("p", formatEventDateLabel(item));
    date.className = "event-category";
    content.append(phaseBadge(item), date, element(target === detail ? "h1" : "h2", item.title));
    const facts = document.createElement("dl");
    function fact(label, value) {
      if (value) facts.append(element("dt", label), element("dd", value));
    }
    fact("Где", item.location);
    fact("Категория соревнования", item.category_label);
    fact("Кто допускается", sports.admissionText(item));
    fact("Группы участников", (item.participant_groups || []).map(({ label, birth_years }) =>
      [label, birth_years].filter(Boolean).join(" · ")).filter(Boolean).join("; "));
    fact("Оружие", item.weapon_label);
    const times = document.createElement("dl");
    times.className = "event-times";
    for (const [label, time] of [["Сбор", item.meeting_time], ["Первый старт", item.start_time]]) {
      if (time) times.append(element("dt", label), element("dd",
        time.slice(0, 5) + (item.time_zone === "Asia/Tomsk" ? " по Томску" : " по местному времени")));
    }
    fact("Связь с организатором", item.organizer_contact);
    if (facts.childElementCount) content.append(facts);
    const program = document.createElement("details");
    program.className = "event-program";
    program.append(element("summary", "Программа и подробности"));
    const schedule = window.FFTOCompetitionSchedule.render(item.schedule, item.time_zone);
    if (schedule) {
      const template = document.createElement("template");
      template.innerHTML = schedule;
      program.append(template.content);
    }
    if (item.description) {
      const description = element("div");
      description.className = "formatted-event-description";
      description.innerHTML = window.FFTOMarkdown.render(item.description, { firstHeading: 3 });
      const block = element("section", "");
      block.append(element("h2", "О соревновании"), description);
      program.append(block);
    }
    if (times.childElementCount) {
      if (sports.publicStatus(item) === "past") program.querySelector("summary").after(times);
      else content.append(times);
    }
    if (program.childElementCount > 1) content.append(program);

    const partners = window.FFTOCompetitionPartners.render(item.partners, config.url);
    if (partners) {
      const template = document.createElement("template");
      template.innerHTML = partners;
      content.append(template.content);
    }

    const documents = [[item.regulation_url, "Положение о соревновании"], [item.document_url, item.document_title]]
      .filter(([url, label]) => label && url && /^https:\/\//i.test(url) && resolveUrl(url));
    if (documents.length) {
      const block = section("Документы");
      documents.forEach(([url, label]) => link(block, label, url));
    }
    related.appendCompetitionLinks(content, related.competitionLinks({
      event: item, results: item.results, albums: item.albums
    }, { exclude: "event", publicationHref: publications?.href }));
    // A bad time zone in imported data must not hide the rest of the card.
    try {
      const file = exportModule?.build(item);
      if (file) {
        const options = document.createElement("details");
        options.className = "event-calendar-options";
        const toggle = element("summary", "Добавить в календарь");
        toggle.className = "button button-red";
        options.append(toggle);

        const choices = document.createElement("div");
        choices.className = "event-calendar-choices";
        const appleUrl = new URL(
          "/functions/v1/calendar-event-ics/" + encodeURIComponent(item.id) + ".ics", config.url
        );
        link(choices, "Apple Календарь", appleUrl.href);
        link(choices, "Google Календарь", exportModule.googleCalendarUrl(item));
        const downloadUrl = URL.createObjectURL(new Blob([file], { type: "text/calendar;charset=utf-8" }));
        link(choices, "Скачать .ics", downloadUrl).download = "ffto-event-" + item.id + ".ics";
        options.append(choices);
        if (!item.start_time && !item.meeting_time) {
          options.append(element("small", "На весь день. Время уточняется."));
        }
        options.append(element("small",
          "На iPhone откройте ссылку Apple в Safari. Если файл скачался, откройте его из загрузок. " +
          "Если кнопки добавления нет, откройте .ics как вложение в приложении «Почта»."));
        content.append(options);
      }
    } catch (error) {
      console.warn("Не удалось подготовить экспорт в календарь.", error);
    }
    applyPhase(content, item);
    target.replaceChildren(content);
  }

  function renderEvents(container, items, emptyMessage) {
    container.replaceChildren(...(items.length ? items.map(createEvent) : [createEmptyState(emptyMessage)]));
  }

  function showCalendarError() {
    if (detail) cardMessage(detail, "Карточка временно недоступна.");
    if (calendar) {
      calendar.replaceChildren(createEmptyState("Календарь временно недоступен. Попробуйте обновить страницу позже."));
    }
  }

  function showSnapshotNotices() {
    showSnapshotNotice("news-list");
    showSnapshotNotice("gallery-albums");
  }

  function showSnapshotNotice(id) {
    const notice = document.querySelector(`#${id}-notice`);
    if (notice) notice.hidden = false;
  }

  function createEvent(item) {
    const article = document.createElement("article");
    article.className = "event-row";

    const date = document.createElement("div");
    const precision = normalizeDatePrecision(item.date_precision);
    date.className = `event-date event-date-${precision}`;
    date.setAttribute("aria-label", formatEventDateLabel(item));

    if (precision === "approximate") {
      const precisionLabel = document.createElement("em");
      precisionLabel.className = "event-date-precision";
      precisionLabel.textContent = "Ориентировочно";
      date.append(precisionLabel);
    }

    const dateParts = precision === "month"
      ? monthDateParts(item.date_month, item.date_year)
      : eventDateParts(item.start_date, item.end_date);
    const range = document.createElement("span");
    range.textContent = dateParts.range;
    const month = document.createElement("b");
    month.textContent = dateParts.month;
    const year = document.createElement("small");
    year.textContent = dateParts.year;
    date.append(range, month);
    if (dateParts.year) {
      date.append(year);
    }

    if (precision === "month") {
      const note = document.createElement("small");
      note.className = "event-date-note";
      note.textContent = "Дата уточняется";
      date.append(note);
    }

    const main = document.createElement("div");
    main.className = "event-main";
    const category = document.createElement("p");
    category.className = "event-category";
    category.textContent = item.category_label ? "Категория: " + item.category_label : "Соревнование";
    const title = document.createElement("h3");
    const link = document.createElement("a");
    link.href = publications?.href("event", item.id) || "/calendar/event/?id=" + encodeURIComponent(item.id);
    link.className = "event-detail-link";
    link.dataset.eventId = String(item.id);
    link.textContent = item.title || "Без названия";
    title.append(link);
    main.append(phaseBadge(item), category, title);
    const eligibility = sports.admissionText(item);
    if (eligibility) {
      const admission = document.createElement("p");
      admission.className = "event-admission";
      const label = document.createElement("strong");
      label.textContent = "Кто допускается: ";
      admission.append(label, eligibility);
      main.append(admission);
    }
    const place = item.location?.split(",", 1)[0].trim() || item.location?.trim();
    if (place) {
      const meta = document.createElement("div");
      meta.className = "event-meta";
      const location = document.createElement("span");
      location.className = "event-location";
      location.textContent = place;
      meta.append(location);
      main.append(meta);
    }

    const participants = document.createElement("ul");
    participants.className = "event-participants";
    participants.setAttribute("role", "list");
    participants.setAttribute("aria-label", "Участники и оружие");
    const groups = Array.isArray(item.participant_groups) ? item.participant_groups : [];
    function addBadge(parts) {
      if (!parts.length) return;
      const badge = document.createElement("li");
      for (const [index, text] of parts.entries()) {
        if (index) badge.append(" · ");
        const part = document.createElement("span");
        part.textContent = text;
        badge.append(part);
      }
      participants.append(badge);
    }
    for (const group of groups) {
      const label = typeof group?.label === "string" ? group.label.trim() : "";
      const years = typeof group?.birth_years === "string" ? group.birth_years.trim() : "";
      const birthLabel = years && years.replace(/(?= и (?:младше|старше)$)|$/, " г.р.");
      addBadge([label, birthLabel].filter(Boolean));
    }
    if (item.weapon_label?.trim()) addBadge([item.weapon_label.trim()]);
    if (participants.childElementCount) main.append(participants);

    const code = document.createElement("span");
    code.className = "event-code event-code-wide";
    code.textContent = "Подробнее";
    code.setAttribute("aria-hidden", "true");
    article.append(date, main, code);
    return article;
  }

  async function loadResults() {
    const result = await client
      .from("competition_results")
      .select("id,competition_date,date_label,title,result_text,category,created_at")
      .eq("published", true)
      .order("competition_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (result.error) {
      throw result.error;
    }
    if (!Array.isArray(result.data)) {
      throw new Error("Получен некорректный ответ для результатов.");
    }

    const container = document.querySelector("#results-list");
    if (result.data.length === 0) {
      container.replaceChildren(createEmptyState("Пока нет опубликованных результатов."));
      return;
    }

    const fragment = document.createDocumentFragment();
    result.data.forEach((item, index) => fragment.append(createResult(item, index + 1)));
    container.replaceChildren(fragment);
  }

  function createResult(item, number) {
    const article = document.createElement("article");
    article.className = "result-row";

    const index = document.createElement("span");
    index.className = "editorial-number";
    index.textContent = String(number).padStart(2, "0");

    const time = document.createElement("time");
    if (item.competition_date) {
      time.dateTime = item.competition_date;
    }
    time.textContent = item.date_label || formatNumericDate(item.competition_date);

    const main = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = item.title || "Без названия";
    const resultText = document.createElement("div");
    resultText.innerHTML = window.FFTOMarkdown.render(item.result_text, { firstHeading: 4 });
    main.append(title, resultText);

    const category = document.createElement("span");
    category.className = "result-category";
    category.textContent = item.category || "";
    article.append(index, time, main, category);
    return article;
  }

  async function loadGallery() {
    const albumsResult = await client
      .from("gallery_albums")
      .select("id,title,description,event_date,sort_order,created_at,event:competition_events(id,results:competition_results(id,competition_date,news:news(id,title)))")
      .eq("event.published", true).eq("event.results.published", true).eq("event.results.news.published", true)
      .eq("published", true)
      .order("sort_order", { ascending: true })
      .order("event_date", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });

    if (albumsResult.error) {
      throw albumsResult.error;
    }
    if (!Array.isArray(albumsResult.data)) {
      throw new Error("Получен некорректный ответ для альбомов.");
    }

    const container = document.querySelector("#gallery-albums");
    if (albumsResult.data.length === 0) {
      container.replaceChildren(createEmptyState("Пока нет опубликованных альбомов."));
      return;
    }

    const albumIds = albumsResult.data.map((album) => album.id);
    const photosResult = await window.FFTOCover.read(fields => client
      .from("gallery_photos")
      .select(fields)
      .in("album_id", albumIds)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }), "id,album_id,image_url,caption,alt_text,sort_order,created_at");

    if (photosResult.error) {
      throw photosResult.error;
    }
    if (!Array.isArray(photosResult.data)) {
      throw new Error("Получен некорректный ответ для фотографий.");
    }

    const related = await import("./competition-links.mjs?v=gallery-albums-v5");
    const list = document.createElement("div");
    list.className = "gallery-album-list";
    const fragment = document.createDocumentFragment();
    fragment.append(list);
    albumsResult.data.forEach((album) => {
      const photos = photosResult.data.filter((photo) => photo.album_id === album.id);
      const section = createAlbum(album, photos, related);
      const card = document.createElement("a");
      card.className = "gallery-album-card";
      card.href = "#" + section.id;
      const coverUrl = photos.length ? resolveUrl(photos[0].image_url) : "";
      if (coverUrl) {
        const cover = document.createElement("img");
        cover.src = coverUrl;
        cover.alt = "";
        cover.loading = "lazy";
        window.FFTOCover.apply(cover, photos[0].cover_position);
        card.append(cover);
      }
      card.append(createAlbumHeading(album, photos.length, true));
      list.append(card);
      fragment.append(section);
    });
    container.replaceChildren(fragment);
    container.dispatchEvent(new Event("gallery:ready"));
  }

  function createAlbum(album, photos, related) {
    const section = document.createElement("section");
    section.className = "gallery-album gallery-album-detail";
    section.id = "album-" + album.id;
    section.hidden = true;
    const back = document.createElement("a");
    back.className = "start-link";
    back.href = "#albums";
    back.textContent = "← Все альбомы";
    section.append(back);
    section.append(createAlbumHeading(album, photos.length));
    if (album.event) {
      related.appendCompetitionLinks(section, related.competitionLinks({
        event: album.event, results: album.event.results
      }, { publicationHref: publications?.href, compact: true }));
    }
    if (photos.length) {
      const grid = document.createElement("div");
      grid.className = "gallery-grid";
      photos.forEach((photo) => grid.append(createPhoto(photo, album.title)));
      section.append(grid);
      arrangeAlbumPhotos(grid);
    } else {
      section.append(createEmptyState("В этом альбоме пока нет фотографий."));
    }
    return section;
  }

  function createAlbumHeading(album, count, compact = false) {
    const heading = document.createElement("div");
    heading.className = "gallery-album-heading";
    const title = document.createElement("h2");
    title.textContent = album.title || "Фотоальбом";
    heading.append(title);

    const facts = [formatLongDate(album.event_date), count + " фото"];
    if (compact) facts.unshift(window.FFTOMarkdown.plainText(album.description));
    const metadata = document.createElement("p");
    metadata.textContent = facts.filter(Boolean).join(" · ");
    heading.append(metadata);
    if (!compact && album.description?.trim()) {
      const description = document.createElement("div");
      description.className = "gallery-album-description";
      description.innerHTML = window.FFTOMarkdown.render(album.description, { firstHeading: 3 });
      heading.append(description);
    }
    return heading;
  }

  function arrangeAlbumPhotos(grid) {
    if (!window.ResizeObserver) return;
    const photos = [...grid.children];
    let lastWidth;
    let frame;
    function layout() {
      const width = grid.clientWidth;
      if (!width) return;
      lastWidth = width;
      const style = getComputedStyle(grid);
      const count = Number(style.getPropertyValue("--album-columns"));
      const gap = parseFloat(style.getPropertyValue("--album-gap"));
      if (!count || !Number.isFinite(gap)) return;
      const columnWidth = (width - (count - 1) * gap) / count;
      const heights = Array(count).fill(0);
      // Measure after leaving the CSS Grid flow, where items stretch to the row height.
      photos.forEach(photo => {
        photo.style.position = "absolute";
        photo.style.width = columnWidth + "px";
      });
      const sizes = photos.map(photo => photo.getBoundingClientRect().height);
      photos.forEach((photo, index) => {
        const column = heights.indexOf(Math.min(...heights));
        photo.style.left = column * (columnWidth + gap) + "px";
        photo.style.top = heights[column] + "px";
        heights[column] += sizes[index] + gap;
      });
      grid.style.height = Math.max(...heights) - gap + "px";
    }
    function requestLayout() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    }
    const resize = new ResizeObserver(entries => {
      if (grid.clientWidth !== lastWidth || entries.some(entry => entry.target !== grid)) requestLayout();
    });
    resize.observe(grid);
    photos.forEach(photo => resize.observe(photo));
    grid.addEventListener("load", requestLayout, true);
    grid.addEventListener("error", requestLayout, true);
  }

  function createPhoto(photo, albumTitle) {
    const figure = document.createElement("figure");
    figure.className = "gallery-photo";

    const imageUrl = resolveUrl(photo.image_url);
    const frame = document.createElement(imageUrl ? "a" : "div");
    frame.className = "gallery-photo-frame";
    const image = document.createElement("img");
    image.alt = photo.alt_text || window.FFTOMarkdown.plainText(photo.caption) || albumTitle || "Фотография из галереи";
    image.loading = "lazy";
    image.decoding = "async";
    if (imageUrl) {
      frame.href = imageUrl;
      image.addEventListener("error", () => {
        frame.classList.add("image-error");
        frame.removeAttribute("href");
      }, { once: true });
      image.src = imageUrl;
    } else {
      frame.classList.add("image-error");
    }

    const caption = document.createElement("figcaption");
    caption.innerHTML = window.FFTOMarkdown.inline(photo.caption);
    frame.append(image);
    figure.append(frame, caption);
    return figure;
  }

  function renderEmptyHome() {
    setText("#hero-kicker", "");
    setHeroTitle("Главная страница");
    setText("#hero-subtitle", "Контент главной страницы пока не опубликован.");
    setText("#about-title", "О федерации");
    setText("#about-text", "Контент раздела пока не опубликован.");
  }

  function setHeroTitle(value) {
    const title = String(value || "").trim();
    const match = title.match(/^(.*?)\s+(в\s+Томске)$/i);
    const primary = document.querySelector("#hero-title-primary");
    const secondary = document.querySelector("#hero-title-secondary");
    primary.textContent = match ? match[1] : title;
    secondary.textContent = match ? match[2] : "";
  }

  function setText(selector, value) {
    const element = document.querySelector(selector);
    if (element) {
      element.textContent = value || "";
    }
  }

  function createEmptyState(message) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = message;
    return empty;
  }

  function createIcon(source, className) {
    const icon = document.createElement("img");
    icon.src = source;
    icon.alt = "";
    icon.className = className;
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }

  function parseLimit(value) {
    const limit = Number.parseInt(value || "", 10);
    return Number.isInteger(limit) && limit > 0 ? limit : 0;
  }

  function createImagePlaceholder(className) {
    const placeholder = document.createElement("div");
    placeholder.className = className;
    placeholder.setAttribute("aria-hidden", "true");
    return placeholder;
  }

  function resolveUrl(value) {
    if (!value) {
      return "";
    }
    try {
      const url = new URL(value, document.baseURI);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch (error) {
      return "";
    }
  }

  function parseDate(value) {
    if (!value) {
      return null;
    }
    const date = new Date(value + "T00:00:00Z");
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatLongDate(value) {
    const date = parseDate(value);
    if (!date) {
      return value || "";
    }
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }).format(date);
  }

  function formatNumericDate(value) {
    const date = parseDate(value);
    if (!date) {
      return value || "";
    }
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC"
    }).format(date);
  }

  function eventDateParts(startValue, endValue) {
    const start = parseDate(startValue);
    const end = parseDate(endValue) || start;
    if (!start || !end) {
      return { range: "—", month: "дата", year: "" };
    }

    const startDay = String(start.getUTCDate()).padStart(2, "0");
    const endDay = String(end.getUTCDate()).padStart(2, "0");
    const sameMonth = start.getUTCMonth() === end.getUTCMonth()
      && start.getUTCFullYear() === end.getUTCFullYear();
    const months = [
      "января", "февраля", "марта", "апреля", "мая", "июня",
      "июля", "августа", "сентября", "октября", "ноября", "декабря"
    ];

    if (sameMonth) {
      return {
        range: startDay === endDay ? startDay : startDay + "–" + endDay,
        month: months[start.getUTCMonth()],
        year: String(start.getUTCFullYear())
      };
    }

    return {
      range: startDay + "." + String(start.getUTCMonth() + 1).padStart(2, "0")
        + "–" + endDay + "." + String(end.getUTCMonth() + 1).padStart(2, "0"),
      month: "период",
      year: start.getUTCFullYear() === end.getUTCFullYear()
        ? String(start.getUTCFullYear())
        : String(start.getUTCFullYear()) + "–" + String(end.getUTCFullYear())
    };
  }

  function monthDateParts(monthValue, yearValue) {
    const monthIndex = Number(monthValue) - 1;
    const months = [
      "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
      "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
    ];
    return {
      range: months[monthIndex] || "Месяц",
      month: yearValue ? String(yearValue) : "",
      year: ""
    };
  }

  function normalizeDatePrecision(value) {
    return value === "month" || value === "approximate" ? value : "exact";
  }

  function formatEventDateLabel(item) {
    const precision = normalizeDatePrecision(item.date_precision);
    if (precision === "month") {
      const parts = monthDateParts(item.date_month, item.date_year);
      return `${parts.range} ${parts.month}. Дата уточняется.`.trim();
    }

    const start = parseDate(item.start_date);
    const end = parseDate(item.end_date) || start;
    if (!start || !end) {
      return "Дата события не указана";
    }
    const months = [
      "января", "февраля", "марта", "апреля", "мая", "июня",
      "июля", "августа", "сентября", "октября", "ноября", "декабря"
    ];
    const sameMonth = start.getUTCMonth() === end.getUTCMonth()
      && start.getUTCFullYear() === end.getUTCFullYear();
    let label;
    if (sameMonth) {
      const startDay = start.getUTCDate();
      const endDay = end.getUTCDate();
      const days = startDay === endDay ? String(startDay) : `${startDay}–${endDay}`;
      label = `${days} ${months[start.getUTCMonth()]} ${start.getUTCFullYear()}`;
    } else {
      label = `${start.getUTCDate()} ${months[start.getUTCMonth()]} ${start.getUTCFullYear()}`
        + ` – ${end.getUTCDate()} ${months[end.getUTCMonth()]} ${end.getUTCFullYear()}`;
    }
    return precision === "approximate" ? `Ориентировочно ${label}` : label;
  }

  function isConfigured(value) {
    return Boolean(
      value
      && typeof value.url === "string"
      && typeof value.anonKey === "string"
      && value.url.startsWith("https://")
      && !value.url.includes("YOUR_SUPABASE")
      && value.anonKey.length > 20
      && !value.anonKey.includes("YOUR_SUPABASE")
    );
  }
}());
