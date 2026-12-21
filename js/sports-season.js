/* One source of dates for the public and administrative sports seasons. */
(function () {
  "use strict";
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tomsk", year: "numeric", month: "2-digit", day: "2-digit"
  });
  const UNKNOWN = "unknown", ALL = "all";
  const YEAR = /^year:([1-9]\d{3})$/u, SEASON = /^([1-9]\d{3})\/([1-9]\d{3})$/u;

  function today(now = new Date()) { return formatter.format(now); }
  function isDate(day) {
    if (typeof day !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(day)) return false;
    const value = new Date(day + "T00:00:00Z");
    return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === day;
  }
  function bounds(item) {
    if (!item) return null;
    if (item.date_precision === "month") {
      const year = Number(item.date_year), month = Number(item.date_month);
      if (!Number.isInteger(year) || year < 1000 || year > 9998 || !Number.isInteger(month) || month < 1 || month > 12) return null;
      const start = `${year}-${String(month).padStart(2, "0")}-01`;
      return { start, end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
    }
    if (item.date_precision && !["exact", "approximate"].includes(item.date_precision)) return null;
    const start = item.start_date, end = item.end_date || start;
    return isDate(start) && isDate(end) && start <= end ? { start, end } : null;
  }
  function boundsForResult(item) {
    if (!item) return null;
    return item.event ? bounds(item.event) : bounds({ start_date: item.competition_date });
  }
  function forDate(day) {
    if (!isDate(day) || day.slice(5) === "07-31") return "";
    const year = Number(day.slice(0, 4)) - (day.slice(5) < "08-01" ? 1 : 0);
    return year >= 1000 && year <= 9998 ? `${year}/${year + 1}` : "";
  }
  function forBounds(range) {
    if (!range) return "";
    const start = forDate(range.start);
    return start && start === forDate(range.end) ? start : "";
  }
  function forEvent(item) { return forBounds(bounds(item)); }
  function forResult(item) { return forBounds(boundsForResult(item)); }
  function current(date = today()) {
    // Official rules end on 30 July. Keep the prior page default on 31 July, but leave events unclassified.
    return forDate(isDate(date) && date.slice(5) === "07-31" ? date.slice(0, 4) + "-07-30" : date);
  }
  function eventStatus(item, date = today()) {
    const range = bounds(item);
    return !range ? UNKNOWN : range.end < date ? "past" : range.start > date ? "upcoming" : "current";
  }
  const labels = Object.freeze({ upcoming: "Предстоит", current: "Идёт", past: "Завершено",
    postponed: "Перенесено", cancelled: "Отменено", unknown: "Дата уточняется" });
  function publicStatus(item, date = today()) {
    if (["postponed", "cancelled"].includes(item?.status_override)) return item.status_override;
    const period = eventStatus(item, date);
    // A provisional range/month is not evidence that fencing is taking place today.
    return period === "current" && item?.date_precision && item.date_precision !== "exact" ? UNKNOWN : period;
  }
  const missingMeta = error => ["42703", "PGRST204"].includes(error?.code)
    && /\b(status_override|eligibility_note)\b/u.test(error.message || "");
  const statusLabel = key => labels[key] || labels.unknown;
  function admissionText(item, phase = publicStatus(item)) {
    const confirmed = typeof item?.eligibility_note === "string" && item.eligibility_note.trim();
    return confirmed || (["upcoming", "current", UNKNOWN].includes(phase) ? "Уточните допуск у организатора." : "");
  }
  const mayExport = (item, status = publicStatus(item)) =>
    item?.date_precision === "exact" && ["upcoming", "current"].includes(status);
  function valid(value) {
    const m = SEASON.exec(value || "");
    return m && Number(m[1]) + 1 === Number(m[2]) ? m[0] : "";
  }
  function toSelection(search, fallback = current()) {
    const params = new URLSearchParams(search), season = params.get("season");
    if (season === ALL || season === UNKNOWN || valid(season)) return season;
    const year = params.get("year");
    return /^[1-9]\d{3}$/u.test(year || "") ? "year:" + year : fallback || ALL;
  }
  function updatedSearch(search, choice) {
    const params = new URLSearchParams(search);
    params.delete("season"); params.delete("year");
    if (YEAR.test(choice)) params.set("year", choice.slice(5));
    else if (choice === ALL || choice === UNKNOWN || valid(choice)) params.set("season", choice);
    const encoded = params.toString();
    return encoded ? "?" + encoded : "";
  }
  function matches(choice, season, range, legacyDate) {
    if (!choice || choice === ALL) return true;
    if (choice === UNKNOWN) return !season;
    const year = YEAR.exec(choice)?.[1];
    if (year) {
      if (legacyDate !== undefined) return (legacyDate || "").startsWith(year + "-");
      return Boolean(range && range.start <= year + "-12-31" && range.end >= year + "-01-01");
    }
    return choice === season;
  }
  function options(select, seasons, selected = current()) {
    const values = [...new Set([current(), selected, ...seasons].map(valid).filter(Boolean))].sort().reverse();
    const pairs = values.map(value => [value, value]);
    if (seasons.includes("") || selected === UNKNOWN) pairs.push([UNKNOWN, "Сезон уточняется"]);
    if (YEAR.test(selected)) pairs.push([selected, selected.slice(5) + " (календарный год)"]);
    pairs.push([ALL, "Все сезоны"]);
    select.replaceChildren(...pairs.map(([value, name]) => {
      const option = select.ownerDocument.createElement("option");
      option.value = value; option.textContent = name;
      return option;
    }));
    select.value = pairs.some(([value]) => value === selected) ? selected : ALL;
    return select.value;
  }
  globalThis.FFTOSportsSeason = Object.freeze({
    today, bounds, boundsForResult, forEvent, forResult, current, options, toSelection, updatedSearch, matches, eventStatus, publicStatus, statusLabel, mayExport, missingMeta, admissionText
  });
}());
