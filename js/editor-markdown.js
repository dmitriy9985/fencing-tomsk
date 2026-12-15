(function () {
  "use strict";

  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char => entities[char]);

  function safeLink(value) {
    if (!/^(?:https?:\/\/|\/(?!\/)|#[^#])/i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
    try {
      const url = new URL(value, "https://fencing-tomsk.ru");
      if (url.username || url.password
        || /\/storage\/v1\/object\/(?:sign|authenticated)\//i.test(decodeURIComponent(url.pathname))
        || [...url.searchParams.keys()].some(key => /token|signature|password|secret|^key$|credential/i.test(key))) return null;
      return value;
    } catch {
      return null;
    }
  }

  function inline(line, plain) {
    // Match only the supported inline syntax. Raw HTML is always text.
    const token = /\\([\\*_\[\]#])|(?<!!)\[([^\[\]\n]+)\]\(([^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)|\*\*(\S(?:.*?\S)?)\*\*|(?<!\w)__(\S(?:.*?\S)?)__(?!\w)|\*(?!\*)([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)|(?<![\p{L}\p{N}_])_([^_\s](?:[^_]*?[^_\s])?)_(?![\p{L}\p{N}_])/gu;
    const text = plain ? value => value : escape;
    // Bound recursive descent through nested styles and link labels.
    function render(value, depth = 0, allowLinks = true) {
      if (depth === 4) return text(value);
      let result = "";
      let end = 0;
      for (const match of value.matchAll(token)) {
        const [raw, literal, label, href, bold, boldUnderscore, italic, italicUnderscore] = match;
        result += text(value.slice(end, match.index));
        if (literal) result += text(literal);
        else if (label) {
          const url = allowLinks && safeLink(href);
          const title = render(label, depth + 1, false);
          result += plain || !url ? title : `<a href="${escape(url)}">${title}</a>`;
        } else {
          const tag = bold || boldUnderscore ? "strong" : "em";
          const content = render(bold || boldUnderscore || italic || italicUnderscore, depth + 1, allowLinks);
          result += plain ? content : `<${tag}>${content}</${tag}>`;
        }
        end = match.index + raw.length;
      }
      return result + text(value.slice(end));
    }
    return render(line);
  }

  const heading = /^(#{1,6})[ \t]+(.+)$/;
  const listItem = /^(?:([-+*•])|(\d{1,6})[.)])[ \t]+(.+)$/;

  function render(value, { plain = false, firstHeading = 2 } = {}) {
    const lines = String(value ?? "").replace(/\r\n?/g, "\n").split("\n").map(line => line.trim());
    const blocks = [];
    let index = 0;
    while (index < lines.length) {
      const line = lines[index++];
      if (!line) continue;
      const title = heading.exec(line);
      const item = listItem.exec(line);
      if (title) {
        const level = Math.min(6, firstHeading + Math.max(0, title[1].length - 2));
        const label = inline(title[2], plain);
        blocks.push(plain ? label : `<h${level}>${label}</h${level}>`);
      } else if (item) {
        const tag = item[2] ? "ol" : "ul";
        const start = item[2] && Number(item[2]) !== 1 ? ` start="${Number(item[2])}"` : "";
        const entries = [];
        let expected = Number(item[2]);
        let current = item;
        while (current && Boolean(current[2]) === Boolean(item[2])) {
          const label = inline(current[3], plain);
          const number = Number(current[2]);
          const rank = current[2] && number !== expected ? ` value="${number}"` : "";
          entries.push(plain ? label : `<li${rank}>${label}</li>`);
          expected = number + 1;
          current = listItem.exec(lines[index]);
          if (current && Boolean(current[2]) === Boolean(item[2])) index++;
        }
        blocks.push(plain ? entries.join(" ") : `<${tag}${start}>${entries.join("")}</${tag}>`);
      } else {
        const paragraph = [inline(line, plain)];
        while (lines[index] && !heading.test(lines[index]) && !listItem.test(lines[index])) {
          paragraph.push(inline(lines[index++], plain));
        }
        blocks.push(plain ? paragraph.join(" ") : `<p>${paragraph.join("<br>")}</p>`);
      }
    }
    return blocks.join(plain ? " " : "");
  }

  const api = { escape, render, inline: value => inline(String(value ?? ""), false), plainText: value => render(value, { plain: true }), safeLink };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.FFTOMarkdown = api;
})();
