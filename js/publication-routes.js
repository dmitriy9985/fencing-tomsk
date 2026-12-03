(function () {
  "use strict";

  const bases = { news: "/news/", event: "/calendar/event/" };
  const publishedIds = /* GENERATED_PUBLICATION_IDS */ { news: [], event: [] };

  function href(kind, id) {
    const value = String(id);
    return /^[1-9]\d*$/.test(value) && publishedIds[kind].includes(Number(value))
      ? bases[kind] + value + "/"
      : bases[kind] + "?id=" + encodeURIComponent(value);
  }

  const path = location.pathname.replace(/index\.html$/, "");
  const kind = Object.keys(bases).find((key) => bases[key] === path);
  const url = new URL(location.href);
  const ids = url.searchParams.getAll("id");
  const id = ids[0];
  const redirecting = Boolean(kind && ids.length === 1 && /^[1-9]\d*$/.test(id)
    && publishedIds[kind].includes(Number(id)));

  window.FFTO_PUBLICATIONS = { href, redirecting };
  if (redirecting) {
    url.pathname = href(kind, id);
    url.searchParams.delete("id");
    location.replace(url.href);
  }
})();
