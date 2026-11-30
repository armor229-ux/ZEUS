/* ============================================================
   Additive catalogue browser. This module never reads or changes
   the featured collection list or any user collection storage.
   TMDB search/discover is paged; details are fetched on selection.
   ============================================================ */
(function () {
  'use strict';

  const pageLimit = 500; // TMDB's public search/discover page ceiling.
  const partBatchSize = 20;
  const byId = (id) => document.getElementById(id);
  let catalogueState = null;
  let inspectorGeneration = 0;
  let inspectorOpener = null;

  document.addEventListener('DOMContentLoaded', () => {
    if (!byId('catalogue-search-form')) return;
    const note = byId('catalogue-js-note');
    if (note) note.hidden = true;
    byId('catalogue-search-form').addEventListener('submit', startCatalogueSearch);
    byId('catalogue-more').addEventListener('click', () => {
      if (catalogueState) loadCataloguePage(catalogueState, catalogueState.page + 1);
    });
    byId('catalogue-inspector-close').addEventListener('click', closeInspector);
  });

  function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  function sourceName(item, kind) {
    const name = item && (item.name || item.title || item.original_name || item.original_title);
    return typeof name === 'string' && name.trim() ? name.trim() : `Unnamed ${kind} (ID ${item && item.id})`;
  }

  function sourceIdentity(item) {
    // Company/network names can be identical for distinct TMDB records.
    const country = item && typeof item.origin_country === 'string' && /^[A-Z]{2}$/.test(item.origin_country)
      ? `${item.origin_country} · ` : '';
    return `${country}TMDB #${validId(item && item.id)}`;
  }

  function imagePath(value) {
    return typeof value === 'string' && /^\/[a-z0-9_-]+\.(?:png|jpe?g|webp|svg)$/i.test(value) ? value : null;
  }

  function imageElement(path, size, className) {
    const safe = imagePath(path);
    if (!safe) return null;
    const image = document.createElement('img');
    image.className = className;
    image.src = IMAGE_BASE_URL + size + safe;
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => image.remove(), { once: true });
    return image;
  }

  function isAnime(item) {
    const genres = Array.isArray(item && item.genre_ids) ? item.genre_ids
      : (Array.isArray(item && item.genres) ? item.genres.map((genre) => genre && genre.id) : []);
    return item && item.original_language === 'ja' && genres.some((genre) => Number(genre) === 16);
  }

  function mediaForMode(mode) { return mode === 'tv' || mode === 'anime-tv' ? 'tv' : 'movie'; }
  function animeMode(mode) { return mode === 'anime-movie' || mode === 'anime-tv'; }

  function safeTitle(item, type) {
    // List endpoints provide bare IDs and media fields; never let an
    // untrusted path, ID or date enter the shared card's HTML attributes.
    return Object.assign({}, item, {
      id: validId(item.id), media_type: type,
      poster_path: imagePath(item.poster_path), backdrop_path: imagePath(item.backdrop_path),
      release_date: /^\d{4}-\d{2}-\d{2}$/.test(item.release_date || '') ? item.release_date : '',
      first_air_date: /^\d{4}-\d{2}-\d{2}$/.test(item.first_air_date || '') ? item.first_air_date : ''
    });
  }

  function setStatus(element, message, retry) {
    element.replaceChildren(document.createTextNode(message));
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'catalogue-button';
      button.textContent = 'Try again';
      button.addEventListener('click', retry);
      element.append(' ', button);
    }
  }

  function totalPages(data) {
    const total = Number(data && data.total_pages);
    return Number.isFinite(total) && total > 0 ? Math.min(Math.floor(total), pageLimit) : 1;
  }

  function pageMessage(state, itemName, accepted) {
    const ceiling = state.rawPages > pageLimit ? ` TMDB exposes up to ${pageLimit} pages per query.` : '';
    if (!state.seen.size && state.page < state.total) return `No matching ${itemName} on this page. Load more to continue.${ceiling}`;
    if (!state.seen.size) return `No matching ${itemName} found.${ceiling}`;
    if (!accepted && state.page < state.total) return `No new ${itemName} on this page. Load more to continue.${ceiling}`;
    const singular = { titles: 'title', collections: 'collection', companies: 'company' };
    const label = state.seen.size === 1 ? singular[itemName] || itemName : itemName;
    return `Showing ${state.seen.size} ${label} · page ${state.page} of ${state.total}.${ceiling}`;
  }

  function scrollAndFocus(panel, heading) {
    const reduced = document.documentElement.hasAttribute('data-reduce-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (heading) {
      try { heading.focus({ preventScroll: true }); } catch (error) { heading.focus(); }
    }
    panel.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  }

  function restoreFocus(element, fallback) {
    if (element && element.isConnected) element.focus();
    else if (fallback) fallback.focus();
  }

  function makeCollectionCard(item) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'catalogue-result-card';
    button.dataset.collectionId = String(item.id);
    button.setAttribute('aria-controls', 'catalogue-inspector');
    const image = imageElement(imagePath(item.backdrop_path) || item.poster_path, BACKDROP_MD_SIZE, 'catalogue-result-art');
    if (image) button.appendChild(image);
    else {
      const placeholder = document.createElement('span');
      placeholder.className = 'catalogue-result-art';
      placeholder.setAttribute('aria-hidden', 'true');
      button.appendChild(placeholder);
    }
    const copy = document.createElement('span');
    copy.className = 'catalogue-result-copy';
    const kind = document.createElement('span');
    kind.className = 'catalogue-result-kind';
    kind.textContent = 'TMDB film collection';
    const name = document.createElement('span');
    name.className = 'catalogue-result-name';
    name.textContent = sourceName(item, 'collection');
    copy.append(kind, name);
    button.appendChild(copy);
    button.addEventListener('click', () => openCollection(item, button));
    return button;
  }

  function makeTitleTile(raw, type) {
    const item = safeTitle(raw, type);
    const tile = document.createElement('div');
    tile.className = 'catalogue-title-result';
    tile.dataset.mediaType = type;
    tile.dataset.titleId = String(item.id);
    tile.appendChild(createMovieCard(item));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'catalogue-button catalogue-title-credits';
    button.textContent = type === 'tv' ? 'Seasons & credits' : 'Collection & credits';
    button.setAttribute('aria-controls', 'catalogue-inspector');
    button.setAttribute('aria-label', `${button.textContent}: ${sourceName(item, type === 'tv' ? 'series' : 'film')}`);
    button.addEventListener('click', () => openTitle(item, button));
    tile.appendChild(button);
    return tile;
  }

  function startCatalogueSearch(event) {
    event.preventDefault();
    const mode = byId('catalogue-mode').value;
    const query = byId('catalogue-query').value.trim();
    catalogueState = null;
    inspectorGeneration += 1;
    byId('catalogue-inspector').hidden = true;
    byId('catalogue-results').replaceChildren();
    byId('catalogue-more').hidden = true;
    if (mode === 'collection' && !query) {
      setStatus(byId('catalogue-status'), 'Enter a collection name to search TMDB.');
      return;
    }
    const state = { mode, query, page: 0, total: 1, rawPages: 1, seen: new Set(), busy: false };
    catalogueState = state;
    loadCataloguePage(state, 1);
  }

  async function loadCataloguePage(state, page) {
    if (catalogueState !== state || state.busy || page > pageLimit) return;
    state.busy = true;
    const status = byId('catalogue-status');
    const more = byId('catalogue-more');
    more.disabled = true;
    setStatus(status, page === 1 ? 'Searching the catalogue…' : 'Loading more results…');
    const type = mediaForMode(state.mode);
    let endpoint;
    const params = { page, include_adult: 'false' };
    if (state.mode === 'collection') {
      endpoint = '/search/collection';
      params.query = state.query;
    } else if (state.query) {
      endpoint = `/search/${type}`;
      params.query = state.query;
    } else {
      endpoint = `/discover/${type}`;
      params.sort_by = 'popularity.desc';
      if (animeMode(state.mode)) { params.with_genres = 16; params.with_original_language = 'ja'; }
    }
    try {
      const data = await fetchFromTMDB(endpoint, params);
      if (catalogueState !== state) return;
      const list = Array.isArray(data && data.results) ? data.results : [];
      const fragment = document.createDocumentFragment();
      let accepted = 0;
      list.forEach((item) => {
        const id = validId(item && item.id);
        const key = `${state.mode === 'collection' ? 'collection' : type}:${id}`;
        if (!id || item.adult === true || state.seen.has(key)) return;
        if (animeMode(state.mode) && !isAnime(item)) return;
        state.seen.add(key);
        accepted += 1;
        fragment.appendChild(state.mode === 'collection' ? makeCollectionCard(item) : makeTitleTile(item, type));
      });
      byId('catalogue-results').appendChild(fragment);
      state.page = page;
      state.rawPages = Number(data && data.total_pages) || 1;
      state.total = totalPages(data);
      more.hidden = page >= state.total;
      setStatus(status, pageMessage(state, state.mode === 'collection' ? 'collections' : 'titles', accepted));
    } catch (error) {
      if (catalogueState !== state) return;
      setStatus(status, 'The catalogue could not be loaded.', () => loadCataloguePage(state, page));
      more.hidden = page === 1;
    } finally {
      if (catalogueState === state) { state.busy = false; more.disabled = false; }
    }
  }

  function prepareInspector(title, opener) {
    const disclosure = byId('catalogue-disclosure');
    const panel = byId('catalogue-inspector');
    if (opener && !panel.contains(opener)) inspectorOpener = opener;
    disclosure.open = true;
    panel.hidden = false;
    byId('catalogue-inspector-title').textContent = title;
    byId('catalogue-inspector-body').replaceChildren();
    scrollAndFocus(panel, byId('catalogue-inspector-title'));
    return ++inspectorGeneration;
  }

  function closeInspector() {
    inspectorGeneration += 1;
    byId('catalogue-inspector').hidden = true;
    restoreFocus(inspectorOpener, byId('catalogue-disclosure').querySelector('summary'));
    inspectorOpener = null;
  }

  function appendNote(container, text) {
    const note = document.createElement('p');
    note.className = 'catalogue-note';
    note.textContent = text;
    container.appendChild(note);
    return note;
  }

  function appendHeading(container, text) {
    const heading = document.createElement('h4');
    heading.textContent = text;
    container.appendChild(heading);
  }

  function appendTitleLink(container, item, type) {
    const link = document.createElement('a');
    link.className = 'catalogue-inspector-link';
    link.href = `${type === 'tv' ? 'tv' : 'movie'}.html?id=${validId(item.id)}`;
    link.textContent = type === 'tv' ? 'Open series details' : 'Open film details';
    container.appendChild(link);
  }

  async function openTitle(item, opener) {
    const type = item.media_type === 'tv' ? 'tv' : 'movie';
    const id = validId(item.id);
    if (!id) return;
    const generation = prepareInspector(sourceName(item, type === 'tv' ? 'series' : 'film'), opener);
    const body = byId('catalogue-inspector-body');
    const status = appendNote(body, 'Loading official credits…');
    try {
      const detail = await fetchFromTMDB(`/${type}/${id}`);
      if (generation !== inspectorGeneration) return;
      body.replaceChildren();
      byId('catalogue-inspector-title').textContent = sourceName(detail, type === 'tv' ? 'series' : 'film');
      appendTitleLink(body, item, type);
      if (type === 'movie') {
        appendHeading(body, 'Film collection');
        const collection = detail && detail.belongs_to_collection;
        if (collection && validId(collection.id)) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'catalogue-credit';
          button.dataset.collectionId = String(collection.id);
          button.textContent = sourceName(collection, 'collection');
          button.addEventListener('click', () => openCollection(collection, button));
          body.appendChild(button);
        } else appendNote(body, 'No official film collection is listed for this title.');
      } else {
        appendHeading(body, 'Seasons of this series');
        const seen = new Set();
        const seasons = (Array.isArray(detail && detail.seasons) ? detail.seasons : []).filter((season) => {
          const number = season && season.season_number;
          if (!Number.isInteger(number) || number < 0 || seen.has(number)) return false;
          seen.add(number);
          return true;
        });
        if (seasons.length) {
          const list = document.createElement('ul');
          list.className = 'catalogue-seasons';
          seasons.forEach((season) => {
            const row = document.createElement('li');
            const number = season.season_number;
            const name = typeof season.name === 'string' && season.name.trim() ? season.name.trim() : `Season ${number}`;
            const count = season.episode_count;
            row.textContent = name + (Number.isInteger(count) && count >= 0
              ? ` · ${count} episode${count === 1 ? '' : 's'}` : '');
            list.appendChild(row);
          });
          body.appendChild(list);
        } else appendNote(body, 'No seasons are listed for this series.');
        appendNote(body, 'These are seasons of this series, not inferred links to other shows.');
      }
      appendCredits(body, detail && detail.production_companies, 'company', type);
      if (type === 'tv') appendCredits(body, detail && detail.networks, 'network', type);
    } catch (error) {
      if (generation !== inspectorGeneration) return;
      setStatus(status, 'Credits could not be loaded.', () => openTitle(item, opener));
    }
  }

  function appendCredits(container, records, kind, preferredType) {
    appendHeading(container, kind === 'company' ? 'Production companies' : 'TV networks');
    const seen = new Set();
    const list = (Array.isArray(records) ? records : []).filter((entry) => {
      const id = validId(entry && entry.id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (!list.length) {
      appendNote(container, kind === 'company' ? 'No production companies are listed.' : 'No networks are listed.');
      return;
    }
    const group = document.createElement('div');
    group.className = 'catalogue-credits';
    list.forEach((entry) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'catalogue-credit';
      button.dataset.studioKind = kind;
      button.dataset.studioId = String(entry.id);
      const name = document.createElement('span');
      name.className = 'catalogue-credit-name';
      name.textContent = sourceName(entry, kind);
      const identity = document.createElement('span');
      identity.className = 'catalogue-credit-meta';
      identity.textContent = sourceIdentity(entry);
      button.append(name, ' ', identity);
      button.setAttribute('aria-controls', 'studio-panel');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => document.dispatchEvent(new CustomEvent('zeus-open-studio-credit', {
        detail: { entry, kind, opener: button, preferredType }
      })));
      group.appendChild(button);
    });
    container.appendChild(group);
  }

  async function openCollection(collection, opener) {
    const id = validId(collection && collection.id);
    if (!id) return;
    const generation = prepareInspector(sourceName(collection, 'collection'), opener);
    const body = byId('catalogue-inspector-body');
    const status = appendNote(body, 'Loading collection members…');
    try {
      const detail = await fetchFromTMDB(`/collection/${id}`);
      if (generation !== inspectorGeneration) return;
      body.replaceChildren();
      byId('catalogue-inspector-title').textContent = sourceName(detail, 'collection');
      appendNote(body, 'Official members from this TMDB collection.');
      const seen = new Set();
      const parts = (Array.isArray(detail && detail.parts) ? detail.parts : []).filter((part) => {
        const partId = validId(part && part.id);
        const type = part && part.media_type === 'tv' ? 'tv' : 'movie';
        const key = `${type}:${partId}`;
        if (!partId || part.adult === true || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!parts.length) { appendNote(body, 'No collection members are available.'); return; }
      const grid = document.createElement('div');
      grid.className = 'catalogue-results catalogue-title-results catalogue-parts';
      body.appendChild(grid);
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'catalogue-button catalogue-more';
      more.textContent = 'Show more members';
      body.appendChild(more);
      let shown = 0;
      const appendBatch = () => {
        const fragment = document.createDocumentFragment();
        parts.slice(shown, shown + partBatchSize).forEach((part) => {
          fragment.appendChild(makeTitleTile(part, part.media_type === 'tv' ? 'tv' : 'movie'));
        });
        shown = Math.min(shown + partBatchSize, parts.length);
        grid.appendChild(fragment);
        more.hidden = shown >= parts.length;
      };
      more.addEventListener('click', appendBatch);
      appendBatch();
    } catch (error) {
      if (generation !== inspectorGeneration) return;
      setStatus(status, 'This collection could not be loaded.', () => openCollection(collection, opener));
    }
  }

})();
