const equipmentPage = document.querySelector('.equipment-content');
const equipmentLightbox = document.querySelector('.equipment-lightbox');

if (equipmentPage && equipmentLightbox?.showModal) {
  const preview = equipmentLightbox.querySelector('img');
  const title = equipmentLightbox.querySelector('#equipment-lightbox-title');
  let opener;

  equipmentPage.querySelectorAll('.equipment-zoom').forEach((link) => {
    const thumbnail = link.querySelector('img');
    link.setAttribute('aria-label', 'Увеличить фото — ' + thumbnail.alt);
    link.setAttribute('aria-haspopup', 'dialog');
  });

  equipmentPage.addEventListener('click', (event) => {
    const link = event.target.closest('.equipment-zoom');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    const thumbnail = link.querySelector('img');
    opener = link;
    title.textContent = thumbnail.alt;
    preview.src = link.href;
    preview.after(...Array.from(link.querySelectorAll('.equipment-marker'), (marker) => marker.cloneNode(true)));
    equipmentLightbox.showModal();
  });

  equipmentLightbox.addEventListener('click', (event) => {
    if (event.target !== equipmentLightbox) return;
    const bounds = equipmentLightbox.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) {
      equipmentLightbox.close();
    }
  });

  equipmentLightbox.addEventListener('close', () => {
    preview.removeAttribute('src');
    equipmentLightbox.querySelectorAll('.equipment-marker').forEach((marker) => marker.remove());
    opener?.focus();
  });
}
