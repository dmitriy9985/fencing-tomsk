/* Exact origin eligibility is separate from display-only grouping. Groups may
   split mixed labels; never use groups() to decide away publication eligibility. */
(function () {
  "use strict";
  const fold = value => String(value || "").normalize("NFC").trim().toLocaleLowerCase("ru").replace(/\s+/gu, " ");
  // Exact, verified aliases: see docs/RESULTS_REGIONS.md. Do not infer a subject
  // from part of a name, event location, or the name of a team.
  const subjects = {
    "Иркутская область": ["Иркутск"],
    "Красноярский край": ["Красноярск"],
    "Новосибирская область": ["Новосибирск", "Бердск"],
    "Омская область": ["Омск"],
    "Томская область": ["Томск"]
  };
  const names = new Map(Object.keys(subjects).map(label => [fold(label), label]));
  const cities = new Map(Object.entries(subjects).flatMap(([label, aliases]) => aliases.map(city => [fold(city), label])));
  function groups(origin) {
    const found = new Map();
    for (const token of String(origin || "").split("/")) {
      const raw = token.trim();
      if (!raw) continue;
      const key = fold(raw);
      const subject = names.get(key) || cities.get(key.replace(/^(?:г\.\s*|г\s+|город\s+)/u, ""));
      const value = subject || "raw:" + key;
      if (!found.has(value)) found.set(value, {value, label: subject || raw, known: Boolean(subject)});
    }
    return [...found.values()];
  }
  function isTomskOrigin(value) {
    const key = fold(value);
    return key === "томская область" || /^(?:г\.\s*|г\s+|город\s+)?томск$/u.test(key);
  }
  // Presentation only. Never infer a region from the venue, a partial name,
  // or a filtered subset; missing/unknown/compound origins keep labels inline.
  function commonRegion(origins) {
    if (!Array.isArray(origins) || !origins.length) return "";
    let region = "";
    for (const raw of origins) {
      if (typeof raw !== "string" || raw.includes("/")) return "";
      const recognized = groups(raw);
      if (recognized.length !== 1 || !recognized[0].known) return "";
      if (region && region !== recognized[0].value) return "";
      region = recognized[0].value;
    }
    return region;
  }
  window.FFTOResultRegions = {groups, commonRegion, isTomskOrigin, tomsk: "Томская область"};
})();
