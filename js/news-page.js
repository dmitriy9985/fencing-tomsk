(function () {
  "use strict";

  const PAGE_SIZE = 12;
  // Generated detail pages have a hidden list placeholder without data-mode.
  const container = document.querySelector("#news-list");
  const detailContainer = document.querySelector("#news-detail");
  const config = window.SUPABASE_CONFIG;
  const staticId = document.body.dataset.publicationId;
  const publications = window.FFTO_PUBLICATIONS;
  const requestedId = staticId || new URLSearchParams(window.location.search).get("id");

  if (!container || !detailContainer || publications?.redirecting) {
    return;
  }

  if (requestedId !== null) {
    if (!staticId) enterDetailMode();
    else if (window.FFTONewsShare) detailContainer.querySelector(".news-detail-header")?.append(window.FFTONewsShare.button(staticId));
  } else {
    enterListMode();
  }

  if (!isConfigured(config)
    || !window.supabase || typeof window.supabase.createClient !== "function") {
    if (staticId) return;
    if (requestedId !== null) {
      renderDetailError();
    } else {
      showArchiveFallback();
    }
    return;
  }

  const client = window.supabase.createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  if (staticId) {
    // The full published article is generated at build time. Refresh only its
    // partner block from the current public relations, preserving existing
    // markup and the snapshot on any API failure.
    loadRelatedResults(staticId, true).catch(error => console.warn("Не удалось обновить партнёров новости.", error));
    return;
  }

  let archiveGrid = null;
  let loadMoreButton = null;
  let nextArchiveOffset = 0;
  let loadingMore = false;
  const archivePositionKey = "ffto-news-archive-v1";
  let archiveReturn = null;
  if (requestedId === null) {
    try { archiveReturn = JSON.parse(sessionStorage.getItem(archivePositionKey) || "null"); sessionStorage.removeItem(archivePositionKey); } catch { /* Optional tab-local state. */ }
    container.addEventListener("click", event => {
      const link = event.target.closest("a.news-card-link");
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
      try { sessionStorage.setItem(archivePositionKey, JSON.stringify({offset: nextArchiveOffset, y: window.scrollY, href: link.getAttribute("href")})); } catch { /* Navigation remains native. */ }
    });
  }

  start(requestedId);

  async function start(newsId) {
    try {
      if (newsId !== null) {
        await loadNewsDetail(newsId);
      } else {
        await loadNewsArchive();
      }
    } catch (error) {
      if (newsId !== null) {
        if (!staticId) renderDetailError();
        console.warn("Не удалось загрузить полную новость.", error);
      } else {
        showArchiveFallback();
        console.warn("Не удалось загрузить новости. Показан статический fallback.", error);
      }
    }
  }

  function enterListMode() {
    document.body.classList.remove("news-detail-mode");
    container.hidden = false;
    detailContainer.hidden = true;
  }

  function showArchiveFallback() {
    const notice = document.querySelector("#news-list-notice");
    if (notice) notice.hidden = false;
  }

  function enterDetailMode() {
    document.body.classList.add("news-detail-mode");
    container.hidden = true;
    detailContainer.hidden = false;
    detailContainer.replaceChildren(
      createEmptyState("Загружаем новость…", "news-detail-loading")
    );
    window.scrollTo(0, 0);
  }

  async function loadNewsArchive() {
    const initialOffset = Math.min(1200, Math.max(PAGE_SIZE + 1, Number(archiveReturn?.offset) || 0));
    const result = await fetchNewsRange(0, initialOffset);
    if (result.length === 0) {
      container.replaceChildren(createEmptyState("Пока нет опубликованных новостей."));
      return;
    }

    const featured = createFeaturedNews(result[0]);
    const archiveItems = result.slice(1, initialOffset);
    const fragment = document.createDocumentFragment();
    fragment.append(featured);

    if (archiveItems.length > 0) {
      const archive = document.createElement("section");
      archive.className = "news-archive";

      const heading = document.createElement("div");
      heading.className = "news-archive-heading";
      const eyebrow = document.createElement("p");
      eyebrow.className = "kicker kicker-light";
      eyebrow.textContent = "Архив федерации";
      const title = document.createElement("h2");
      title.textContent = "Все новости";
      heading.append(eyebrow, title);

      archiveGrid = document.createElement("div");
      archiveGrid.className = "news-archive-grid";
      archiveItems.forEach((item) => archiveGrid.append(createNewsCard(item)));
      archive.append(heading, archiveGrid);
      fragment.append(archive);
    }

    const hasMore = result.length > initialOffset;
    nextArchiveOffset = Math.min(result.length, initialOffset);
    if (hasMore) {
      const loadMoreWrap = document.createElement("div");
      loadMoreWrap.className = "news-load-more-wrap";
      loadMoreButton = createLoadMoreButton();
      loadMoreWrap.append(loadMoreButton);
      fragment.append(loadMoreWrap);
    }

    container.replaceChildren(fragment);
    if (archiveReturn && Number.isFinite(archiveReturn.y)) {
      requestAnimationFrame(() => {
        const link = [...container.querySelectorAll("a.news-card-link")].find(a => a.getAttribute("href") === archiveReturn.href);
        if (link) link.focus({ preventScroll: true });
        window.scrollTo(0, Math.max(0, archiveReturn.y));
      });
    }
  }

  async function loadMoreNews() {
    if (loadingMore || !archiveGrid || !loadMoreButton) {
      return;
    }

    loadingMore = true;
    loadMoreButton.disabled = true;
    loadMoreButton.textContent = "Загружаем…";

    try {
      const result = await fetchNewsRange(nextArchiveOffset, nextArchiveOffset + PAGE_SIZE);
      const nextItems = result.slice(0, PAGE_SIZE);
      nextItems.forEach((item) => archiveGrid.append(createNewsCard(item)));
      nextArchiveOffset += nextItems.length;

      if (result.length <= PAGE_SIZE || nextItems.length === 0) {
        loadMoreButton.parentElement.remove();
        loadMoreButton = null;
      } else {
        loadMoreButton.disabled = false;
        loadMoreButton.textContent = "Загрузить ещё новости";
      }
    } catch (error) {
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = "Повторить загрузку";
      console.warn("Не удалось загрузить следующую страницу новостей.", error);
    } finally {
      loadingMore = false;
    }
  }

  async function fetchNewsRange(from, to) {
    const result = await window.FFTOCover.readNews(fields => client
      .from("news")
      .select(fields)
      .eq("published", true)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, to), "id,title,date,date_label,summary,content,image_url,created_at");

    if (result.error) {
      throw result.error;
    }
    if (!Array.isArray(result.data)) {
      throw new Error("Получен некорректный ответ для новостей.");
    }
    return result.data;
  }

  async function loadNewsDetail(rawId) {
    if (!/^\d+$/.test(rawId) || Number(rawId) < 1) {
      renderNotFound();
      return;
    }

    const query = fields => client.from("news").select(fields).eq("published", true).eq("id", rawId).maybeSingle();
    const baseFields = "id,title,date,date_label,summary,content,image_url,created_at";
    const newsResult = await window.FFTOCover.readNews(query, baseFields, { blocks: true });

    if (newsResult.error) {
      throw newsResult.error;
    }
    if (!newsResult.data) {
      renderNotFound();
      return;
    }

    let photos = [];
    try {
      const photoResult = await client
        .from("news_photos")
        .select("id,news_id,image_url,image_path,caption,alt_text,sort_order,created_at")
        .eq("news_id", rawId)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });

      if (photoResult.error) {
        throw photoResult.error;
      }
      photos = Array.isArray(photoResult.data) ? photoResult.data : [];
    } catch (error) {
      // Основной материал остаётся доступным, даже если фотогалерея временно недоступна.
      console.warn("Не удалось загрузить дополнительные фотографии новости.", error);
    }

    renderNewsDetail(newsResult.data, photos);
    loadRelatedResults(rawId).catch(error => console.warn("Не удалось загрузить связанные результаты.", error));
  }

  async function loadRelatedResults(rawId, partnerOnly = false) {
    const partners = window.FFTOCompetitionPartners;
    const related = await partners.read(fields => client.from("competition_results")
      .select(fields)
      .eq("published", true).eq("event.published", true).eq("event.albums.published", true).eq("news_id", rawId),
      "id,competition_date,event:competition_events(id,albums:gallery_albums(id,title)" + partners.relation + ")");
    if (related.error || !Array.isArray(related.data)) return;
    const article = detailContainer.querySelector("article");
    if (!article) return;
    if (!partnerOnly && related.data.length) {
      const { appendCompetitionLinks, newsCompetitionLinks, groupRelatedResults } = await import("./competition-links.mjs?v=news-related-order");
      const links = newsCompetitionLinks(groupRelatedResults(related.data), publications?.href);
      appendCompetitionLinks(article, links, { before: article.querySelector(".news-protocol-nav, .news-detail-cover, .news-detail-content"), heading: true });
    }
    // A successful empty response removes a stale snapshot; API errors retain it.
    article.querySelector(":scope > .event-partners")?.remove();
    partners.append(article, partners.linksForEvents(related.data.map(row => row.event)), config.url);
  }

  function firstThesis(item) {
    const plain = window.FFTOMarkdown.plainText(newsSummary(item)).trim();
    // Preserve a whole first paragraph/sentence instead of cutting through a phrase.
    const paragraph = plain.split(/\n\s*\n/u)[0] || "";
    const sentence = paragraph.match(/^.*?[.!?](?=\s+[А-ЯЁA-Z]|$)/u)?.[0];
    return sentence?.length >= 45 ? sentence : paragraph;
  }

  function createListingCard(item, featured) {
    const article = document.createElement("article");
    article.className = featured ? "news-page-featured" : "news-card";
    const anchor = document.createElement("a");
    anchor.className = "news-card-link";
    anchor.href = publications?.href("news", item.id) || `/news/?id=${encodeURIComponent(String(item.id))}`;
    const imageUrl = resolveUrl(item.image_url);
    if (imageUrl) {
      const media = document.createElement("figure");
      media.className = featured ? "news-page-featured-media" : "news-card-media";
      appendCover(media, item, !featured);
      anchor.append(media);
    } else article.classList.add("news-card-text-only");
    const body = document.createElement("div");
    body.className = featured ? "news-page-featured-body" : "news-card-body";
    body.append(createNewsTime(item));
    const title = document.createElement(featured ? "h2" : "h3");
    title.textContent = item.title || "Без заголовка";
    body.append(title);
    if (featured) {
      const summary = document.createElement("p");
      summary.textContent = firstThesis(item);
      if (summary.textContent) body.append(summary);
    }
    const arrow = document.createElement("span");
    arrow.className = "news-read-link";
    arrow.innerHTML = '<span>Читать полностью</span><img src="/images/icons/arrow-right.svg" alt="" aria-hidden="true">';
    body.append(arrow);
    anchor.append(body);
    article.append(anchor);
    return article;
  }
  function createFeaturedNews(item) { return createListingCard(item, true); }
  function createNewsCard(item) { return createListingCard(item, false); }

  function photoLink(image) {
    const anchor = document.createElement("a");
    anchor.href = image.src;
    anchor.dataset.photoView = "";
    anchor.append(image);
    return anchor;
  }

  function appendCover(containerElement, item, lazy) {
    const imageUrl = resolveUrl(item.image_url);
    if (!imageUrl) {
      containerElement.append(createImagePlaceholder("news-cover-placeholder"));
      return;
    }

    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = item.title || "Фотография к новости";
    image.loading = lazy ? "lazy" : "eager";
    const media = containerElement.classList.contains("news-detail-cover") ? photoLink(image) : image;
    window.FFTOCover.applyNews(image, item.cover_fit, item.cover_position);
    if (media !== image) containerElement.dataset.newsCoverFit = image.dataset.newsCoverFit;
    image.addEventListener("error", () => {
      if (containerElement.closest(".news-card-link")) {
        containerElement.closest("article")?.classList.add("news-card-text-only");
        containerElement.remove();
      } else media.replaceWith(createImagePlaceholder("news-cover-placeholder"));
    }, { once: true });
    containerElement.append(media);
  }

  function createNewsTime(item) {
    const time = document.createElement("time");
    if (item.date) {
      time.dateTime = item.date;
    }
    time.textContent = item.date_label || formatLongDate(item.date);
    return time;
  }

  function createReadLink(id) {
    const link = document.createElement("a");
    link.className = "news-read-link";
    link.href = publications?.href("news", id) || `/news/?id=${encodeURIComponent(String(id))}`;
    const label = document.createElement("span");
    label.textContent = "Читать полностью";
    const arrow = document.createElement("img");
    arrow.src = "/images/icons/arrow-right.svg";
    arrow.alt = "";
    arrow.setAttribute("aria-hidden", "true");
    link.append(label, arrow);
    return link;
  }

  function createLoadMoreButton() {
    const button = document.createElement("button");
    button.className = "button news-load-more";
    button.type = "button";
    button.textContent = "Загрузить ещё новости";
    button.addEventListener("click", loadMoreNews);
    return button;
  }

  function renderNewsDetail(item, photos) {
    const article = document.createElement("article");
    article.className = "news-detail-article";

    const back = createBackLink();
    const header = document.createElement("header");
    header.className = "news-detail-header";
    header.append(createNewsTime(item));

    const title = document.createElement("h1");
    title.textContent = item.title || "Без заголовка";
    const summary = document.createElement("div");
    summary.className = "news-detail-summary";
    summary.innerHTML = window.FFTOMarkdown.render(newsSummary(item), { firstHeading: 2 });
    header.append(title, summary);

    const cover = document.createElement("figure");
    cover.className = "news-detail-cover";
    appendCover(cover, item, false);

    const content = document.createElement("div");
    content.className = "news-detail-content";
    const blocks = window.FFTONewsBlocks;
    const structured = blocks?.validate(item.content_blocks).ok;
    content.innerHTML = (structured && blocks.render(item.content_blocks, photos, {
      storageOrigin: config.url, title: item.title
    })) || window.FFTOMarkdown.render(item.content || item.summary) || "<p>Полный текст новости пока не добавлен.</p>";

    article.append(back, header);
    if (structured) { const protocolNav = blocks.protocolNavigation(item.content_blocks); if (protocolNav) header.insertAdjacentHTML("afterend", protocolNav); }
    if (cover.querySelector("a[data-photo-view]")) article.append(cover);
    article.append(content);
    if (!structured && photos.length > 0) {
      article.append(createAdditionalGallery(item, photos));
    }

    const photoLinks = article.querySelectorAll("a[data-photo-view]");
    if (photoLinks.length) addPhotoHint(photoLinks[0], photoLinks.length);
    container.hidden = true;
    if (window.FFTONewsShare) header.append(window.FFTONewsShare.button(item.id, window.FFTONewsShare.expected(item)));
    detailContainer.replaceChildren(article);
    detailContainer.hidden = false;
    document.title = `${item.title || "Новость"} · Федерация фехтования Томской области`;
  }

  function addPhotoHint(link, count) {
    const hint = document.createElement("span"); hint.className = "news-photo-hint"; hint.textContent = "⌕ Увеличить · " + count + " фото"; link.append(hint);
  }

  function createAdditionalGallery(item, photos) {
    const section = document.createElement("section");
    section.className = "news-detail-gallery";
    const title = document.createElement("h2");
    title.textContent = "Фотографии";

    const grid = document.createElement("div");
    grid.className = `news-detail-photo-grid photo-count-${Math.min(photos.length, 10)}`;
    photos.forEach((photo) => {
      const figure = document.createElement("figure");
      figure.className = "news-detail-photo";

      const imageUrl = resolveUrl(photo.image_url);
      if (imageUrl) {
        const image = document.createElement("img");
        image.src = imageUrl;
        image.alt = photo.alt_text || window.FFTOMarkdown.plainText(photo.caption) || item.title || "Дополнительная фотография";
        image.loading = "lazy";
        const link = photoLink(image);
        image.addEventListener("error", () => {
          link.replaceWith(createImagePlaceholder("news-detail-photo-placeholder"));
        }, { once: true });
        figure.append(link);
      } else {
        figure.append(createImagePlaceholder("news-detail-photo-placeholder"));
      }

      if (photo.caption) {
        const caption = document.createElement("figcaption");
        caption.innerHTML = window.FFTOMarkdown.inline(photo.caption);
        figure.append(caption);
      }
      grid.append(figure);
    });

    section.append(title, grid);
    return section;
  }

  function renderNotFound() {
    const state = document.createElement("div");
    state.className = "news-not-found";
    const kicker = document.createElement("p");
    kicker.className = "kicker kicker-light";
    kicker.textContent = "Архив федерации";
    const title = document.createElement("h1");
    title.textContent = "Новость не найдена";
    const text = document.createElement("p");
    text.textContent = "Возможно, материал был снят с публикации или адрес указан неверно.";
    state.append(kicker, title, text, createBackLink());

    container.hidden = true;
    detailContainer.replaceChildren(state);
    detailContainer.hidden = false;
    document.title = "Новость не найдена · Федерация фехтования Томской области";
  }

  function renderDetailError() {
    const state = document.createElement("div");
    state.className = "news-not-found";
    const kicker = document.createElement("p");
    kicker.className = "kicker kicker-light";
    kicker.textContent = "Архив федерации";
    const title = document.createElement("h1");
    title.textContent = "Не удалось загрузить новость";
    const text = document.createElement("p");
    text.textContent = "Проверьте подключение к интернету и попробуйте открыть материал ещё раз.";
    state.append(kicker, title, text, createBackLink());

    container.hidden = true;
    detailContainer.replaceChildren(state);
    detailContainer.hidden = false;
  }

  function createBackLink() {
    const link = document.createElement("a");
    link.className = "news-back-link";
    link.href = "/news/";
    link.textContent = "← Все новости";
    return link;
  }

  function newsSummary(item) {
    return String(item.summary || item.content || "").trim();
  }

  function createEmptyState(message, extraClass) {
    const state = document.createElement("p");
    state.className = `empty-state${extraClass ? ` ${extraClass}` : ""}`;
    state.textContent = message;
    return state;
  }

  function createImagePlaceholder(className) {
    const placeholder = document.createElement("div");
    placeholder.className = className;
    placeholder.setAttribute("aria-hidden", "true");
    return placeholder;
  }

  function resolveUrl(value) {
    if (!value) {
      return "";
    }
    try {
      const url = new URL(value, document.baseURI);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch (error) {
      return "";
    }
  }

  function formatLongDate(value) {
    if (!value) {
      return "";
    }
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }).format(date);
  }

  function isConfigured(value) {
    return Boolean(
      value
      && typeof value.url === "string"
      && typeof value.anonKey === "string"
      && value.url.startsWith("https://")
      && !value.url.includes("YOUR_SUPABASE")
      && value.anonKey.length > 20
      && !value.anonKey.includes("YOUR_SUPABASE")
    );
  }
}());
