// Shared public and comparison algorithm. Ratios are width/height; images are not cropped.
function justifiedRows(ratios, width, target = 200, gap = 10) {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(target) || target <= 0 || !Number.isFinite(gap) || gap < 0 ||
      !Array.isArray(ratios) || ratios.some(r => !Number.isFinite(r) || r <= 0)) throw new TypeError("Invalid gallery geometry");
  const rows = [];
  let row = [], sum = 0;
  function flush(final = false) {
    if (!row.length) return;
    const space = width - gap * (row.length - 1);
    const fit = space / sum;
    const height = final ? Math.min(target, fit) : fit;
    const cells = row.map(index => ({ index, width: ratios[index] * height, height }));
    rows.push({ cells, height, final });
    row = []; sum = 0;
  }
  ratios.forEach((ratio, index) => {
    row.push(index); sum += ratio;
    if (sum * target + gap * (row.length - 1) >= width) flush();
  });
  flush(true);
  return rows;
}

// Browser global for the static page; CommonJS entry for local tests.
if (typeof module !== "undefined" && module.exports) module.exports = { justifiedRows };
else globalThis.FFTOJustified = { justifiedRows };
