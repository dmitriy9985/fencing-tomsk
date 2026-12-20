(() => {
  "use strict";

  function valid(position) {
    return Array.isArray(position) && position.length === 2
      && position.every(value => Number.isInteger(value) && value >= 0 && value <= 100);
  }

  function apply(image, position) {
    image.style.objectPosition = valid(position) ? position.map(value => value + "%").join(" ") : "";
  }

  async function read(query, fields) {
    const result = await query(fields + ",cover_position");
    const error = result.error;
    if (["42703", "PGRST204"].includes(error?.code) && /\bcover_position\b/.test(error.message || "")) {
      return query(fields);
    }
    return result;
  }

  function newsFit(value, position) {
    if (value === "contain" || value === "cover") return value;
    return valid(position) ? "cover" : "contain";
  }

  function applyNews(image, value, position) {
    const fit = newsFit(value, position);
    image.dataset.newsCoverFit = fit;
    apply(image, fit === "cover" ? position : null);
  }

  async function readNews(query, fields, { blocks = false } = {}) {
    const optional = ["cover_position", "cover_fit", ...(blocks ? ["content_blocks"] : [])];
    for (;;) {
      const result = await query([fields, ...optional].join(","));
      const error = result.error;
      const missing = ["42703", "PGRST204"].includes(error?.code) &&
        optional.find(column => new RegExp("\\b" + column + "\\b").test(error.message || ""));
      if (!missing) return { ...result, newsFields: new Set(optional) };
      optional.splice(optional.indexOf(missing), 1);
    }
  }

  document.querySelectorAll("img[data-cover-position]").forEach(image => {
    apply(image, image.dataset.coverPosition.split(",").map(Number));
  });
  window.FFTOCover = { valid, apply, read, newsFit, applyNews, readNews };
})();
