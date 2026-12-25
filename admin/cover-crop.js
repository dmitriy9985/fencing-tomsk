(() => {
  "use strict";

  window.createCoverCropEditor = function (root, { defaults, onChange }) {
    const cover = window.FFTOCover;
    const frame = root.querySelector(".cover-crop-frame");
    const image = frame.querySelector("img");
    const sliders = [...root.querySelectorAll('input[type="range"]')];
    let position = defaults;
    let original = defaults;
    let drag;

    function update(values) {
      position = values.map(value => Math.min(100, Math.max(0, Math.round(value))));
      sliders.forEach((slider, axis) => { slider.value = position[axis]; });
      cover.apply(image, position);
    }

    sliders.forEach(slider => slider.addEventListener("input", () => {
      update(sliders.map(input => Number(input.value)));
      onChange();
    }));
    root.querySelector("button").addEventListener("click", () => {
      update(defaults);
      onChange();
    });

    frame.addEventListener("pointerdown", event => {
      if (drag || !event.isPrimary || event.button !== 0 || !image.naturalWidth) return;
      const { width, height } = image.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      drag = {
        id: event.pointerId, start: [event.clientX, event.clientY], position,
        overflow: [image.naturalWidth * scale - width, image.naturalHeight * scale - height]
      };
      frame.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    frame.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      const pointer = [event.clientX, event.clientY];
      if (!drag.overflow.some(size => size > 1)) return;
      const next = drag.position.map((value, axis) => drag.overflow[axis] > 1
        ? value - (pointer[axis] - drag.start[axis]) * 100 / drag.overflow[axis] : value);
      update(next);
      onChange();
    });
    frame.addEventListener("lostpointercapture", () => { drag = null; });

    return {
      show(source, stored) {
        drag = null;
        original = cover.valid(stored) ? stored : defaults;
        update(original);
        root.hidden = !source;
        if (source) image.src = source;
        else image.removeAttribute("src");
      },
      restore(stored){ update(cover.valid(stored)?stored:defaults); },
      value: () => position.every((value, axis) => value === defaults[axis]) ? null : position,
      changed: () => position.some((value, axis) => value !== original[axis])
    };
  };
})();
