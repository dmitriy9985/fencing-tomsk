(function () {
  "use strict";

  const sports = window.FFTOSportsSeason;
  const lastDate = "9999-12-31";
  const { today } = sports;

  function select(items, period, publication, date = today(), season = "all") {
    const scheduled = items.map(item => {
      const range = sports.bounds(item);
      const status = item.status_override || sports.eventStatus(item, date);
      return { item, range, status, start: range?.start || lastDate, end: range?.end || lastDate, past: status === "past" };
    });
    return scheduled.filter(({ item, range, status, past }) => {
      const inPeriod = period === "all" || (period === "changed" ? ["postponed", "cancelled"].includes(status) : period === "unknown" ? status === "unknown"
        : period === "past" ? past : status === "current" || status === "upcoming");
      const inStatus = publication === "all" || Boolean(item.published) === (publication === "published");
      return inPeriod && inStatus && sports.matches(season, sports.forEvent(item), range);
    }).sort((a, b) => (
      Number(Boolean(a.item.status_override)) - Number(Boolean(b.item.status_override))
      || Number(a.status === "unknown") - Number(b.status === "unknown")
      || Number(a.past) - Number(b.past)
      || (a.past ? b.end.localeCompare(a.end) : a.start.localeCompare(b.start))
      || String(b.item.created_at || "").localeCompare(String(a.item.created_at || ""))
    )).map(({ item }) => item);
  }

  window.CalendarFilter = { today, select };
}());
