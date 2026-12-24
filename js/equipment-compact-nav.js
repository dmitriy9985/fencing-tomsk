// Compact in-flow enhancement; no overlay during the photograph viewer.
(() => {
  const full = document.getElementById("equipment-page-nav");
  const compact = document.getElementById("equipment-compact-nav");
  const header = document.querySelector(".site-header");
  if (!full || !compact || !header) return;
  let frame;
  function refresh() {
    frame = undefined;
    const bottom = header.getBoundingClientRect().bottom;
    document.body.style.setProperty("--equipment-header-offset", Math.ceil(bottom) + "px");
    const show = full.getBoundingClientRect().bottom <= bottom;
    if (!show && compact.open) compact.open = false;
    compact.hidden = !show;
  }
  function queue() { if (frame === undefined) frame = requestAnimationFrame(refresh); }
  addEventListener("scroll", queue, { passive:true });
  addEventListener("resize", queue);
  compact.addEventListener("click", event => {
    if (event.target.closest("a[href^='#']")) compact.open = false;
  });
  compact.addEventListener("keydown", event => {
    if (event.key === "Escape") compact.open = false;
  });
  refresh();
})();