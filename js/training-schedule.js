(() => {
  "use strict";

  const zone = "Asia/Tomsk";
  const timestamp = (day, time) => Date.parse(day + "T" + time + ":00+07:00");
  const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
  const labelFormat = new Intl.DateTimeFormat("ru-RU", {
    timeZone: zone, weekday: "long", day: "numeric", month: "long"
  });
  const notificationWeekday = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, weekday: "long" });
  const notificationDate = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, day: "numeric", month: "long" });
  const notificationDay = day => {
    const noon = timestamp(day, "12:00");
    const weekday = notificationWeekday.format(noon);
    return weekday.charAt(0).toUpperCase() + weekday.slice(1) + ", " + notificationDate.format(noon);
  };
  const today = () => dayFormat.format(new Date());
  const dayLabel = (day) => labelFormat.format(timestamp(day, "12:00"));
  const addDays = (day, count) => new Date(Date.parse(day + "T12:00:00Z") + count * 86400000).toISOString().slice(0, 10);
  const dayOfWeek = (day) => new Date(day + "T12:00:00Z").getUTCDay() || 7;
  const weekStart = (day) => addDays(day, 1 - dayOfWeek(day));
  const weekFormat = new Intl.DateTimeFormat("ru-RU", {
    timeZone: zone, day: "numeric", month: "long", year: "numeric"
  });
  const validDay = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(timestamp(day, "12:00"))
    && dayFormat.format(timestamp(day, "12:00")) === day;
  const validTime = (time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const notificationReason = reason => (reason || "").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
  const weekdays = [1, 2, 3, 4, 5];
  // Approved regular hours shown with a warning while live updates are unavailable.
  const regularSlots = [
    { id: "morning-1", weekdays, starts_at: "08:00", ends_at: "09:15" },
    { id: "morning-2", weekdays, starts_at: "09:00", ends_at: "10:30" },
    { id: "afternoon", weekdays, starts_at: "15:00", ends_at: "16:30" },
    { id: "monday-evening", weekdays: [1], starts_at: "16:30", ends_at: "18:30" },
    { id: "evening", weekdays: [2, 3, 4, 5], starts_at: "17:00", ends_at: "19:00" }
  ];
  const columns = {
    training_slots: "id,weekdays,starts_at,ends_at",
    training_exceptions: "slot_id,original_date,status,moved_date,moved_time,reason,revision"
  };

  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  function occurrence(slot, day, change) {
    const start = slot.starts_at.slice(0, 5);
    return {
      slot, day, start, end: slot.ends_at.slice(0, 5),
      date: change?.moved_date || day, time: change?.moved_time?.slice(0, 5) || start,
      status: change?.status || "regular", revision: change?.revision || 0, reason: change?.reason || ""
    };
  }

  function timeRange(lesson, formatNextDay) {
    const duration = timestamp(lesson.day, lesson.end) - timestamp(lesson.day, lesson.start);
    const end = timestamp(lesson.date, lesson.time) + duration;
    const endTime = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(end);
    const endDay = dayFormat.format(end);
    if (endDay === lesson.date) return lesson.time + "–" + endTime;
    return lesson.time + "–" + (formatNextDay ? formatNextDay(endDay) + ", " + endTime : endTime + " (+1 день)");
  }

  function occurrences(slots, changes, day) {
    const items = [];
    for (const slot of slots) {
      const matching = changes.filter(change => change.slot_id === slot.id);
      if (slot.weekdays.includes(dayOfWeek(day))) {
        items.push(occurrence(slot, day, matching.find(change => change.original_date === day)));
      }
      for (const change of matching) {
        if (change.moved_date === day && change.original_date !== day) {
          items.push(occurrence(slot, change.original_date, change));
        }
      }
    }
    return items.sort((left, right) => (left.day === day ? left.start : left.time)
      .localeCompare(right.day === day ? right.start : right.time));
  }

  function showWeek(list, week, slots, changes, addActions, addDayActions) {
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = addDays(week, index);
      const card = element("section", "", "training-day");
      card.append(element("h3", dayLabel(day)));
      if (index === 5) card.append(element("p", "Выходной по расписанию.", "training-day-note"));
      if (index === 6) card.append(element("p", "Боевая практика. Время уточняется отдельно.", "training-day-note"));
      const lessons = occurrences(slots, changes, day);
      for (const lesson of lessons) {
        const row = element("div", "", "training-entry");
        const wasRescheduled = lesson.date !== lesson.day || lesson.time !== lesson.start;
        const label = {
          regular: "",
          cancelled: wasRescheduled ? "Отменена после переноса" : "Отменена",
          moved: "Перенесена"
        }[lesson.status];
        row.append(element("strong", lesson.date === day ? timeRange(lesson) : lesson.start + "–" + lesson.end));
        if (label) row.append(element("span", label, "training-state training-state-" + lesson.status));
        if (wasRescheduled) {
          const cancelled = lesson.status === "cancelled";
          row.append(element("p", (cancelled ? "Изначально: " : "Было: ") + dayLabel(lesson.day) + ", " + lesson.start + "–" + lesson.end));
          row.append(element("p", (cancelled ? "Отменено: " : "Стало: ") + dayLabel(lesson.date) + ", " + timeRange(lesson)));
        }
        if (lesson.reason) row.append(element("p", lesson.reason));
        if (addActions && lesson.day === day && timestamp(lesson.date, lesson.time) > Date.now()) addActions(row, lesson);
        card.append(row);
      }
      if (addDayActions) addDayActions(card, day, lessons);
      return card;
    });
    list.replaceChildren(...days);
  }

  function rangeFilter(start, end = addDays(start, 6)) {
    return "and(original_date.gte." + start + ",original_date.lte." + end + "),"
      + "and(moved_date.gte." + start + ",moved_date.lte." + end + ")";
  }

  async function publicRead(table, extra = {}) {
    const config = window.SUPABASE_CONFIG;
    const url = new URL("/rest/v1/" + table, config.url);
    url.search = new URLSearchParams({ select: columns[table], ...extra });
    const response = await fetch(url, { headers: { apikey: config.anonKey }, cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Получен некорректный ответ.");
    return rows;
  }

  function bindWeek(root, loadWeek) {
    const picker = root.querySelector("[data-training-date]");
    const range = root.querySelector("[data-training-week-range]");
    const update = () => {
      if (!validDay(picker.value)) return;
      const week = weekStart(picker.value);
      if (range) {
        range.textContent = weekFormat.formatRange(timestamp(week, "12:00"), timestamp(addDays(week, 6), "12:00"));
      }
      return loadWeek(week);
    };
    const reset = () => {
      picker.value = today();
      const url = new URL(location.href);
      if (url.searchParams.has("date")) {
        url.searchParams.delete("date");
        history.replaceState(history.state, "", url);
      }
      return update();
    };
    root.querySelector("[data-training-today]").addEventListener("click", reset);
    picker.addEventListener("change", update);
    for (const button of root.querySelectorAll("[data-training-step]")) {
      button.addEventListener("click", () => {
        picker.value = addDays(validDay(picker.value) ? picker.value : today(), Number(button.dataset.trainingStep));
        update();
      });
    }
    return { refresh: update, reset };
  }

  window.FFTOTraining = { regularSlots, columns, today, dayLabel, addDays, timestamp, validDay, validTime,
    showWeek, element, timeRange, rangeFilter, bindWeek, notificationDay, notificationReason };

  const root = document.querySelector("[data-training-public]");
  if (!root) return;
  const regular = root.querySelector("[data-training-regular]");
  const regularStatus = root.querySelector("[data-training-regular-status]");
  const list = root.querySelector("[data-training-list]");
  const status = root.querySelector("[data-training-status]");
  const picker = root.querySelector("[data-training-date]");
  const range = root.querySelector("[data-training-range]");
  const upcoming = root.querySelector("[data-training-upcoming]");
  const todayButton = root.querySelector("[data-training-today]");
  const title = root.querySelector("[data-training-title]");
  const summary = root.querySelector("[data-training-summary]");
  const changesLabel = root.querySelector("[data-training-changes-label]");
  const shortDate = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, day: "numeric", month: "short" });
  const periods = {
    "morning-1": "Утро", "morning-2": "Утро", afternoon: "День",
    "monday-evening": "Вечер", evening: "Вечер"
  };
  const shortDays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

  function showRegular(slots) {
    const groups = new Map();
    const ordered = [...slots].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    for (const slot of ordered) {
      const days = [...slot.weekdays].sort((a, b) => a - b);
      const key = days.join(",");
      const label = { "1,2,3,4,5": "Пн–пт", "2,3,4,5": "Вт–пт", 1: "Понедельник" }[key]
        || days.map(day => shortDays[day - 1]).join(", ");
      const period = periods[slot.id];
      const groupKey = (period || "") + ":" + key;
      if (!groups.has(groupKey)) groups.set(groupKey, { title: period || label, days: period ? label : "", times: [] });
      groups.get(groupKey).times.push(slot.starts_at.slice(0, 5) + "–" + slot.ends_at.slice(0, 5));
    }

    const rows = [];
    for (const group of groups.values()) {
      const row = element("div", "", "training-regular-row");
      const term = element("dt", group.title);
      if (group.days) term.append(element("span", group.days, "training-regular-days"));
      const hours = element("dd", "", "training-regular-hours");
      for (const time of group.times) hours.append(element("span", time));
      row.append(term, hours);
      rows.push(row);
    }
    for (const [day, note, detail] of [
      ...(!slots.some(slot => slot.weekdays.includes(6)) ? [["Суббота", "Выходной"]] : []),
      ["Воскресенье", "Боевая практика", "Время уточняется"]
    ]) {
      const row = element("div", "", "training-regular-row training-weekend");
      const description = element("dd", note);
      if (detail) description.append(element("span", detail));
      row.append(element("dt", day), description);
      rows.push(row);
    }
    regular.replaceChildren(...rows);
  }

  function showToday(day, slots, changes) {
    // Includes incoming rescheduled slots, excludes cancelled and outgoing ones.
    // These are hall intervals, not a confirmation for any particular group.
    const all = occurrences(slots, changes, day);
    const times = all.filter(item => item.date === day && item.status !== "cancelled")
      .sort((a, b) => a.time.localeCompare(b.time)).map(item => timeRange(item));
    if (!times.length && all.length && dayOfWeek(day) !== 7) return; // the changes list explains the affected times
    const heading = element("h3", "Часы зала сегодня");
    const content = element("div", "", "training-today-hours");
    for (const time of [...new Set(times)]) content.append(element("span", time));
    if (dayOfWeek(day) === 7) content.append(element("p", "Боевая практика: время уточните у тренера."));
    else if (!times.length) content.append(element("p", dayOfWeek(day) === 6
      ? "Суббота: выходной по обычному расписанию." : "Часы на этот день не указаны. Уточните у тренера."));
    summary.replaceChildren(heading, content);
    if (times.length) summary.append(element("p", "По опубликованному расписанию, с учётом переносов. Время вашей группы уточните у тренера."));
    summary.hidden = false;
  }

  function showChanges(start, end, mode, slots, changes) {
    const isUpcoming = mode === "upcoming";
    const byId = new Map(slots.map(slot => [slot.id, slot]));
    const now = Date.now();
    const inPeriod = (day, time) => day >= start && day <= end
      && (!isUpcoming || timestamp(day, time) >= now);
    const lessons = [];
    for (const change of changes) {
      const slot = byId.get(change.slot_id);
      if (!slot || !["cancelled", "moved"].includes(change.status)) continue;
      const lesson = occurrence(slot, change.original_date, change);
      const originalInPeriod = inPeriod(lesson.day, lesson.start);
      const destinationInPeriod = inPeriod(lesson.date, lesson.time);
      if (!originalInPeriod && !destinationInPeriod) continue;
      // A move affects both time slots. Show it once, under its original date
      // when that slot is in view. A cancellation belongs to the cancelled time.
      const useOriginal = originalInPeriod && (lesson.status === "moved" || !destinationInPeriod);
      const day = useOriginal ? lesson.day : lesson.date;
      const time = useOriginal ? lesson.start : lesson.time;
      lessons.push({ lesson, day, time });
    }
    lessons.sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time));

    let previousDay;
    let entries;
    let fullCancellation;
    for (const { lesson, day } of lessons) {
      if (day !== previousDay) {
        const group = element("li", "", "training-change-group");
        entries = element("ul", "", "training-change-entries");
        group.append(element("h3", dayLabel(day)), entries);
        list.append(group);
        previousDay = day;
        const dayLessons = occurrences(slots, changes, day);
        const reason = notificationReason(lesson.reason);
        fullCancellation = dayOfWeek(day) !== 7 && dayLessons.length > 0 && dayLessons.every(item => item.date === day
          && item.status === "cancelled" && notificationReason(item.reason) === reason);
        if (fullCancellation) {
          const row = element("li", "", "training-change training-change-cancelled training-change-all");
          row.append(element("strong", "Все тренировки отменены", "training-change-label"));
          if (reason) row.append(element("p", "Причина: " + reason, "training-change-note"));
          entries.append(row);
        }
      }
      if (fullCancellation) continue;
      const cancelled = lesson.status === "cancelled";
      const rescheduled = lesson.date !== lesson.day || lesson.time !== lesson.start;
      const row = element("li", "", "training-change training-change-" + lesson.status);
      row.append(element("strong", cancelled ? "Отмена" : "Перенос", "training-change-label"));
      const details = element("div", "", "training-change-details");
      const times = element("div", "", "training-change-times");
      const showTime = (tag, date, hours) => {
        const time = element(tag);
        if (date !== day) {
          const format = date.slice(0, 4) === day.slice(0, 4) ? shortDate : weekFormat;
          time.append(format.format(timestamp(date, "12:00")) + ", ");
        }
        time.append(element("span", hours, "training-change-hours"));
        return time;
      };
      const originalHours = lesson.start + "–" + lesson.end;
      if (!cancelled) {
        times.append(showTime("s", lesson.day, originalHours), element("span", "→", "training-change-arrow"));
      }
      times.append(showTime("strong", lesson.date, timeRange(lesson)));
      details.append(times);
      if (cancelled && rescheduled) {
        const note = element("p", "После переноса с ", "training-change-note");
        note.append(showTime("span", lesson.day, originalHours));
        details.append(note);
      }
      if (lesson.reason) details.append(element("p", lesson.reason, "training-change-note"));
      row.append(details);
      entries.append(row);
    }
    changesLabel.hidden = mode !== "today" || lessons.length === 0;
    const empty = mode === "today" ? "На сегодня изменений не опубликовано." : isUpcoming ? "На ближайшие 14 дней изменений нет." : "На этой неделе изменений нет.";
    const allCancelled = mode === "today" && lessons.length && occurrences(slots, changes, start).length > 0
      && occurrences(slots, changes, start).every(item => item.date === start && item.status === "cancelled");
    status.dataset.state = lessons.length ? (allCancelled ? "cancelled" : "changed") : "normal";
    status.textContent = allCancelled ? "Отменены все занятия на сегодня."
      : lessons.length ? (mode === "today" ? "На сегодня опубликованы изменения." : "В выбранный период опубликованы изменения.") : empty;
  }

  let request = 0;
  let slotsRequest;
  let dateAtLoad;
  async function refresh() {
    dateAtLoad = today();
    const start = mode === "week" ? weekStart(selectedDay) : dateAtLoad;
    const end = addDays(start, { today: 0, week: 6, upcoming: 13 }[mode]);
    const token = ++request;
    picker.value = mode === "week" ? selectedDay : start;
    upcoming.setAttribute("aria-pressed", String(mode === "upcoming"));
    todayButton.setAttribute("aria-pressed", String(mode === "today"));
    title.textContent = mode === "today" ? "Сегодня в зале" : "Изменения в расписании";
    summary.hidden = true;
    changesLabel.hidden = true;
    range.textContent = mode === "today" ? notificationDay(start) + " · Томск"
      : (mode === "upcoming" ? "Ближайшие 14 дней · " : "Неделя · ") +
        weekFormat.formatRange(timestamp(start, "12:00"), timestamp(end, "12:00"));
    status.dataset.state = "loading";
    status.textContent = "Загружаем изменения…";
    list.replaceChildren();
    const currentSlotsRequest = slotsRequest ||= publicRead("training_slots").then(slots => {
      if (!slots.length || !slots.every(slot => slot.id && Array.isArray(slot.weekdays)
        && slot.weekdays.length && slot.weekdays.every(day => Number.isInteger(day) && day >= 1 && day <= 7)
        && validTime((slot.starts_at || "").slice(0, 5)) && validTime((slot.ends_at || "").slice(0, 5)))) {
        throw new Error("Нет проверяемого расписания.");
      }
      return slots;
    });
    const slotsForPeriod = currentSlotsRequest.then(slots => {
      if (token === request) {
        showRegular(slots);
        regularStatus.textContent = "";
      }
      return slots;
    }).catch(error => {
      if (slotsRequest === currentSlotsRequest) slotsRequest = null;
      if (token === request) {
        showRegular(regularSlots);
        regularStatus.textContent = "Показано сохранённое расписание. Обновление временно недоступно.";
      }
      throw error;
    });
    try {
      const [slots, changes] = await Promise.all([
        slotsForPeriod,
        publicRead("training_exceptions", { or: "(" + rangeFilter(start, end) + ")" })
      ]);
      if (token !== request) return;
      // An unknown slot/type cannot be presented as an absence of changes.
      if (changes.some(change => !slots.some(slot => slot.id === change.slot_id)
        || !validDay(change.original_date) || !["regular", "cancelled", "moved"].includes(change.status)
        || (change.moved_date && !validDay(change.moved_date))
        || (change.moved_time && !validTime(change.moved_time.slice(0, 5)))
        || (change.status === "moved" && (!change.moved_date || !change.moved_time)))) {
        throw new Error("Неизвестное изменение расписания.");
      }
      if (mode === "today") showToday(start, slots, changes);
      showChanges(start, end, mode, slots, changes);
    } catch {
      if (token !== request) return;
      status.dataset.state = "error";
      status.textContent = "Расписание не подтверждено: не удалось проверить изменения. Нажмите «Обновить» или позвоните в федерацию.";
    }
  }

  function selectPeriod(period, day = null) {
    const url = new URL(location.href);
    if (period === "week") url.searchParams.set("date", day);
    else url.searchParams.delete("date");
    history.replaceState(history.state, "", url);
    mode = period;
    selectedDay = day;
    refresh();
  }

  picker.addEventListener("change", () => {
    if (validDay(picker.value)) selectPeriod("week", picker.value);
  });
  todayButton.addEventListener("click", () => selectPeriod("today"));
  root.querySelector("[data-training-refresh]").addEventListener("click", () => {
    slotsRequest = null;
    refresh();
  });
  upcoming.addEventListener("click", () => selectPeriod("upcoming"));
  root.querySelectorAll("[data-training-step]").forEach(button => {
    button.addEventListener("click", () => {
      const from = validDay(picker.value) ? picker.value : today();
      selectPeriod("week", addDays(from, Number(button.dataset.trainingStep)));
    });
  });
  const requestedDay = new URLSearchParams(location.search).get("date");
  let selectedDay = validDay(requestedDay) ? requestedDay : null;
  let mode = selectedDay ? "week" : "today";
  const checkDate = () => {
    if (!document.hidden && mode !== "week" && today() !== dateAtLoad) refresh();
  };
  document.addEventListener("visibilitychange", checkDate);
  window.addEventListener("focus", checkDate);
  // One wake-up at local midnight, not repeated polling of the backend.
  function watchMidnight() {
    const midnight = timestamp(addDays(today(), 1), "00:00");
    window.setTimeout(() => { checkDate(); watchMidnight(); }, Math.max(1000, midnight - Date.now() + 100));
  }
  watchMidnight();
  refresh();
})();
