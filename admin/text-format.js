(function () {
  "use strict";

  const { render, safeLink } = window.FFTOMarkdown;
  const commands = [
    ["Жирный", "Ж", selection => `**${selection || "текст"}**`],
    ["Курсив", "К", selection => `*${selection || "текст"}*`],
    ["Подзаголовок", "Подзаголовок", selection => `## ${selection || "Подзаголовок"}`, true],
    ["Маркированный список", "• Список", selection => list(selection, () => "-"), true],
    ["Нумерованный список", "1. Список", selection => list(selection, index => `${index + 1}.`), true],
    ["Ссылка", "Ссылка", selection => {
      const address = window.prompt("Введите адрес ссылки (https://… или /раздел/).");
      if (address === null) return null;
      const url = safeLink(address.trim());
      if (!url) {
        window.alert("Укажите допустимый адрес ссылки.");
        return null;
      }
      const label = (selection.trim() || "Текст ссылки").replace(/[\[\]\n]/g, " ");
      return `[${label}](${url})`;
    }]
  ];

  function list(selection, prefix) {
    return (selection || "Пункт").split("\n").map((line, index) => `${prefix(index)} ${line}`).join("\n");
  }

  function apply(field, transform, wholeLines) {
    const value = field.value;
    let start = field.selectionStart;
    let end = field.selectionEnd;
    if (wholeLines) {
      start = start ? value.lastIndexOf("\n", start - 1) + 1 : 0;
      const boundary = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
      end = boundary < 0 ? value.length : boundary;
    }
    const updated = transform(value.slice(start, end));
    if (updated === null) return;
    if (value.length - (end - start) + updated.length > field.maxLength) {
      window.alert("Форматирование превышает допустимую длину поля.");
      field.focus();
      return;
    }
    field.focus();
    field.setRangeText(updated, start, end, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function attach(field) {
    if (field.dataset.formatAttached) return;
    field.dataset.formatAttached = "true";
    const toolbar = document.createElement("div");
    toolbar.className = "text-format-actions";
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", `Форматирование. ${field.dataset.textFormat}`);
    for (const [label, caption, transform, wholeLines] of commands) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button-secondary button-small";
      button.textContent = caption;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", () => apply(field, transform, wholeLines));
      toolbar.append(button);
    }
    // Keep the textarea inside its existing label, with controls outside the label.
    field.closest("label").before(toolbar);
  }

  window.FFTOTextFormat = { attach };
  document.querySelectorAll("textarea[data-text-format]").forEach(attach);

  window.FFTOTextPreview = (element, value, placeholder, firstHeading) => {
    if (value.trim()) element.innerHTML = render(value, { firstHeading });
    else element.textContent = placeholder;
  };
})();
