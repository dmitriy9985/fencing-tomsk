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

  document.querySelectorAll("img[data-cover-position]").forEach(image => {
    apply(image, image.dataset.coverPosition.split(",").map(Number));
  });
  window.FFTOCover = { valid, apply, read };
})();
