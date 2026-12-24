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
  window.FFTOResultRegions = {groups, isTomskOrigin, tomsk: "Томская область"};
})();
