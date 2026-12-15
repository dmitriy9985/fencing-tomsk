(function () {
  "use strict";

  const albums = document.getElementById("gallery-albums");
  const viewer = document.getElementById("gallery-viewer");
  function showAlbumRoute() {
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
    if (event.target === viewer) viewer.close();
  });
  viewer.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    }
  });
  let swipe;
  image.addEventListener("touchstart", event => {
    swipe = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  image.addEventListener("touchcancel", () => { swipe = null; });
  image.addEventListener("touchend", event => {
    if (!swipe || event.touches.length) return;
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
