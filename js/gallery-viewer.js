(function () {
  "use strict";

  const albums = document.getElementById("gallery-albums");
  const viewer = document.getElementById("gallery-viewer");
  const layouts = new Map();
  function initializeGrid(grid) {
    if (layouts.has(grid) || !window.FFTOJustified) return;
    const photos = [...grid.querySelectorAll(":scope > .gallery-photo")];
    if (!photos.length) return;
    const images = photos.map(photo => photo.querySelector("img"));
    let lastWidth, frame;
    function layout() {
      const width = grid.clientWidth;
      if (!width || !grid.isConnected) return;
      lastWidth = width;
      // Known HTML dimensions reserve the correct fallback geometry; fetched images
      // switch to their real aspect ratios upon load, without forcing offscreen downloads.
      const ratios = images.map(img => {
        const w = img.naturalWidth || Number(img.getAttribute("width"));
        const h = img.naturalHeight || Number(img.getAttribute("height"));
        return w > 0 && h > 0 ? w / h : 4 / 3;
      });
      let y = 0;
      const gap = 10;
      for (const row of window.FFTOJustified.justifiedRows(ratios, width, width < 480 ? 135 : 190, gap)) {
        let x = 0;
        for (const cell of row.cells) {
          const photo = photos[cell.index];
          Object.assign(photo.style, { left: x + "px", top: y + "px", width: cell.width + "px", height: cell.height + "px" });
          x += cell.width + gap;
        }
        y += row.height + gap;
      }
      grid.style.height = Math.max(0, y - gap) + "px";
      grid.dataset.justified = "true";
    }
    function requestLayout() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    }
    let observer;
    if (window.ResizeObserver) {
      observer = new ResizeObserver(() => { if (grid.clientWidth !== lastWidth) requestLayout(); });
      observer.observe(grid);
    } else window.addEventListener("resize", requestLayout);
    grid.addEventListener("load", requestLayout, true);
    grid.addEventListener("error", requestLayout, true);
    layouts.set(grid, () => { observer?.disconnect(); window.removeEventListener("resize", requestLayout); cancelAnimationFrame(frame); });
    requestLayout();
  }
  function initializeGrids() {
    for (const [grid, dispose] of layouts) if (!albums.contains(grid)) { dispose(); layouts.delete(grid); }
    albums.querySelectorAll(".gallery-grid").forEach(initializeGrid);
  }
  function showAlbumRoute() {
    initializeGrids();
    const list = albums.querySelector(".gallery-album-list");
    if (!list) {
      const active = albums.querySelector(".gallery-album-detail:not([hidden])");
      if (active) [...active.querySelectorAll(".gallery-photo img")].slice(0, 8).forEach(image => { image.loading = "eager"; });
      return;
    }
    const id = location.hash.slice(1);
    let active;
    albums.querySelectorAll(".gallery-album-detail").forEach((album) => {
      album.hidden = album.id !== id;
      if (!album.hidden) active = album;
    });
    list.hidden = Boolean(active);
    document.body.classList.toggle("gallery-detail-open", Boolean(active));
    // Only the active album's first screen is eager-loaded. Hidden albums keep lazy loading.
    if (active) [...active.querySelectorAll(".gallery-photo img")].slice(0, 8)
      .forEach(image => { image.loading = "eager"; });
    if (location.hash) (active || list).scrollIntoView({ block: "start" });
  }

  if (albums) {
    window.addEventListener("hashchange", showAlbumRoute);
    albums.addEventListener("gallery:ready", showAlbumRoute);
    showAlbumRoute();
  }

  if (typeof viewer?.showModal !== "function") return;

  const image = document.getElementById("gallery-viewer-image");
  const caption = document.getElementById("gallery-viewer-caption");
  const position = document.getElementById("gallery-viewer-position");
  const closeButton = document.getElementById("gallery-viewer-close");
  const previous = viewer.querySelector('[data-gallery-step="-1"]');
  const next = viewer.querySelector('[data-gallery-step="1"]');
  let photos = [];
  let index = 0;
  let opener;

  function showPhoto(photoIndex) {
    resetZoom();
    index = photoIndex;
    const link = photos[index];
    image.alt = link.querySelector("img").alt;
    image.src = link.href;
    const sourceCaption = link.closest("figure").querySelector("figcaption");
    caption.replaceChildren(...Array.from(sourceCaption?.childNodes || [], node => node.cloneNode(true)));
    caption.hidden = !caption.textContent.trim();
    position.textContent = (index + 1) + " / " + photos.length;
    previous.disabled = photos.length < 2;
    next.disabled = photos.length < 2;
  }

  function step(offset) {
    if (photos.length > 1) showPhoto((index + offset + photos.length) % photos.length);
  }

  document.addEventListener("click", (event) => {
    const link = event.target.closest(".gallery-photo-frame[href], [data-photo-view][href]");
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

    const group = link.closest(".gallery-grid, .news-detail-article");
    if (!group || viewer.open) return;
    event.preventDefault();
    photos = [...group.querySelectorAll(".gallery-photo-frame[href], [data-photo-view][href]")];
    opener = link;
    showPhoto(photos.indexOf(link));
    viewer.showModal();
  });

  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  closeButton.addEventListener("click", () => viewer.close());
  viewer.addEventListener("click", (event) => {
    if (event.target !== viewer) return;
    // Desktop retains existing click-to-dismiss behavior. On a full-screen phone
    // the dialog itself is not a backdrop; a stray tap/swipe in a gap must not close it.
    if (matchMedia("(max-width: 680px), (pointer: coarse) and (max-height: 500px)").matches) return;
    viewer.close();
  });
  viewer.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    }
  });
  // Own the photo gesture instead of zooming the entire Safari visual viewport.
  // Keep the frame/caption/controls fixed; all transforms are clipped by the stage.
  const stage = image.closest(".gallery-viewer-stage");
  let scale = 1, x = 0, y = 0;
  let gesture = null, lastTap = null;
  const maxScale = 4;
  const zoomed = () => scale > 1.01;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  function renderZoom() {
    const w = stage.clientWidth, h = stage.clientHeight;
    const iw = image.naturalWidth, ih = image.naturalHeight;
    const fit = iw && ih ? Math.min(w / iw, h / ih) : 0;
    const limitX = Math.max(0, (iw * fit * scale - w) / 2);
    const limitY = Math.max(0, (ih * fit * scale - h) / 2);
    x = clamp(x, -limitX, limitX);
    y = clamp(y, -limitY, limitY);
    image.style.transform = "translate3d(" + x + "px," + y + "px,0) scale(" + scale + ")";
  }

  function resetZoom() {
    scale = 1; x = 0; y = 0; gesture = null; lastTap = null;
    image.style.removeProperty("transform");
  }

  function point(touch) {
    const r = stage.getBoundingClientRect();
    return { x: touch.clientX - r.left - r.width / 2, y: touch.clientY - r.top - r.height / 2 };
  }
  function pair(touches) {
    const a = point(touches[0]), b = point(touches[1]);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function beginPinch(touches) {
    gesture = { type: "pinch", ...pair(touches), startScale: scale, startX: x, startY: y };
    lastTap = null;
  }
  function beginSingle(touch, fromPinch = false) {
    gesture = { type: zoomed() ? "pan" : fromPinch ? "blocked" : "swipe",
      id: touch.identifier, px: touch.clientX, py: touch.clientY, startX: x, startY: y,
      moved: fromPinch, fromPinch };
  }
  function consume(event) { if (event.cancelable) event.preventDefault(); }
  stage.addEventListener("touchstart", event => {
    consume(event);
    if (event.touches.length >= 2) beginPinch(event.touches);
    else if (event.touches.length === 1) beginSingle(event.touches[0]);
  }, { passive: false });
  stage.addEventListener("touchmove", event => {
    consume(event);
    if (event.touches.length >= 2) {
      if (gesture?.type !== "pinch") beginPinch(event.touches);
      const now = pair(event.touches), g = gesture;
      scale = clamp(g.startScale * now.distance / g.distance, 1, maxScale);
      const factor = scale / g.startScale;
      // Preserve the original point between the fingers, including translation.
      x = now.x - (g.x - g.startX) * factor;
      y = now.y - (g.y - g.startY) * factor;
      if (!zoomed()) { scale = 1; x = 0; y = 0; }
      renderZoom();
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    if (gesture?.type === "pinch") beginSingle(touch, true);
    const g = gesture;
    if (!g || g.id !== touch.identifier) return;
    const dx = touch.clientX - g.px, dy = touch.clientY - g.py;
    if (Math.hypot(dx, dy) > 10) { g.moved = true; lastTap = null; }
    if (g.type === "pan") {
      x = g.startX + dx; y = g.startY + dy; renderZoom();
    } else if (g.type === "swipe" && Math.abs(dy) > 15 && Math.abs(dy) > Math.abs(dx)) {
      g.type = "blocked";
    }
  }, { passive: false });
  stage.addEventListener("touchend", event => {
    consume(event);
    if (event.touches.length >= 2) { beginPinch(event.touches); return; }
    if (event.touches.length === 1) {
      // Seamlessly continue the same pinch as a one-finger pan.
      beginSingle(event.touches[0], true);
      return;
    }
    const g = gesture;
    gesture = null;
    if (!g || g.type === "pinch" || g.fromPinch) return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === g.id);
    if (!touch) return;
    const dx = touch.clientX - g.px, dy = touch.clientY - g.py;
    if (g.type === "swipe" && !zoomed() && Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      lastTap = null; step(dx < 0 ? 1 : -1); return;
    }
    if (g.type === "blocked" || g.moved || Math.hypot(dx, dy) > 10) { lastTap = null; return; }
    const now = Date.now(), p = point(touch);
    if (lastTap && now - lastTap.time <= 350 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) <= 32) {
      lastTap = null;
      if (zoomed()) resetZoom();
      else {
        scale = 2.5;
        x = p.x * (1 - scale); y = p.y * (1 - scale);
        renderZoom();
      }
    } else lastTap = { ...p, time: now };
  }, { passive: false });
  stage.addEventListener("touchcancel", () => { gesture = null; lastTap = null; });
  image.addEventListener("load", () => { if (zoomed()) renderZoom(); });
  window.addEventListener("resize", () => { if (viewer.open) { gesture = null; lastTap = null; renderZoom(); } });

  viewer.addEventListener("close", () => {
    opener?.focus({ preventScroll: true });
    image.removeAttribute("src");
    resetZoom();
  });
}());
