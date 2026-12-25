/* Local-only preview; no network calls or database writes. */
(function () {
  "use strict";
  const pageSize = 10;
  const get = id => document.getElementById(id);
  const originKey = s => String(s || "").normalize("NFC").trim().toLocaleLowerCase("ru").replace(/\s+/gu, " ");
  const isTomsk = s => {
    const key = originKey(s);
    return key === "томская область" || /^(?:г\.\s*|г\s+|город\s+)?томск$/u.test(key);
  };

  function pager(target, page, total, size, change) {
    target.replaceChildren();
    target.hidden = total <= size;
    if (target.hidden) return;
    function button(label, index, disabled) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "button button-secondary button-small";
      b.textContent = label;
      b.disabled = disabled;
      b.addEventListener("click", () => change(index));
      return b;
    }
    const label = document.createElement("span");
    label.textContent = `${page * size + 1}–${Math.min(total, (page + 1) * size)} из ${total}`;
    target.append(button("Назад", page - 1, page === 0), label,
      button("Далее", page + 1, (page + 1) * size >= total));
  }

  function setup({entries, scope, append, onChange=()=>{}}) {
    const file = get("results-import-file"), output = get("results-import-output");
    const apply = get("results-import-apply"), cancel = get("results-import-cancel");
    let ticket = 0, matrix = null, page = 0, pending = false, fileName="",pdfSelected=false;
    const pdfFields=get("results-import-pdf-fields"),pdfText=get("results-import-pdf-text"),pdfApproval=get("results-import-pdf-approval");
    function clear(notify=false) {
      ticket++; matrix = null; pending = false; page = 0; fileName="";
      file.value = "";pdfSelected=false;if(pdfFields)pdfFields.hidden=true;if(pdfText)pdfText.value="";if(pdfApproval)pdfApproval.checked=false; apply.hidden = cancel.hidden = true; output.replaceChildren();
      if(notify)onChange();
    }
    function compute() {
      const result = window.FFTOResultImport.preview(matrix, entries());
      const errors = [...result.errors];
      if (!scope()) errors.push("Сначала укажите, кто проводит соревнование.");
      if (result.rows.length + entries().length > 1000) errors.push("В одном протоколе допускается до 1000 строк.");
      return { rows: result.rows, errors };
    }
    function render() {
      if (!matrix) return;
      const {rows, errors} = compute();
      apply.hidden = errors.length > 0 || !rows.length;
      cancel.hidden = false;
      const title = document.createElement("p");
      title.textContent = errors.length ? `Ошибок: ${errors.length}. Ничего не добавлено.`
        : `Готово к добавлению: ${rows.length}. При публикации будут видны: ${scope() === "away" ? rows.filter(r=>isTomsk(r.participant_city)).length : rows.length}. В базе пока ничего не изменено.`;
      const data = errors.length ? errors : rows;
      page = Math.max(0, Math.min(page, Math.ceil(data.length / pageSize) - 1));
      const list = document.createElement("ul");
      for (const row of data.slice(page * pageSize, (page + 1) * pageSize)) {
        const li = document.createElement("li");
        li.textContent = errors.length ? row : [
          row.place + "-е место", row.participant_name, row.participant_city, row.weapon, row.age_category,
          row.competition_format === "team" ? "командные" : "личные",
          ...(row.team_members || []),
          scope() === "away" && !isTomsk(row.participant_city) ? "только для администратора" : ""
        ].filter(Boolean).join(" · ");
        list.append(li);
      }
      const nav = document.createElement("div"); nav.className = "results-editor-nav";
      pager(nav, page, data.length, pageSize, next => {page = next; render();});
      output.replaceChildren(title, list, nav);
    }
    file.addEventListener("change", async () => {
      const selected = file.files[0], generation = ++ticket;
      page = 0; matrix = null; pdfSelected=false;if(pdfFields)pdfFields.hidden=true;if(pdfText)pdfText.value="";if(pdfApproval)pdfApproval.checked=false;pending = Boolean(selected); fileName=/\.pdf$/i.test(selected?.name||"")?"PDF":selected?.name||""; apply.hidden = true; cancel.hidden = !selected;
      onChange();
      output.textContent = selected ? "Читаем файл на этом устройстве…" : "";
      if (!selected) return;
      try {
        if(/\.pdf$/i.test(selected.name)&&window.FFTOProtocolRevision&&pdfFields){
          await window.FFTOProtocolRevision.source(selected);
          if(generation!==ticket)return;
          pdfSelected=true;pdfFields.hidden=false;output.textContent="Проверьте локальный текст PDF; файл на сервер не отправляется.";return;
        }
        const value = await window.FFTOResultImport.read(selected);
        if (generation !== ticket) return;
        matrix = value; render(); onChange();
      } catch (e) {
        if (generation === ticket) output.textContent = "Импорт не выполнен: " + e.message;
      }
    });
    get("results-import-pdf-check")?.addEventListener("click",()=>{
      if(!pdfSelected||!pdfApproval?.checked){output.textContent="Подтвердите допустимость источника; PDF не обработан.";return;}
      try{matrix=window.FFTOProtocolRevision.pdfText(pdfText.value).matrix;render();onChange();}
      catch(e){matrix=null;apply.hidden=true;output.textContent=e.message;}
    });
    pdfText?.addEventListener("input",()=>{if(pdfSelected){matrix=null;apply.hidden=true;}});
    apply.addEventListener("click", () => {
      if (!matrix) return;
      const {rows, errors} = compute();
      if (errors.length || !rows.length) {render(); return;}
      append(rows);
      clear(true);
      output.textContent = `В форму добавлено: ${rows.length}. Нажмите «Сохранить», чтобы записать протокол.`;
    });
    cancel.addEventListener("click", ()=>clear(true));
    function snapshot(){return {matrix:structuredClone(matrix),pending,page,fileName};}
    function restore(saved){
      clear();
      if(!saved?.pending)return;
      pending=true;matrix=structuredClone(saved.matrix);fileName=saved.fileName||"";page=Number(saved.page)||0;
      cancel.hidden=false;
      if(matrix)render();else output.textContent="Выберите заново файл "+fileName+": чтение не было завершено. Ничего не добавлено.";
    }
    return {clear, render, hasPending: () => pending,snapshot,restore};
  }
  window.FFTOResultEditor = { pager, setup, isTomsk };
})();
