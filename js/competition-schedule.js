(function () {
  "use strict";

  const { escape } = typeof module === "object" && module.exports
    ? require("./editor-markdown.js") : window.FFTOMarkdown;
  const maxRows = 60;
  const dayFormat = new Intl.DateTimeFormat("ru", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC"
  });

  function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
    const day = new Date(value + "T00:00:00Z");
    return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
  }

  function isRow(row) {
    const time = value => value == null || typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    return row && validDate(row.date) && typeof row.category === "string" && row.category.trim()
      && row.category.length <= 120 && time(row.meeting_time) && time(row.start_time)
      && (row.note == null || typeof row.note === "string" && row.note.length <= 300);
  }

  function render(rows, zone) {
    if (!Array.isArray(rows)) return "";
    const days = new Map();
    for (const row of rows.slice(0, maxRows).filter(isRow).sort((a, b) => a.date.localeCompare(b.date))) {
      if (!days.has(row.date)) days.set(row.date, []);
      days.get(row.date).push(row);
    }
    if (!days.size) return "";
    const time = (label, value) => value
      ? `<span>${label} <time datetime="${value}">${value}</time></span>` : "";
    const groups = [...days].map(([date, entries]) => `<div class="competition-schedule-day">
      <h3><time datetime="${date}">${dayFormat.format(new Date(date + "T00:00:00Z"))}</time></h3>
      <ul>${entries.map(row => `<li><strong>${escape(row.category)}</strong><div class="competition-schedule-times">${time("Сбор", row.meeting_time)}${time("Начало", row.start_time) || "<span>Время начала уточняется</span>"}</div>${row.note ? `<p>${escape(row.note)}</p>` : ""}</li>`).join("")}</ul>
    </div>`).join("");
    const zoneLabel = zone === "Asia/Tomsk" ? "Время по Томску" : "Местное время";
    const hasTime = [...days.values()].some(entries => entries.some(row => row.start_time || row.meeting_time));
    return `<section class="competition-schedule"><h2>Расписание соревнований</h2>${hasTime ? `<p>${zoneLabel}</p>` : ""}${groups}</section>`;
  }

  const api = { render, maxRows };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.FFTOCompetitionSchedule = api;
})();
