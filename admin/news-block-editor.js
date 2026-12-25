(function () {
  "use strict";

  const labels = { text: "Текст", photos: "Фотографии", table: "Таблица" };
  const maxBlocks = 60, maxText = 10000, maxCols = 8, maxRows = 50;
  const copy = value => structuredClone(value);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, label, action, disabled = false) {
    const node = element("button", text, "button button-secondary button-small");
    node.type = "button";
    node.disabled = disabled;
    node.setAttribute("aria-label", label);
    node.addEventListener("click", action);
    return node;
  }

  function field(type, value, maxLength, change, ariaLabel) {
    const node = element(type);
    if (type === "input") node.type = "text";
    node.maxLength = maxLength;
    node.value = value;
    if (ariaLabel) node.setAttribute("aria-label", ariaLabel);
    node.addEventListener("input", () => change(node.value));
    if (type === "input") node.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) event.preventDefault();
    });
    return node;
  }

  function labelled(title, control) {
    const label = element("label", title);
    label.append(control);
    return label;
  }

  function legacyBlocks(text, photos) {
    const blocks = [];
    let rest = text.trim();
    while (rest.length > maxText) {
      // Prefer a paragraph boundary so existing Markdown stays together.
      const paragraph = rest.lastIndexOf("\n\n", maxText);
      const end = paragraph >= maxText / 2 ? paragraph : maxText;
      const cut = /[\uD800-\uDBFF]/u.test(rest[end - 1]) ? end - 1 : end;
      blocks.push({ type: "text", text: rest.slice(0, cut).trim() });
      rest = rest.slice(cut).trim();
    }
    if (rest) blocks.push({ type: "text", text: rest });
    const paths = photos.map(photo => photo.image_path).slice(0, 10);
    if (paths.length) blocks.push({ type: "photos", paths });
    return blocks;
  }

  function mount({ root, onChange = () => {} }) {
    const mode = root.querySelector("#news-block-mode");
    const fields = root.querySelector("#news-block-fields");
    const list = root.querySelector("#news-block-list");
    const actions = root.querySelector("#news-block-actions");
    const empty = root.querySelector("#news-block-empty");
    const unavailable = root.querySelector("#news-block-unavailable");
    const status = root.querySelector("#news-block-status");
    const legacy = root.ownerDocument.getElementById("news-content");
    const legacyWrap = root.ownerDocument.getElementById("news-legacy-content");
    const addButtons = [...actions.querySelectorAll("[data-add-block]")];
    let blocks = [];
    const openRosterEditors = new WeakSet();
    let unsupported = null;
    let photos = [];
    let initialized = false;
    let enabled = false;

    function announce(message) { status.textContent = message || ""; }
    function changed(message) { if (message) announce(message); onChange(); }
    function active() { return enabled && mode.checked; }

    function get() {
      if (!active()) return null;
      if (unsupported !== null) return copy(unsupported);
      return {
        version: 1,
        blocks: blocks.map(block => {
          if (block.type === "text") return { type: "text", text: block.text.trim() };
          if (block.type === "photos") return { type: "photos", paths: [...block.paths] };
          return {
            type: "table", caption: block.caption.trim(), headers: block.headers.map(value => value.trim()),
            rows: block.rows.map(row => [...row])
          };
        })
      };
    }

    function snapshot() { return {blocks:copy(blocks),unsupported:copy(unsupported),initialized,active:active()}; }
    function restore(snapshot) {
      if(!snapshot||!enabled)return;
      blocks=copy(snapshot.blocks||[]);unsupported=copy(snapshot.unsupported??null);
      initialized=Boolean(snapshot.initialized);mode.checked=Boolean(snapshot.active);
      renderMode();
    }
    function hiddenRisk() {
      if(active()||!initialized)return [];
      if(unsupported!==null)return ["блоки неизвестной версии"];
      const losses=[];
      if(blocks.some(x=>x.type==="table"&&(x.caption?.trim()||x.headers?.some(h=>h.trim())||x.rows?.some(r=>r.some(v=>String(v).trim())))))losses.push("таблицы и составы");
      if(blocks.some(x=>x.type==="photos"&&x.paths?.length))losses.push("расположение фотографий");
      const text=blocks.filter(x=>x.type==="text").map(x=>x.text.trim()).filter(Boolean).join("\n\n");
      if(text&&text!==legacy.value.trim())losses.push("текст блоков");
      return losses;
    }
    function referencesPath(path){return blocks.some(x=>x.type==="photos"&&x.paths?.includes(path));}
    function removePath(path){if(unsupported!==null)return false;let changedPath=false;for(const b of blocks){if(b.type==="photos"&&b.paths?.includes(path)){b.paths=b.paths.filter(x=>x!==path);changedPath=true;}}if(changedPath){renderMode();changed("Фото исключено из блоков по отзыву разрешения.");}return true;}
    function getPreview() {
      const current = get();
      if (!current || unsupported !== null) return null;
      const known = new Set(photos.map(photo => photo.image_path));
      current.blocks = current.blocks
        .map(block => block.type === "photos"
          ? { ...block, paths: block.paths.filter(path => known.has(path)) } : block)
        .filter(block => window.FFTONewsBlocks.validate({ version: 1, blocks: [block] }).ok);
      return current.blocks.length ? current : null;
    }

    function renderMode() {
      root.hidden = !enabled;
      fields.hidden = !active();
      legacyWrap.hidden = active();
      legacy.required = !active();
      if (active()) render();
    }

    function set(document, legacyText, available = true) {
      enabled = Boolean(available && window.FFTONewsBlocks);
      mode.checked = enabled && document != null;
      unsupported = null;
      blocks = [];
      if (document != null && enabled) {
        if (window.FFTONewsBlocks.validate(document).ok) blocks = copy(document.blocks);
        else unsupported = copy(document);
      }
      initialized = document != null;
      if (typeof legacyText === "string") legacy.value = legacyText;
      announce();
      renderMode();
    }

    function setPhotos(items) {
      const found = new Set();
      photos = (items || []).filter(photo => {
        if (!photo.image_path || found.has(photo.image_path)) return false;
        found.add(photo.image_path);
        return true;
      });
      if (active() && unsupported === null) {
        list.querySelectorAll("[data-block-photos]").forEach(group => {
          const index = Number(group.dataset.blockPhotos);
          renderPhotos(group, blocks[index], index);
        });
      }
    }

    mode.addEventListener("change", () => {
      if (active() && !initialized) {
        blocks = legacyBlocks(legacy.value, photos);
        initialized = true;
      }
      renderMode();
      changed(active() ? "Редактор блоков включён." : "Включён обычный текст. Таблицы и фотографии сохранены в редакторе до сохранения/возврата формата.");
    });

    addButtons.forEach(node => node.addEventListener("click", () => {
      if (blocks.length >= maxBlocks || unsupported !== null) return;
      const type = node.dataset.addBlock;
      blocks.push(type === "text" ? { type, text: "" } : type === "photos" ? { type, paths: [] }
        : { type, caption: "", headers: ["", ""], rows: [["", ""]] });
      render(blocks.length - 1, "input:not([disabled]), textarea");
      changed("Добавлен блок «" + labels[type] + "».");
    }));

    function render(focusIndex, selector) {
      unavailable.hidden = unsupported === null;
      actions.hidden = unsupported !== null;
      empty.hidden = unsupported !== null || blocks.length > 0;
      addButtons.forEach(node => { node.disabled = blocks.length >= maxBlocks; });
      list.replaceChildren(...blocks.map(buildCard));
      if (focusIndex === undefined) return;
      const card = list.children[focusIndex];
      let target = selector && card?.querySelector(selector);
      if (!target || target.disabled) target = card?.querySelector("[tabindex='-1']");
      (target || addButtons[0])?.focus();
    }

    function buildCard(block, index) {
      const card = element("li", null, "news-block-card");
      const heading = element("div", null, "news-block-heading");
      const title = element("b", (index + 1) + ". " + labels[block.type]);
      title.tabIndex = -1;
      const move = (offset, direction) => {
        const to = index + offset;
        [blocks[index], blocks[to]] = [blocks[to], blocks[index]];
        render(to, '[data-move="' + direction + '"]');
        changed("Блок «" + labels[block.type] + "» теперь на позиции " + (to + 1) + ".");
      };
      const up = button("Выше", "Переместить блок " + (index + 1) + " выше", () => move(-1, "up"), index === 0);
      const down = button("Ниже", "Переместить блок " + (index + 1) + " ниже", () => move(1, "down"), index === blocks.length - 1);
      up.dataset.move = "up";
      down.dataset.move = "down";
      heading.append(title, up, down, button("Удалить", "Удалить блок " + (index + 1), () => {
        blocks.splice(index, 1);
        render(Math.min(index, blocks.length - 1));
        changed("Блок «" + labels[block.type] + "» удалён.");
      }));
      card.append(heading);
      if (block.type === "text") {
        const text = field("textarea", block.text, maxText, value => { block.text = value; changed(); });
        text.rows = 5;
        text.dataset.textFormat = "Блок текста " + (index + 1);
        card.append(labelled("Текст блока", text));
        window.FFTOTextFormat?.attach(text);
      } else if (block.type === "photos") {
        const group = element("div", null, "news-block-photo-picker");
        group.dataset.blockPhotos = String(index);
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", "Выбрать фотографии");
        renderPhotos(group, block, index);
        card.append(group);
      } else {
        card.append(buildTable(block, index));
      }
      return card;
    }

    function renderPhotos(group, block, index) {
      const hint = element("small");
      hint.append(document.createTextNode("Подписи и описания редактируются в разделе "));
      const link = element("a", "дополнительных фотографий");
      link.href = "#news-photo-manager";
      link.addEventListener("click", event => {
        event.preventDefault(); // The admin uses its hash to select the section.
        root.ownerDocument.getElementById("news-additional-images").focus({ preventScroll: true });
        root.ownerDocument.getElementById("news-photo-manager").scrollIntoView({ block: "nearest" });
      });
      hint.append(link, ".");
      const usedElsewhere = new Set(blocks.flatMap((item, current) =>
        item.type === "photos" && current !== index ? item.paths : []));
      const ordered = [...block.paths, ...photos.filter(photo => !block.paths.includes(photo.image_path)).map(photo => photo.image_path)];
      group.replaceChildren(hint);
      if (!ordered.length) group.append(element("p", "Добавьте фото ниже, затем отметьте его здесь."));
      for (const path of ordered) {
        const photo = photos.find(photo => photo.image_path === path);
        const label = element("label", null, "news-block-photo");
        const checkbox = element("input");
        checkbox.type = "checkbox";
        checkbox.checked = block.paths.includes(path);
        checkbox.disabled = !checkbox.checked && usedElsewhere.has(path);
        checkbox.addEventListener("change", () => {
          block.paths = checkbox.checked ? [...block.paths, path] : block.paths.filter(value => value !== path);
          list.querySelectorAll("[data-block-photos]").forEach(other => {
            if (other !== group) {
              const i = Number(other.dataset.blockPhotos);
              renderPhotos(other, blocks[i], i);
            }
          });
          changed();
        });
        label.append(checkbox);
        if (photo) {
          const thumb = element("img");
          thumb.src = photo.image_url;
          thumb.alt = "";
          thumb.loading = "lazy";
          thumb.addEventListener("error", () => thumb.remove(), { once: true });
          label.append(thumb);
        }
        const photoNumber = photos.indexOf(photo) + 1;
        const name = photo
          ? "Фото " + photoNumber + (photo.caption || photo.alt_text ? " · " + (photo.caption || photo.alt_text) : "")
          : "Фото недоступно (снимите отметку)";
        label.append(element("span", name + (checkbox.disabled ? " — в другом блоке" : "")));
        group.append(label);
      }
    }

    function buildTable(block, index) {
      const part = element("div", null, "news-block-card-content");
      const helpers = element("div", null, "news-block-actions");
      const scroll = element("div", null, "news-block-table-scroll");
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", "Ячейки таблицы");
      const grid = element("table", null, "news-block-table-grid");
      const top = grid.createTHead().insertRow();
      const corner = element("th", "Строка");
      top.append(corner);
      const redraw = (message, focus = ".news-block-table-scroll") => { render(index, focus); changed(message); };
      for (const [col, value] of block.headers.entries()) {
        const cell = element("th");
        cell.scope = "col";
        const input = field("input", value, 100, next => { block.headers[col] = next; changed(); }, "Заголовок столбца " + (col + 1));
        input.placeholder = "Столбец " + (col + 1);
        input.dataset.column = String(col);
        cell.append(input, button("Убрать", "Удалить столбец " + (col + 1), () => {
          block.headers.splice(col, 1);
          block.rows.forEach(row => row.splice(col, 1));
          redraw("Столбец удалён.");
        }, block.headers.length <= 1));
        top.append(cell);
      }
      const body = grid.createTBody();
      for (const [row, cells] of block.rows.entries()) {
        const tr = body.insertRow();
        const head = element("th", String(row + 1));
        head.scope = "row";
        head.append(document.createElement("br"), button("Убрать", "Удалить строку " + (row + 1), () => {
          block.rows.splice(row, 1);
          redraw("Строка удалена.");
        }, block.rows.length <= 1));
        tr.append(head);
        for (const [col, value] of cells.entries()) {
          const slot = tr.insertCell(), name = "Строка " + (row + 1) + ", столбец " + (col + 1);
          const {splitRoster, rosterCell} = window.FFTONewsBlocks;
          const original = splitRoster(value);
          let members = original?.members || [];
          const result = field("textarea", original?.team || value, 300, save, name);
          result.rows = 2;
          const roster = field("textarea", members.join(", "), 300, next => {
            members = next.split(",").map(s => s.trim()).filter(Boolean);
            save();
          }, "Состав команды: " + name);
          roster.rows = 2;
          roster.placeholder = "Имена через запятую";
          function save() {
            const combined = rosterCell(result.value, members);
            block.rows[row][col] = combined;
            result.setCustomValidity(!members.length || (splitRoster(combined) && Array.from(combined).length <= 300)
              ? "" : "Для состава нужны название команды в одну строку и не более 300 символов вместе с именами.");
            changed();
          }
          slot.append(result);
          if (openRosterEditors.has(block)) slot.append(labelled("Состав команды (необязательно)", roster));
        }
      }
      scroll.append(grid);
      helpers.append(
        button("+ Строка", "Добавить строку", () => {
          block.rows.push(block.headers.map(() => ""));
          redraw("Добавлена строка.", "tbody tr:last-child textarea");
        }, block.rows.length >= maxRows),
        button("+ Столбец", "Добавить столбец", () => {
          block.headers.push("");
          block.rows.forEach(row => row.push(""));
          redraw("Добавлен столбец.", "thead th:last-child input");
        }, block.headers.length >= maxCols)
      );
      const toggle = button(openRosterEditors.has(block) ? "Скрыть поля составов" : "Редактировать составы команд",
        "Поля составов команд в таблице", () => {
          if (openRosterEditors.has(block)) openRosterEditors.delete(block); else openRosterEditors.add(block);
          render(index, "[data-roster-toggle]");
        });
      toggle.dataset.rosterToggle = "";
      toggle.setAttribute("aria-expanded", String(openRosterEditors.has(block)));
      const hint = element("small", "В ячейке с названием одной команды укажите имена через запятую. Пустое поле оставляет обычный результат.");
      hint.hidden = !openRosterEditors.has(block);
      part.append(labelled("Название таблицы", field("input", block.caption, 180, value => { block.caption = value; changed(); })), toggle, hint, scroll, helpers);
      return part;
    }

    function appendProtocolTable(block){
      if(!enabled||unsupported!==null)throw Error("Формат статьи не поддерживает новую таблицу.");
      const checked=window.FFTONewsBlocks.validate({version:1,blocks:[block]},{paths:[],authoringRosters:true});if(!checked.ok)throw Error(checked.errors[0]||"Проверьте выбранные строки протокола.");
      if(!initialized){blocks=legacyBlocks(legacy.value,photos);initialized=true;}
      if(blocks.length>=maxBlocks)throw Error("Достигнут предел блоков статьи.");
      mode.checked=true;const same=blocks.some(b=>b.type==="table"&&b.caption===block.caption&&JSON.stringify(b.headers)===JSON.stringify(block.headers)&&JSON.stringify(b.rows)===JSON.stringify(block.rows));if(!same)blocks.push(copy(block));renderMode();changed(same?"Таблица уже существует.":"Подтверждённая таблица добавлена отдельно; авторский текст сохранён.");
    }
    return { set, get, getPreview, setPhotos, snapshot, restore, hiddenRisk, referencesPath, removePath, appendProtocolTable };
  }

  window.FFTONewsBlockEditor = { mount };
})();
