(function () {
  "use strict";

  const container = document.getElementById("results-list");
  const filters = document.getElementById("results-filters");
  const seasonSelect = document.getElementById("results-season");
  const seasonsApi = window.FFTOSportsSeason;
  const weaponSelect = document.getElementById("results-weapon");
  const extraFilters = document.getElementById("results-extra-filters");
  const tomskButton = document.getElementById("results-tomsk");
  const regionsApi = window.FFTOResultRegions;
  const tomskRegion = regionsApi?.tomsk;
  const citySelect = document.getElementById("results-city");
  const ageSelect = document.getElementById("results-age");
  const formatSelect = document.getElementById("results-format");
  const search = document.getElementById("results-search");
  const pageSize = 25;
  const compactHomeLimit = 40;
  const resetButton = document.getElementById("results-reset");
  const count = document.getElementById("results-count");
  const activeFilters = document.getElementById("results-active-filters");
  const filterChips = document.getElementById("results-filter-chips");
  const activeLabel = document.getElementById("results-active-label");
  const textOrder = new Intl.Collator("ru", { numeric: true });
  let results = [];
  let tournaments = [];
  let availableSeasons = [];
  let previewId = 0;
  const expandedRows = new Set();
  const currentSeason = seasonsApi?.current() || "all";
  const stateKey = "ffto:results:return:v1";
  // A return in this tab restores only UI context, never changes published data.
  function rememberView(pendingToggle = null) {
    try {
      const openSections = [], closedSections = [];
      for (const node of container.querySelectorAll("details[data-result-section]")) {
        // Native summary activation toggles after click propagation. Persist its
        // intended value immediately, so a reload before the next task is safe.
        const open = node === pendingToggle ? !node.open : node.open;
        (open ? openSections : closedSections).push(sectionKey(node));
      }
      const view = {
        search: search.value, season: seasonSelect.value, region: citySelect.value,
        weapon: weaponSelect.value, age: ageSelect.value, format: formatSelect.value,
        expanded: extraFilters.open, scroll: Math.max(0, window.scrollY),
        openSections, closedSections, expandedRows: [...expandedRows]
      };
      history.replaceState({...history.state, fftoResultsView: view}, "");
      sessionStorage.setItem(stateKey, JSON.stringify(view));
    } catch { /* Optional, private mode can block storage. */ }
  }
  function sectionKey(node) {
    return [legacySectionKey(node), node.closest(".result-format-group")?.querySelector("h4")?.textContent || ""].join("|");
  }
  function legacySectionKey(node) {
    return [node.dataset.resultSection,node.dataset.resultSectionLabel ?? (node.querySelector("summary")?.textContent || "")].join("|");
  }
  function restoreView() {
    try {
      const previous = history.state?.fftoResultsView ||
        (performance.getEntriesByType("navigation")[0]?.type === "back_forward" ? JSON.parse(sessionStorage.getItem(stateKey) || "null") : null);
      if (!previous || typeof previous !== "object") return null;
      search.value = String(previous.search || "").slice(0,300);
      if (availableSeasons.includes(previous.season) || previous.season === "all" || previous.season === "unknown") applySeason(previous.season);
      for (const [select, value] of [[citySelect,previous.region],[weaponSelect,previous.weapon],[ageSelect,previous.age],[formatSelect,previous.format]]) {
        if ([...select.options].some(option => option.value === value)) select.value = value;
      }
      extraFilters.open = Boolean(previous.expanded);
      if (Array.isArray(previous.expandedRows)) for (const key of previous.expandedRows) {
        if (typeof key === "string") expandedRows.add(key);
      }
      return previous;
    } catch { return null; }
  }

  if (!container || !filters || !seasonSelect || !weaponSelect || !extraFilters || !tomskButton || !citySelect || !ageSelect || !formatSelect || !search || !resetButton || !count || !activeFilters || !activeLabel || !filterChips) {
    return;
  }

  filters.addEventListener("submit", (event) => {
    event.preventDefault();
    const first = container.querySelector(".result-tournament");
    const target = first?.querySelector("summary") || first;
    if (search.value.trim() && first) {
      target.tabIndex = target.tagName === "SUMMARY" ? 0 : -1;
      target.focus({preventScroll:true});
      first.scrollIntoView({block:"start"});
    }
  });
  filters.addEventListener("change", (event) => {
    if (event.target === seasonSelect) updateSeasonUrl(seasonSelect.value, true);
    if (event.target !== search) renderResults();
  });
  search.addEventListener("input", renderResults);
  tomskButton.addEventListener("click", () => {
    citySelect.value = citySelect.value === tomskRegion ? "" : tomskRegion;
    renderResults();
  });
  resetButton.addEventListener("click", () => {
    resetFilters(currentSeason);
    updateSeasonUrl(currentSeason, true);
    renderResults();
  });
  window.addEventListener("pagehide", () => rememberView());
  container.addEventListener("click", event => {
    const summary = event.target.closest("details[data-result-section] > summary");
    if (!summary || event.defaultPrevented || event.button !== 0) return;
    const interactive = event.target.closest("a[href],button,input,select,textarea,label,[contenteditable]:not([contenteditable='false'])");
    if (interactive && summary.contains(interactive)) return;
    rememberView(summary.parentElement);
    // Reconcile with the actual native toggle after propagation; do not prevent
    // the default so pointer, touch and keyboard activation behave naturally.
    setTimeout(rememberView, 0);
  });
  document.addEventListener("click", event => {
    if (event.target.closest("a[href]") && !filters.hidden) rememberView();
  }, true);
  window.addEventListener("hashchange", revealLinkedResult);
  window.addEventListener("popstate", () => {
    if (filters.hidden) return;
    applySeason(selectionFromUrl());
    renderResults();
    revealLinkedResult();
  });

  loadResults().catch(showFallbackNotice);

  async function loadResults() {
    if (!window.supabase || !window.SUPABASE_CONFIG || !seasonsApi || !regionsApi) {
      showFallbackNotice();
      return;
    }

    const client = window.supabase.createClient(
      window.SUPABASE_CONFIG.url,
      window.SUPABASE_CONFIG.anonKey,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
    );

    const partners = window.FFTOCompetitionPartners;
    const fields = `
        id,
        competition_date,
        date_label,
        title,
        result_text,
        result_scope,
        other_participants,
        category,
        city,
        protocol_url,
        created_at,
        event_id,
        event:competition_events(id,title,location,category_label,start_date,end_date,date_precision,date_year,date_month,albums:gallery_albums(id,title)${partners.relation}),
        news:news(id,title),
        entries:competition_result_entries(
          place,
          participant_name,
          participant_city,
          weapon,
          age_category,
          competition_format,
          team_members
        )
      `;
    const { data, error } = await partners.read(select => client
      .from("competition_results").select(select)
      .eq("published", true)
      .eq("event.published", true)
      .eq("event.albums.published", true)
      .eq("news.published", true)
      .order("competition_date", { ascending: false })
      .order("created_at", { ascending: false }), fields);

    if (error || !Array.isArray(data)) {
      showFallbackNotice();
      return;
    }

    results = data.map(normalizeResult).filter((item) => item.result_scope !== "away" || item.entries.length);
    tournaments = groupTournaments(results);
    populateFilters();
    applySeason(selectionFromUrl());
    const previous = restoreView();
    filters.hidden = false;
    renderResults();
    if (previous) {
      const open = new Set(Array.isArray(previous.openSections) ? previous.openSections : []);
      const closed = new Set(Array.isArray(previous.closedSections) ? previous.closedSections : []);
      for (const node of container.querySelectorAll("details[data-result-section]")) {
        if (open.has(sectionKey(node)) || open.has(legacySectionKey(node))) node.open = true;
        else if (closed.has(sectionKey(node))) node.open = false;
      }
      requestAnimationFrame(() => requestAnimationFrame(() =>
        window.scrollTo({top: Number.isFinite(previous.scroll) ? previous.scroll : 0, behavior:"instant"})));
    } else revealLinkedResult();
  }

  function groupTournaments(items) {
    const groups = new Map();
    for (const item of items) {
      const key = item.event_id == null ? `result-${item.id}` : `event-${item.event_id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    return [...groups.values()];
  }

  function selectionFromUrl() {
    return seasonsApi.toSelection(location.search, currentSeason);
  }

  function applySeason(choice) {
    seasonsApi.options(seasonSelect, availableSeasons, choice);
  }

  function resetFilters(choice) {
    filters.reset();
    applySeason(choice);
  }

  function updateSeasonUrl(choice, removeUnmatchedHash = false) {
    const url = new URL(location.href);
    url.search = seasonsApi.updatedSearch(url.search, choice);
    if (removeUnmatchedHash && /^#result-\d+$/.test(url.hash)) {
      const match = results.find((item) => `#result-${item.id}` === url.hash);
      if (match && !matchesSeason(match, choice)) url.hash = "";
    }
    history.replaceState(history.state, "", url);
  }

  function revealLinkedResult() {
    if (!/^#result-\d+$/.test(location.hash)) return;
    const id = location.hash.slice(1);
    let target = document.getElementById(id);
    if (!target) {
      const match = results.find((item) => `result-${item.id}` === id);
      if (match) {
        const choice = matchesSeason(match, seasonSelect.value) ? seasonSelect.value : match.season || "unknown";
        if (seasonSelect.value !== choice) {
          applySeason(choice);
          updateSeasonUrl(choice);
          renderResults();
          target = document.getElementById(id);
        }
        if (!target) {
          resetFilters(choice);
          renderResults();
          target = document.getElementById(id);
        }
      }
    }
    if (!target) return;
    // A link identifies a saved protocol, not every category in it. Reveal the first
    // relevant category if none is already visible; keep the rest compact.
    const linkedSections = [...target.closest("article").querySelectorAll(`[data-result-section="${id}"]`)];
    const section = linkedSections.find((details) => details.open) || linkedSections[0];
    if (section) {
      section.open = true;
      section.querySelector("summary")?.focus({ preventScroll: true });
    }
    target.scrollIntoView();
  }

  function matchesSeason(item, choice) {
    return seasonsApi.matches(choice, item.season, item.seasonBounds, item.competition_date);
  }

  function normalizeResult(item) {
    const away = item.result_scope === "away";
    const entries = (Array.isArray(item.entries) ? item.entries : [])
      .filter((entry) => !away || regionsApi.isTomskOrigin(entry.participant_city))
      .map((entry) => ({ ...entry, originGroups: regionsApi.groups(entry.participant_city) }));
    entries.sort(comparePlaces);
    const normalized = { ...item, entries, season: seasonsApi.forResult(item), seasonBounds: seasonsApi.boundsForResult(item) };
    return away ? { ...normalized, result_text: "", other_participants: "" } : normalized;
  }

  // Existing unclassified archives retain their original public rows. Only for
  // default accordion state use a confirmed outside-region city; this does not
  // infer organizer scope or alter result visibility. Explicit scope takes precedence.
  function autoExpandAway(item) {
    if (item.result_scope === "away") return true;
    if (item.result_scope != null) return false;
    const city = String(item.city || "").trim() || String(item.event?.location || "").split(",")[0].trim();
    const key = searchKey(city).replace(/^(?:г\.\s*|г\s+|город\s+)/u, "");
    return key === "уфа" || key === "новосибирск";
  }

  function searchKey(value) {
    return String(value || "").normalize("NFC").trim().toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ");
  }

  function words(value) {
    return value.match(/[\p{L}\p{N}]+/gu) || [];
  }

  function nameMatcher(query) {
    // Match partial input as before. In a reordered name, every word must match a
    // different word of this one person (longest prefixes first).
    const terms = words(query).sort((a, b) => b.length - a.length);
    return (value) => {
      const candidate = searchKey(value);
      if (candidate.includes(query)) return true;
      if (terms.length < 2) return false;
      const name = words(candidate);
      return terms.every((term) => {
        const index = name.findIndex((word) => word.startsWith(term));
        if (index === -1) return false;
        name.splice(index, 1);
        return true;
      });
    };
  }


  function populateFilters() {
    availableSeasons = [...new Set(results.map((item) => item.season))];
    const weapons = uniqueSorted(results.flatMap((item) => item.entries.map((entry) => entry.weapon).filter(Boolean)), false);
    const entries = results.flatMap((item) => item.entries);
    const origins = new Map(entries.flatMap(entry => entry.originGroups.map(group => [group.value, group])));
    // Keep the always-visible shortcut and select in sync even for an empty archive.
    origins.set(tomskRegion, {value: tomskRegion, label: tomskRegion, known: true});
    const sorted = [...origins.values()].sort((a, b) => textOrder.compare(a.label, b.label));
    const unknown = document.createElement("optgroup");
    unknown.label = "Без привязки к субъекту РФ";
    for (const {value, label, known} of sorted) {
      (known ? citySelect : unknown).append(new Option(label, value));
    }
    if (unknown.children.length) citySelect.append(unknown);
    replaceOptions(ageSelect, "Все категории", uniqueSorted(entries.map((entry) => entry.age_category).filter(Boolean), false));
    replaceOptions(weaponSelect, "Все дисциплины", weapons);
  }

  function replaceOptions(select, defaultLabel, values) {
    const currentValue = select.value;
    const fragment = document.createDocumentFragment();
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = defaultLabel;
    fragment.append(defaultOption);
    values.forEach((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      fragment.append(option);
    });
    select.replaceChildren(fragment);
    select.value = values.includes(currentValue) ? currentValue : "";
  }

  function renderActiveFilters() {
    const chips = [];
    if (search.value.trim()) chips.push(["Поиск", search.value.trim(), () => { search.value = ""; }]);
    if (seasonSelect.value && seasonSelect.value !== "all" && seasonSelect.value !== currentSeason) {
      chips.push(["Сезон", seasonSelect.selectedOptions[0].textContent, () => {
        applySeason("all");
        updateSeasonUrl("all", true);
      }]);
    }
    for (const [label, select] of [
      ["Регион", citySelect], ["Дисциплина", weaponSelect],
      ["Возраст", ageSelect], ["Формат", formatSelect]
    ]) {
      if (select.value) chips.push([label, select.selectedOptions[0].textContent, () => { select.value = ""; }]);
    }
    activeFilters.hidden = chips.length === 0 && resetButton.hidden;
    activeLabel.textContent = chips.length === 0 ? "Все сезоны" : "Активные фильтры";
    filterChips.replaceChildren(...chips.map(([kind, value, remove], index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const label = `${kind}: ${value}`;
      button.setAttribute("aria-label", `Снять фильтр «${label}»`);
      const caption = document.createElement("span");
      caption.textContent = label;
      const icon = document.createElement("span");
      icon.className = "results-chip-remove";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "×";
      button.append(caption, icon);
      button.addEventListener("click", () => {
        remove();
        renderResults();
        const remaining = filterChips.querySelectorAll("button");
        (remaining[Math.min(index, remaining.length - 1)] || search).focus({ preventScroll: true });
      });
      item.append(button);
      return item;
    }));
  }

  function renderResults() {
    const selectedSeason = seasonSelect.value;
    const selectedWeapon = weaponSelect.value;
    const useTomskRegion = citySelect.value === tomskRegion;
    tomskButton.setAttribute("aria-pressed", String(useTomskRegion));
    const region = citySelect.value;
    const age = ageSelect.value;
    const format = formatSelect.value;
    const query = searchKey(search.value);
    const structured = Boolean(selectedWeapon || region || age || format);
    const filterRows = structured || Boolean(query);
    const matchesName = nameMatcher(query);
    const matchesEntry = (entry) =>
      (!selectedWeapon || entry.weapon === selectedWeapon) &&
      (!region || entry.originGroups.some(group => group.value === region)) &&
      (!age || entry.age_category === age) &&
      (!format || entry.competition_format === format) &&
      (!query || (entry.competition_format === "team"
        ? searchKey(entry.participant_name).includes(query) || cleanTeamMembers(entry.team_members).some(matchesName)
        : matchesName(entry.participant_name)));
    const filtered = tournaments.map((items) => {
      const visible = [];
      for (const item of items) {
        if (!matchesSeason(item, selectedSeason)) continue;
        if (!filterRows) { visible.push(item); continue; }
        const entries = item.entries.filter(matchesEntry);
        // Старые списки без места не содержат подтверждённых города, возраста и формата.
        const other = structured ? [] : getOtherParticipants(item).filter(matchesName);
        const legacyText = !structured && !item.entries.length && searchKey(item.result_text).includes(query) ? item.result_text : "";
        if (entries.length || other.length || legacyText) {
          visible.push({ ...item, entries, other_participants: other.join(", "), result_text: legacyText });
        }
      }
      return { items, visible };
    }).filter(({ visible }) => visible.length > 0);

    resetButton.hidden = selectedSeason === currentSeason && !filterRows;
    resetButton.textContent = !filterRows && selectedSeason === "all" ? "К текущему сезону" : "Сбросить фильтры";
    renderActiveFilters();
    const counts = { individual: 0, team: 0 };
    for (const { visible } of filtered) {
      for (const { entries } of visible) {
        for (const entry of entries) {
          counts[entry.competition_format === "team" ? "team" : "individual"] += 1;
        }
      }
    }
    count.textContent = `${resultCountText(filtered.length)} · Личных записей: ${counts.individual} · Командных записей: ${counts.team}`;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state results-empty";
      empty.textContent = results.length === 0
        ? "Пока нет опубликованных результатов."
        : "По выбранным фильтрам результатов нет.";
      container.replaceChildren(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach(({ items, visible }) => fragment.append(createTournament(items, visible, query, matchesName)));
    container.replaceChildren(fragment);
  }

  function createTournament(items, visible, query, matchesName) {
    const standalone = items.length === 1;
    const event = items.find((item) => item.event)?.event;
    const dates = items.map((item) => item.competition_date).filter(Boolean).sort();
    const start = event?.start_date || dates[0];
    const end = event?.end_date || (event?.start_date ? start : dates.at(-1));
    const title = (standalone && items[0].title) || event?.title || items[0].title;
    const category = event?.category_label || items.find((item) => item.category)?.category
      || categoryFromEntries(items[0].entries);
    const city = items.find((item) => item.city)?.city || event?.location;
    const dateLabel = event?.date_precision === "exact"
      ? formatDateRange(start, end)
      : (standalone && items[0].date_label) || formatDateRange(start, end);
    const { article, main, header } = createCard({ title, category, city, date: start, dateLabel });
    article.classList.add("result-tournament-grouped");
    const scope = items[0].result_scope;
    if ((scope === "ffto" || scope === "away") && items.every((item) => item.result_scope === scope)) {
      const note = document.createElement("p");
      note.className = "result-scope-note";
      note.textContent = scope === "away" ? "Выездные соревнования · Результаты Томской области" : "Соревнования ФФТО · Все участники";
      header.append(note);
    }
    if (standalone) article.id = `result-${items[0].id}`;

    const sections = document.createElement("div");
    sections.className = "result-sections";
    const resultGroups = [];
    // Use the entire tournament, not filtered rows, so a large event never
    // becomes a compact event just because a filter reduced its visible list.
    const compactHome = items.every(item => item.result_scope === "ffto" && regionsApi.isTomskOrigin(item.city))
      && items.reduce((total, item) => total + item.entries.length, 0) <= compactHomeLimit;
    const additionalSections = [];
    for (const item of visible) {
      const groups = groupEntries(item.entries);
      const id = `result-${item.id}`;
      const originalGroups = groupEntries(items.find(source => source.id === item.id)?.entries || []);
      for (const [key, group] of groups) {
        const fullGroup = originalGroups.get(key) || [];
        const commonRegion = regionsApi.commonRegion(fullGroup.map(entry => entry.participant_city));
        resultGroups.push({ id, entries: group, away: autoExpandAway(item), commonRegion });
      }

      const otherParticipants = getOtherParticipants(item);
      if (!groups.size || otherParticipants.length > 0) {
        const content = document.createElement("div");
        if (!groups.size) appendUnstructuredResult(content, item, otherParticipants);
        if (otherParticipants.length > 0) {
          content.append(createOtherParticipants(otherParticipants, groups.size > 0));
        }
        const title = groups.size ? "Другие участники Томской области" : "Подробности";
        additionalSections.push({ id, title, content });
      }
    }
    const anchors = new Set();
    const sortedGroups = resultGroups.sort(compareResultGroups);
    const formats = [
      { title: "Личные зачёты", groups: sortedGroups.filter(({ entries }) => entries[0].competition_format !== "team") },
      { title: "Командные зачёты", groups: sortedGroups.filter(({ entries }) => entries[0].competition_format === "team") }
    ];
    const formatGroups = document.createElement("div");
    formatGroups.className = "result-format-groups";
    for (const { title, groups } of formats) {
      if (!groups.length) continue;
      const column = document.createElement("div");
      column.className = "result-format-group";
      const heading = document.createElement("h4");
      heading.textContent = title;
      column.append(heading);
      for (const { id, entries, away, commonRegion } of groups) {
        const first = entries[0];
        const description = [first.weapon || "Оружие не указано", first.age_category || "Возрастная категория не указана"].join(" · ");
        // Explicit away scope or audited legacy geography may open only a confirmed
        // Tomsk city/region place from 1 to 8. Mixed, unknown and foreign labels never qualify.
        const topEight = (away || compactHome) ? entries.filter(entry =>
          (!away || regionsApi.isTomskOrigin(entry.participant_city))
          && [1, 2, 3, 4, 5, 6, 7, 8].includes(Number(entry.place))) : [];
        const preview = !query && topEight.length > 0 && topEight.length < entries.length;
        const previewKey = JSON.stringify([id, first.competition_format, first.weapon || "", first.age_category || ""]);
        const content = preview ? createTopEightPreview(entries, topEight, query, matchesName, previewKey, commonRegion)
          : createPlaces(entries, query, matchesName, commonRegion);
        column.append(createResultSection(id, description, content, !standalone && !anchors.has(id), Boolean(query) || topEight.length > 0, entries.length, commonRegion));
        anchors.add(id);
      }
      formatGroups.append(column);
    }
    if (formatGroups.childElementCount) sections.append(formatGroups);
    for (const { id, title, content } of additionalSections) {
      sections.append(createResultSection(id, title, content, !standalone && !anchors.has(id), Boolean(query)));
      anchors.add(id);
    }
    main.append(sections);
    const actions = createTournamentActions(items, event);
    if (actions.childElementCount > 0) main.append(actions);
    window.FFTOCompetitionPartners.append(main, event?.partners, window.SUPABASE_CONFIG.url);
    return article;
  }

  function createResultSection(id, title, content, isFirst, open, rows, commonRegion = "") {
    const details = document.createElement("details");
    details.className = "result-section";
    details.dataset.resultSection = id;
    details.dataset.resultSectionLabel = title + (rows === undefined ? "" : String(rows));
    details.open = open;
    if (isFirst) details.id = id;
    const summary = document.createElement("summary");
    const label = document.createElement("span");
    label.className = "result-section-title";
    label.textContent = title;
    if (commonRegion) {
      const region = document.createElement("span");
      region.className = "result-section-region";
      region.textContent = " " + commonRegion;
      label.append(region);
    }
    summary.append(label);
    if (rows !== undefined) {
      const badge = document.createElement("span");
      badge.className = "result-section-count";
      badge.textContent = String(rows);
      badge.setAttribute("aria-label", `Строк в зачёте: ${rows}`);
      summary.append(badge);
    }
    const body = document.createElement("div");
    body.className = "result-section-body";
    body.append(content);
    details.append(summary, body);
    return details;
  }

  function createCard({ title, category, city, date, dateLabel }) {
    const article = document.createElement("article");
    article.className = "result-tournament";

    const line = document.createElement("div");
    line.className = "meet-dateline";
    const time = document.createElement(date ? "time" : "span");
    time.className = "meet-date";
    if (date) time.dateTime = date;
    time.textContent = dateLabel || formatFullDate(date);
    line.append(time);
    if (city) {
      const location = document.createElement("span");
      location.className = "meet-city";
      location.textContent = city;
      line.append(location);
    }
    const main = document.createElement("div");
    main.className = "result-tournament-main";
    const heading = document.createElement("h3");
    heading.textContent = title || "Без названия";
    const header = document.createElement("header");
    header.className = "result-card-header";
    header.append(line, heading);
    if (category) {
      const label = document.createElement("p");
      label.className = "result-category";
      label.textContent = category;
      header.append(label);
    }
    main.append(header);
    article.append(main);
    return { article, main, header };
  }

  function appendUnstructuredResult(container, item, otherParticipants) {
    if (item.result_text) {
      const legacy = document.createElement("div");
      legacy.className = "result-legacy-text";
      legacy.innerHTML = window.FFTOMarkdown.render(item.result_text, { firstHeading: 4 });
      container.append(legacy);
    } else if (otherParticipants.length === 0) {
      const noPlaces = document.createElement("p");
      noPlaces.className = "result-no-places";
      noPlaces.textContent = "Призовые места не указаны.";
      container.append(noPlaces);
    }
  }

  function createOtherParticipants(otherParticipants, showHeading) {
    const section = document.createElement("section");
    section.className = "result-group result-participants";
    if (showHeading) {
      const heading = document.createElement("h4");
      heading.textContent = "Другие участники Томской области";
      section.append(heading);
    }
    const names = document.createElement("p");
    names.textContent = otherParticipants.join(", ");
    section.append(names);
    return section;
  }

  function getOtherParticipants(item) {
    const names = (item.other_participants || "").split(/[,\r\n]+/)
      .map((name) => name.trim()).filter(Boolean);
    if (names.length === 0) return names;

    const nameKey = (name) => name.normalize().replace(/\s+/g, " ").toLocaleLowerCase("ru");
    const listedNames = new Set(item.entries
      .filter((entry) => entry.competition_format === "individual")
      .map((entry) => nameKey((entry.participant_name || "").trim())));

    return names.filter((name) => {
      const key = nameKey(name);
      if (listedNames.has(key)) return false;
      listedNames.add(key);
      return true;
    });
  }

  function groupEntries(entries) {
    const groups = new Map();
    entries.forEach((entry) => {
      const key = [entry.weapon, entry.age_category, entry.competition_format].join("\u0000");
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(entry);
    });
    return groups;
  }

  function compareText(left, right) {
    const byLocale = textOrder.compare(left, right);
    if (byLocale || left === right) return byLocale;
    return left < right ? -1 : 1;
  }

  function comparePlaces(left, right) {
    return numberValue(left.place) - numberValue(right.place)
      || compareText(left.participant_name || "", right.participant_name || "")
      || compareText(cleanTeamMembers(left.team_members).join(", "), cleanTeamMembers(right.team_members).join(", "));
  }

  function categoryOrder(category) {
    const words = category.toLocaleLowerCase("ru").match(/[а-яёa-z]+/g) || [];
    const female = words.some((word) => /^(жен|дев|юниорк|юниорок|кадетк|кадеток|ветеранк|ж$)/.test(word));
    const male = words.some((word) => /^(муж|юнош|юниор(?!к|ок)|мальчик|м$)/.test(word));
    if ((male && female) || words.some((word) => /^(смешан|микст|mixed$)/.test(word))) return 3;
    if (male) return 0;
    return female ? 1 : 2;
  }

  function ageOrder(category) {
    const ages = Array.from(category.matchAll(/(?:^|[^\d])(\d{1,2})(?!\d)/g), (match) => Number(match[1]));
    return ages.length ? Math.max(...ages) : 100;
  }

  function compareCategories(left, right) {
    const leftAge = left.age_category || "";
    const rightAge = right.age_category || "";
    return Number(left.competition_format === "team") - Number(right.competition_format === "team")
      || categoryOrder(leftAge) - categoryOrder(rightAge)
      || compareText(left.weapon || "", right.weapon || "")
      || ageOrder(leftAge) - ageOrder(rightAge)
      || compareText(leftAge, rightAge);
  }

  function compareResultGroups(left, right) {
    const category = compareCategories(left.entries[0], right.entries[0]);
    if (category) return category;
    // Identically labelled sections can belong to separate records with their own links.
    const commonLength = Math.min(left.entries.length, right.entries.length);
    for (let index = 0; index < commonLength; index += 1) {
      const place = comparePlaces(left.entries[index], right.entries[index]);
      if (place) return place;
    }
    return left.entries.length - right.entries.length;
  }

  function createTopEightPreview(entries, topEight, query, matchesName, key, commonRegion) {
    const block = document.createElement("div");
    block.className = "result-top-eight-preview";
    const rows = document.createElement("div");
    rows.id = `result-preview-rows-${++previewId}`;
    const controls = document.createElement("div");
    controls.className = "result-preview-controls";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "result-preview-toggle";
    toggle.setAttribute("aria-controls", rows.id);
    let expanded = expandedRows.has(key);
    function render() {
      rows.replaceChildren(createPlaces(expanded ? entries : topEight, query, matchesName, commonRegion));
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = expanded ? "Свернуть до первых 8 мест" : "Показать все результаты";
    }
    toggle.addEventListener("click", () => {
      expanded = !expanded;
      if (expanded) expandedRows.add(key);
      else expandedRows.delete(key);
      render();
      rememberView();
    });
    render();
    controls.append(toggle);
    block.append(rows, controls);
    return block;
  }

  function createPlaces(entries, query, matchesName, commonRegion = "") {
    const list = document.createElement("ol");
    list.className = "result-places";
    const renderRows = (start) => list.replaceChildren(...entries.slice(start, start + pageSize).map((entry) => {
      const item = document.createElement("li");
      item.value = entry.place;
      const placeLabel = document.createElement("span");
      const place = numberValue(entry.place);
      placeLabel.className = "result-place";
      if (place >= 1 && place <= 3) placeLabel.classList.add("result-place-medal", `place-${place}`);
      placeLabel.textContent = `${entry.place}-е место`;
      const content = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = entry.participant_name || "Участник не указан";
      content.append(name);
      if (entry.participant_city && !commonRegion) {
        const city = document.createElement("span");
        city.className = "result-entry-city";
        if (regionsApi.isTomskOrigin(entry.participant_city)) city.classList.add("result-city-tomsk");
        city.textContent = entry.participant_city;
        content.append(city);
      }
      const members = entry.competition_format === "team" ? cleanTeamMembers(entry.team_members) : [];
      if (members.length > 0) {
        const details = document.createElement("details");
        details.className = "team-members";
        details.open = Boolean(query && members.some(matchesName));
        const summary = document.createElement("summary");
        summary.textContent = "Состав команды";
        const memberList = document.createElement("ul");
        members.forEach((member) => {
          const memberItem = document.createElement("li");
          memberItem.textContent = member;
          memberList.append(memberItem);
        });
        details.append(summary, memberList);
        content.append(details);
      }
      item.append(placeLabel, content);
      return item;
    }));
    renderRows(0);
    if (entries.length <= pageSize) return list;

    const block = document.createElement("div");
    const nav = document.createElement("div");
    nav.className = "result-pagination";
    const previous = document.createElement("button");
    const next = document.createElement("button");
    previous.type = next.type = "button";
    previous.textContent = "Назад";
    next.textContent = "Далее";
    const range = document.createElement("span");
    range.setAttribute("aria-live", "polite");
    let start = 0;
    function update() {
      previous.disabled = start === 0;
      next.disabled = start + pageSize >= entries.length;
      range.textContent = `${start + 1}–${Math.min(start + pageSize, entries.length)} из ${entries.length}`;
    }
    function turn(delta) {
      start += delta * pageSize;
      renderRows(start);
      update();
      // Keep the new first row in view and reachable for keyboard/screen-reader users.
      list.firstElementChild.tabIndex = -1;
      list.firstElementChild.focus();
    }
    previous.addEventListener("click", () => turn(-1));
    next.addEventListener("click", () => turn(1));
    update();
    nav.append(previous, range, next);
    block.append(list, nav);
    return block;
  }

  function createTournamentActions(items, event) {
    const actions = document.createElement("nav");
    actions.setAttribute("aria-label", "Материалы соревнования");
    actions.className = "result-actions";
    if (event?.id) {
      actions.append(createLink(publicationHref("event", event.id), "Карточка соревнований", false));
      const albums = event.albums || [];
      for (const album of albums) {
        const link = createLink(window.FFTO_PUBLICATIONS?.href("album", album.id) || `/gallery/#album-${encodeURIComponent(album.id)}`, "Фотоальбом", false);
        if (albums.length !== 1) link.firstChild.textContent = "Фотоальбом · " + album.title;
        else {
          const label = document.createElement("span");
          label.className = "result-album-caption";
          label.textContent = " · " + (album.title || "");
          link.insertBefore(label, link.lastChild);
          link.title = album.title || "";
        }
        actions.append(link);
      }
    }
    const news = new Map();
    const protocols = new Map();
    for (const item of items) {
      if (item.news?.id) news.set(item.news.id, item.news);
      if (isSafeHttpUrl(item.protocol_url)) {
        const url = new URL(item.protocol_url).href;
        if (!protocols.has(url)) protocols.set(url, []);
        protocols.get(url).push(item);
      }
    }
    for (const article of news.values()) {
      const label = news.size > 1 && article.title ? article.title : "Новость о соревновании";
      actions.append(createLink(publicationHref("news", article.id), label, false));
    }
    for (const [url, sources] of protocols) {
      const source = new URL(url);
      const isFfrCatalog = ["www.rusfencing.ru", "rusfencing.ru"].includes(source.hostname)
        && source.pathname === "/result.php";
      const label = isFfrCatalog ? "Протоколы в каталоге ФФР"
        : protocols.size === 1 ? "Официальный протокол" : `Протокол · ${protocolTitle(sources)}`;
      actions.append(createLink(url, label, true));
    }
    return actions;
  }

  function publicationHref(kind, id) {
    return window.FFTO_PUBLICATIONS?.href(kind, id)
      || `${kind === "news" ? "/news/" : "/calendar/event/"}?id=${encodeURIComponent(id)}`;
  }

  function protocolTitle(sources) {
    return [...new Set(sources.flatMap((item) => {
      const titles = item.entries.map(groupTitle);
      return titles.length ? titles : [item.title || formatFullDate(item.competition_date)];
    }))].join(" / ");
  }

  function createLink(href, label, external) {
    const link = document.createElement("a");
    link.className = "result-action";
    link.href = href;
    if (external) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    link.append(document.createTextNode(label));
    const arrow = document.createElement("span");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "→";
    link.append(arrow);
    return link;
  }

  function categoryFromEntries(entries) {
    if (!entries.length) {
      return "";
    }
    const parts = [entries[0].age_category, entries[0].weapon, formatLabel(entries[0].competition_format)].filter(Boolean);
    return parts.join(" · ");
  }

  function groupTitle(entry) {
    return [
      entry.weapon || "Оружие не указано",
      entry.age_category || "Возрастная категория не указана",
      formatLabel(entry.competition_format)
    ].join(" · ");
  }

  function formatLabel(value) {
    return value === "team" ? "Командные соревнования" : "Личные соревнования";
  }

  function formatFullDate(value) {
    if (!value) {
      return "Дата не указана";
    }
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }).format(date);
  }

  function formatDateRange(start, end) {
    if (!start || !end || start === end) return formatFullDate(start || end);
    const from = new Date(`${start}T00:00:00Z`);
    const to = new Date(`${end}T00:00:00Z`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return formatFullDate(start);
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
    }).formatRange(from, to);
  }

  function cleanTeamMembers(value) {
    return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
  }

  function isSafeHttpUrl(value) {
    if (!value) {
      return false;
    }
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch (error) {
      return false;
    }
  }

  function numberValue(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function uniqueSorted(values, descending) {
    return [...new Set(values)].sort((left, right) => (
      descending
        ? String(right).localeCompare(String(left), "ru")
        : String(left).localeCompare(String(right), "ru")
    ));
  }

  function resultCountText(value) {
    const lastTwo = value % 100;
    const last = value % 10;
    let ending = "соревнований";
    if (lastTwo < 11 || lastTwo > 14) {
      if (last === 1) {
        ending = "соревнование";
      } else if (last >= 2 && last <= 4) {
        ending = "соревнования";
      }
    }
    return `Найдено: ${value} ${ending}`;
  }

  function showFallbackNotice() {
    filters.hidden = true;
    activeFilters.hidden = true;
    container.replaceChildren();
    count.textContent = "Не удалось загрузить актуальные результаты. Обновите страницу позднее.";
  }
})();
