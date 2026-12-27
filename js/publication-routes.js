(function () {
  "use strict";

  const bases = { news: "/news/", event: "/calendar/event/", album: "/gallery/" };
  const publishedIds = /* GENERATED_PUBLICATION_IDS */ { news: [], event: [], album: [] };

  function href(kind, id) {
    const value = String(id);
    return /^[1-9]\d*$/.test(value) && publishedIds[kind]?.includes(Number(value))
      ? bases[kind] + value + "/"
      : kind === "album" ? "/gallery/#album-" + encodeURIComponent(value) : bases[kind] + "?id=" + encodeURIComponent(value);
  }

  const path = location.pathname.replace(/index\.html$/, "");
  const kind = Object.keys(bases).find((key) => bases[key] === path);
  const url = new URL(location.href);
  const ids = url.searchParams.getAll("id");
  const albumHash = kind === "album" && url.hash.match(/^#album-([1-9]\d*)$/);
  const id = albumHash ? albumHash[1] : ids[0];
  const redirecting = Boolean(kind && (albumHash || ids.length === 1) && /^[1-9]\d*$/.test(id)
    && publishedIds[kind]?.includes(Number(id)));

  window.FFTO_PUBLICATIONS = { href, redirecting };
  if (redirecting) {
    url.pathname = href(kind, id);
    url.searchParams.delete("id");
    if (albumHash) url.hash = "";
    location.replace(url.href);
  }
})();
