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
    if (!list) return;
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
  let swipe;
  const zoomed = () => (window.visualViewport?.scale || 1) > 1.01;
  viewer.addEventListener("touchstart", event => {
    if (event.touches.length > 1) swipe = null;
  }, { passive: true, capture: true });
  image.addEventListener("touchstart", event => {
    swipe = event.touches.length === 1 && !zoomed() ? event.touches[0] : null;
  }, { passive: true });
  image.addEventListener("touchmove", event => {
    // Once a gesture becomes a pinch or zoom-pan, it cannot turn into a swipe.
    if (!swipe || event.touches.length !== 1 || zoomed()) { swipe = null; return; }
    const touch = event.touches[0];
    const dx = Math.abs(touch.clientX - swipe.clientX);
    const dy = Math.abs(touch.clientY - swipe.clientY);
    if (dy > 15 && dy > dx) swipe = null;
  }, { passive: true });
  image.addEventListener("touchcancel", () => { swipe = null; });
  image.addEventListener("touchend", event => {
    if (!swipe || event.touches.length || zoomed()) { swipe = null; return; }
    const touch = [...event.changedTouches].find(item => item.identifier === swipe.identifier);
    if (touch) {
      const dx = touch.clientX - swipe.clientX;
      const dy = touch.clientY - swipe.clientY;
      if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    }
    swipe = null;
  }, { passive: true });

  viewer.addEventListener("close", () => {
    opener?.focus({ preventScroll: true });
    image.removeAttribute("src");
    swipe = null;
  });
}());
