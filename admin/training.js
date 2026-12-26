(() => {
  "use strict";

  const api = window.SiteAdmin;
  const schedule = window.FFTOTraining;
  const root = document.querySelector('[data-admin-section="training"]');
  if (!root) return;

  const list = root.querySelector("[data-training-list]");
  const status = root.querySelector("[data-training-status]");
  const dialog = root.querySelector("#training-dialog");
  const form = root.querySelector("#training-form");
  const moveFields = root.querySelector("#training-move-fields");
  const reasonLabel = root.querySelector("#training-reason");
  const submit = root.querySelector("#training-submit");
  const error = root.querySelector("#training-error");
  const notice = root.querySelector("#training-notice");
  const dateInput = form.elements.date;
  const timeInput = form.elements.time;
  const reasonInput = form.elements.reason;
  const actions = {
    cancelled: ["Отменить тренировку", "Подтвердить отмену"],
    moved: ["Перенести тренировку", "Подтвердить перенос"],
    regular: ["Вернуть по расписанию", "Подтвердить возврат"]
  };
  const dayDialog = root.querySelector("#training-day-dialog");
  const dayForm = dayDialog.querySelector("form");
  const dayReason = dayForm.elements.reason;
  const dayPreview = dayForm.querySelector("[data-day-preview]");
  const daySubmit = dayForm.querySelector("[data-day-submit]");
  const dayMessage = dayForm.querySelector(".training-message");
  const dayError = dayForm.querySelector("[data-day-error]");
  let dayChange;
  let dayTrigger;
  let batchDays = new Map();
  let batchLessons = new Set();
  let request = 0;
  let busy = false;
  let selected;
  let action;
  let trigger;
  let moveGeneration=0, moveAllowed=true, moveTimer;
  const moveConflict=root.querySelector("#training-move-conflict");

  const { refresh, reset } = schedule.bindWeek(root, loadWeek);
  const multi = window.FFTOTrainingMulti?.setup({root,api,schedule,refresh,isBusy:()=>busy||dialog.open||dayDialog.open});
  api.registerSection("training", {
    activate() { multi?.resume();const picker=root.querySelector("[data-training-date]");return schedule.validDay(picker.value)?refresh():reset(); },
    discardChanges() { close(); closeDay(); multi?.close(); notice.hidden=true; },
    reset() {
      request++;
      close();
      closeDay();
      multi?.reset();
      notice.hidden = true;
      root.querySelector("[data-training-date]").value="";
      list.replaceChildren();
      status.textContent = "";
    }
  });
  root.querySelector("#training-refresh").addEventListener("click", refresh);

  async function loadWeek(week) {
    const client = api.getClient();
    if (!client || !api.getUser()) return;
    const token = ++request;
    list.replaceChildren();
    status.textContent = "Загружаем расписание…";
    try {
      const [slots, changes, batches] = await Promise.all([
        client.from("training_slots").select(schedule.columns.training_slots),
        client.from("training_exceptions").select(schedule.columns.training_exceptions).or(schedule.rangeFilter(week)),
        client.rpc("training_day_batches", { p_from: week, p_to: schedule.addDays(week, 6) })
      ]);
      if (token !== request) return;
      if (slots.error || changes.error) throw slots.error || changes.error;
      const activeBatches = batches.error ? [] : batches.data;
      batchDays = new Map(activeBatches.map((item) => [item.day, item.restorable]));
      batchLessons = new Set(activeBatches.flatMap((item) =>
        item.members.map((lesson) => lesson.slot_id + "|" + lesson.original_date)));
      schedule.showWeek(list, week, slots.data, changes.data, addActions, batches.error ? undefined : addDayActions);
      status.textContent = batches.error ? "Групповые действия временно недоступны." : "";
    } catch {
      if (token !== request) return;
      status.textContent = "Не удалось загрузить расписание. Проверьте подключение и наличие миграции тренировок.";
    }
  }

  function addActions(row, lesson, day) {
    if (schedule.timestamp(lesson.date, lesson.time) <= Date.now()) {
      row.append(schedule.element("small","Занятие уже началось — изменения недоступны.","training-day-note"));return;
    }
    if(lesson.day!==day && lesson.status!=="moved") return;
    if (lesson.status === "cancelled" && batchLessons.has(lesson.slot.id + "|" + lesson.day)) return;
    const group = schedule.element("div", "", "training-actions");
    const types = lesson.status === "regular" ? ["cancelled", "moved"]
      : lesson.status === "moved" ? ["cancelled", "moved", "regular"] : ["moved", "regular"];
    for (const type of types) {
      const label = type === "moved" ? (lesson.status === "moved" ? "Изменить перенос" : "Перенести")
        : type === "cancelled" ? "Отменить" : actions[type][0];
      const button = schedule.element("button", label, "button button-secondary button-small");
      button.type = "button";
      button.addEventListener("click", () => open(lesson, type, button));
      group.append(button);
    }
    row.append(group);
  }

  function addDayActions(card, day, lessons) {
    const restore = batchDays.get(day);
    if (batchDays.has(day) && !restore) {card.append(schedule.element("p","Срок группового восстановления истёк.","training-day-note"));return;}
    const future = lessons.some((lesson) => lesson.date === day && lesson.status !== "cancelled"
      && schedule.timestamp(lesson.date, lesson.time) > Date.now());
    if (!restore && !future) return;
    const label = restore ? "Восстановить все тренировки" : "Отменить все тренировки";
    const group = schedule.element("div", "", "training-actions training-day-actions");
    const button = schedule.element("button", label, "button button-secondary button-small");
    button.type = "button";
    button.addEventListener("click", () => openDay(day, restore, button));
    group.append(button);
    card.append(group);
    multi?.addChoice(card,day,restore?"restore":"cancel");
  }

  function invalidateDayPreview() {
    dayChange.expected = null;
    dayMessage.parentElement.hidden = true;
    daySubmit.disabled = true;
    dayError.textContent = "";
  }

  function openDay(day, restore, button) {
    if (busy || dialog.open || dayDialog.open || multi?.isOpen()) return;
    dayTrigger = button;
    dayChange = { day, action: restore ? "restore" : "cancel", request: crypto.randomUUID() };
    dayForm.reset();
    dayForm.querySelector("#training-day-title").textContent = button.textContent;
    dayForm.querySelector("#training-day-date").textContent = schedule.dayLabel(day);
    dayReason.parentElement.hidden = dayReason.disabled = restore;
    dayReason.required = false;
    daySubmit.textContent = restore ? "Подтвердить восстановление" : "Подтвердить отмену";
    dayPreview.disabled = false;
    invalidateDayPreview();
    dayDialog.showModal();
    if (restore) previewDay();
  }

  function closeDay() {
    if (dayDialog.open && !busy) dayDialog.close();
  }

  function dayArguments() {
    return { p_day: dayChange.day, p_action: dayChange.action,
      p_reason: dayChange.action === "cancel" ? dayReason.value.trim() : null };
  }

  function setDayBusy(value) {
    busy = value;
    api.setSectionBusy("training", value);
    dayReason.disabled = value || dayChange.action === "restore";
    dayPreview.disabled = value;
    daySubmit.disabled = value || !dayChange.expected;
    dayForm.querySelector("[data-day-close]").disabled = value;
  }

  async function previewDay() {
    const client = api.getClient();
    if (busy || !client || !api.getUser() || !dayForm.reportValidity()) return;
    invalidateDayPreview();
    const args = dayArguments();
    setDayBusy(true);
    try {
      const { data, error: failure } = await client.rpc("training_day_change", args);
      if (failure) throw failure;
      if (!data?.expected || !data.message) throw new Error("Не удалось получить предпросмотр.");
      dayChange.expected = data.expected;
      dayForm.querySelector("[data-day-coverage]").textContent=Number.isInteger(data.notice_count)?`Занятий: ${data.count}. Уведомлений к постановке в очередь: ${data.notice_count}. Уже начались: ${data.skipped_started||0}; уже отменены: ${data.skipped_cancelled||0}; перенесены на другую дату: ${data.skipped_moved_out||0}.`:"";
      dayMessage.textContent = data.message;
      dayMessage.parentElement.hidden = false;
    } catch (failure) {
      dayError.textContent = failure.message || "Не удалось получить предпросмотр.";
    } finally {
      setDayBusy(false);
    }
  }

  dayReason.addEventListener("input", invalidateDayPreview);
  dayPreview.addEventListener("click", previewDay);
  dayForm.querySelector("[data-day-close]").addEventListener("click", closeDay);
  dayDialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  dayDialog.addEventListener("close", () => { if (dayTrigger?.isConnected) dayTrigger.focus(); });
  dayForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const client = api.getClient();
    if (busy || !client || !api.getUser() || !dayChange?.expected || !dayDialog.open) return;
    const args = { ...dayArguments(), p_expected: dayChange.expected, p_request: dayChange.request };
    setDayBusy(true);
    dayError.textContent = "";
    try {
      const { data, error: failure } = await client.rpc("training_day_change", args);
      if (failure) throw failure;
      if (!data?.saved) throw new Error("Сохранение не подтверждено.");
      dayDialog.close();
      await refresh();
      api.showMessage(data.repeated ? "Изменение уже сохранено." : data.queued
        ? "Расписание сохранено. Одно уведомление поставлено в очередь MAX."
        : "Расписание сохранено. Новое уведомление в MAX не поставлено.", "success");
      root.querySelector("[data-training-date]").focus();
    } catch (failure) {
      const stale = ["40001", "22023"].includes(failure.code);
      if (stale) invalidateDayPreview();
      dayError.textContent = failure.message || "Сохранение не подтверждено. Повторите этот же запрос.";
    } finally {
      setDayBusy(false);
    }
  });

  function open(lesson, type, button) {
    if(busy || dayDialog.open || multi?.isOpen()) return;
    selected = lesson;
    action = type;
    trigger = button;
    form.reset();
    error.textContent = "";
    root.querySelector("#training-dialog-title").textContent = actions[type][0];
    root.querySelector("#training-original").textContent = "Исходное занятие: " + schedule.dayLabel(lesson.day) + ", " + lesson.start + "–" + lesson.end;
    const state = { regular: "По расписанию", cancelled: "Отменена", moved: "Перенесена" }[lesson.status];
    root.querySelector("#training-current").textContent = "Статус: " + state + (lesson.status === "moved"
      ? " · " + schedule.dayLabel(lesson.date) + ", " + schedule.timeRange(lesson) : "");
    submit.textContent = actions[type][1];
    moveFields.hidden = type !== "moved";
    dateInput.disabled = timeInput.disabled = type !== "moved";
    reasonLabel.hidden = type === "regular";
    dateInput.min = schedule.today();
    dateInput.value = lesson.date;
    timeInput.value = lesson.time;
    reasonInput.value = type === "moved" && lesson.status === "moved" ? lesson.reason : "";
    dialog.querySelector(".training-copy-status").textContent = "";
    updatePreview();
    dialog.showModal();
    checkMove();
  }

  function close() {
    if (dialog.open && !busy) dialog.close();
  }

  function draft() {
    return {
      date: action === "moved" ? dateInput.value : selected.date,
      time: action === "moved" ? timeInput.value : selected.time,
      reason: action === "regular" ? "" : reasonInput.value.trim()
    };
  }

  function updatePreview() {
    const change = draft();
    const valid = schedule.validDay(change.date) && schedule.validTime(change.time);
    const preview = dialog.querySelector(".training-message");
    dialog.querySelector("[data-copy]").disabled = !valid;
    if (!valid) {
      preview.textContent = "Укажите новую дату и время.";
      return;
    }
    const period = (date, time) => schedule.notificationDay(date) + ", "
      + schedule.timeRange({ ...selected, date, time }, schedule.notificationDay);
    const before = period(selected.date, selected.time);
    let lines;
    if (action === "moved") {
      lines = ["🔄 Тренировка перенесена", "Было: " + before, "Стало: " + period(change.date, change.time)];
    } else if (action === "cancelled") {
      lines = ["❌ Тренировка отменена", "Занятие: " + before];
    } else {
      lines = ["↩️ Тренировка снова по расписанию", "По расписанию: " + period(selected.day, selected.start)];
    }
    const reason = schedule.notificationReason(change.reason);
    if (reason) lines.push("Причина: " + reason);
    lines.push("Расписание: https://fencing-tomsk.ru/training/");
    preview.textContent = lines.join("\n");
  }

  function checkMove() {
    const version=++moveGeneration;clearTimeout(moveTimer);
    if(action!=="moved"&&action!=="regular"){moveAllowed=true;moveConflict.hidden=true;submit.disabled=busy;return;}
    const target=action==="regular"?{date:selected.day,time:selected.start}:draft();
    moveAllowed=false;submit.disabled=true;moveConflict.hidden=false;
    if(!schedule.validDay(target.date)||!schedule.validTime(target.time)||schedule.timestamp(target.date,target.time)<=Date.now()){
      moveConflict.textContent="Укажите будущее время.";return;
    }
    moveConflict.textContent="Проверяем пересечения…";
    moveTimer=setTimeout(async()=>{
      try{
        const start=schedule.addDays(target.date,-1),end=schedule.addDays(target.date,1);
        const r=await api.getClient().from("training_exceptions").select(schedule.columns.training_exceptions).or(schedule.rangeFilter(start,end));
        if(r.error)throw r.error;if(version!==moveGeneration||!dialog.open)return;
        const targetStart=schedule.timestamp(target.date,target.time),duration=schedule.timestamp(selected.day,selected.end)-schedule.timestamp(selected.day,selected.start);
        const conflict=[start,target.date,end].flatMap(day=>schedule.occurrences([selected.slot],r.data||[],day)).some(lesson=>lesson.day!==selected.day&&lesson.status!=="cancelled"&&schedule.timestamp(lesson.date,lesson.time)<targetStart+duration&&schedule.timestamp(lesson.date,lesson.time)+duration>targetStart);
        moveAllowed=!conflict;submit.disabled=busy||!moveAllowed;moveConflict.textContent=conflict?"Пересечение с другим занятием этого же слота. Выберите другое время.":"Пересечений с этим слотом не найдено. Сервер повторно проверит версию при сохранении.";
      }catch{if(version===moveGeneration){moveConflict.textContent="Не удалось проверить пересечения. Измените время или обновите расписание.";moveAllowed=false;submit.disabled=true;}}
    },150);
  }
  form.addEventListener("input", () => {
    error.textContent = "";
    updatePreview();
    checkMove();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const client = api.getClient();
    if (!client || !api.getUser() || busy || !dialog.open || !moveAllowed) return;
    const change = draft();
    if (action === "moved" && (!schedule.validDay(change.date) || !schedule.validTime(change.time)
      || schedule.timestamp(change.date, change.time) <= Date.now())) {
      error.textContent = "Укажите корректные дату и время в будущем.";
      return;
    }
    const message = dialog.querySelector(".training-message").textContent;
    busy = submit.disabled = true;
    dateInput.disabled = timeInput.disabled = reasonInput.disabled = true;
    api.setSectionBusy("training", true);
    error.textContent = "";
    try {
      const result = await client.rpc("change_training", {
        p_slot_id: selected.slot.id,
        p_original_date: selected.day,
        p_status: action,
        p_revision: selected.revision,
        p_moved_date: action === "moved" ? change.date : null,
        p_moved_time: action === "moved" ? change.time + ":00" : null,
        p_reason: change.reason || null
      });
      if (result.error) throw result.error;
      notice.querySelector(".training-message").textContent = message;
      notice.querySelector(".training-copy-status").textContent = "";
      notice.hidden = false;
      dialog.close();
      refresh();
      root.querySelector("[data-training-date]").focus();
    } catch (failure) {
      error.textContent = ["22023", "40001", "42501"].includes(failure.code)
        ? failure.message : "Не удалось подтвердить сохранение. Обновите список перед повторной попыткой.";
    } finally {
      busy = submit.disabled = reasonInput.disabled = false;
      dateInput.disabled = timeInput.disabled = action !== "moved";
      api.setSectionBusy("training", false);
    }
  });
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => { moveGeneration++;clearTimeout(moveTimer);if (trigger?.isConnected) trigger.focus(); });
  form.querySelector("[data-close]").addEventListener("click", close);

  for (const container of [dialog, notice]) {
    container.querySelector("[data-copy]").addEventListener("click", async () => {
      const message = container.querySelector(".training-message");
      const feedback = container.querySelector(".training-copy-status");
      try {
        await navigator.clipboard.writeText(message.textContent);
        feedback.textContent = "Текст скопирован.";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(message);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        feedback.textContent = "Текст выделен. Нажмите «Копировать».";
      }
    });
  }
})();
