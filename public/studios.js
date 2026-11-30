/* Source-backed studios and networks.  IDs, names and unmodified logo paths
   are TMDB company/network records; these are credits, not availability. */
(function () {
  'use strict';

  // The existing featured network records, plus verified company details from
  // the same catalog. TMDB has no endpoint that enumerates all networks.
  const brands = [
    { kind: 'network', id: 213, name: 'Netflix', logo: '/wwemzKWzjKYJFfCeiB57q3r4Bcm.png' },
    { kind: 'network', id: 2739, name: 'Disney+', logo: '/1edZOYAfoyZyZ3rklNSiUpXX30Q.png' },
    { kind: 'network', id: 1024, name: 'Prime Video', logo: '/w7HfLNm9CWwRmAMU58udl2L7We7.png' },
    { kind: 'network', id: 2552, name: 'Apple TV', logo: '/bngHRFi794mnMq34gfVcm9nDxN1.png' },
    { kind: 'network', id: 3186, name: 'HBO Max', logo: '/nmU0UMDJB3dRRQSTUqawzF2Od1a.png' },
    { kind: 'network', id: 4330, name: 'Paramount+', logo: '/fi83B1oztoS47xxcemFdPMhIzK.png' },
    { kind: 'network', id: 453, name: 'Hulu', logo: '/pqUTCleNUiTLAVlelGxUgWn1ELh.png' },
    { kind: 'company', id: 2, name: 'Walt Disney Pictures', logo: '/wdrCwmRnLFJhEoH8GSfymY85KHT.png' },
    { kind: 'company', id: 174, name: 'Warner Bros. Pictures', logo: '/zhD3hhtKB5qyv7ZeL4uLpNxgMVU.png' },
    { kind: 'company', id: 33, name: 'Universal Pictures', logo: '/8lvHyhjr8oUKOOy2dKXoALWKdp0.png' },
    { kind: 'company', id: 420, name: 'Marvel Studios', logo: '/mIkZDuulwMPzESbzF9lg3rD8CcO.png' },
    { kind: 'company', id: 3, name: 'Pixar', logo: '/1TjvGVDMYsj6JBxOAkUHpPEwLf7.png' },
    { kind: 'company', id: 5542, name: 'Toei Animation', logo: '/ayE4LIqoAWotavo7xdvYngwqGML.png' },
    { kind: 'company', id: 10342, name: 'Studio Ghibli', logo: '/uFuxPEZRUcBTEiYIxjHJq62Vr77.png' },
    { kind: 'company', id: 4, name: 'Paramount Pictures', logo: '/jay6WcMgagAklUt7i9Euwj1pzTF.png' }
  ];
  const limit = 500; // TMDB's documented search/discover page ceiling.
  const hoverDelay = 220;
  const cache = new Map(); // A page is fetched once per brand/type; failures remain retryable.
  let active = null;
  let pinned = false;
  let timer = 0;
  let leaveTimer = 0;
  let suppressFocus = false;
  let shownEntry = null;
  let shownCount = 0;
  const byId = (id) => document.getElementById(id);

  document.addEventListener('DOMContentLoaded', () => {
    const section = byId('section-studios');
    const rail = byId('studio-featured');
    const panel = byId('studio-panel');
    if (!section || !rail || !panel) return;

    // Continue Watching is conditional. Keep the other shelves in their
    // original order while making this the third *visible* content section.
    const resume = byId('section-continue');
    const placeSection = () => {
      const sections = Array.from(section.parentElement.children).filter((node) =>
        node.tagName === 'SECTION' && node !== section && !node.hidden);
      if (sections.length < 2) return;
      const before = sections[1].nextElementSibling;
      if (before !== section) section.parentElement.insertBefore(section, before);
    };
    placeSection();
    if (resume && window.MutationObserver) new MutationObserver(placeSection).observe(resume, { attributes: true, attributeFilter: ['hidden'] });

    const fragment = document.createDocumentFragment();
    brands.forEach((brand) => fragment.appendChild(makeCard(brand)));
    rail.appendChild(fragment);
    rail.dispatchEvent(new Event('zeus-row-content'));

    rail.addEventListener('focusin', (event) => {
      const card = event.target.closest('.studio-card');
      if (!card || !rail.contains(card)) return;
      const bounds = card.getBoundingClientRect(), railBounds = rail.getBoundingClientRect();
      if (bounds.left < railBounds.left + 8 || bounds.right > railBounds.right - 8) {
        rail.scrollBy({ left: bounds.left - railBounds.left - 8, behavior: 'auto' });
      }
    });
    section.addEventListener('pointerenter', () => clearTimeout(leaveTimer));
    section.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'touch') return;
      clearTimeout(timer);
      clearTimeout(leaveTimer);
      leaveTimer = window.setTimeout(() => {
        if (!pinned && !section.contains(document.activeElement)) close(false);
      }, 400);
    });
    section.addEventListener('focusout', () => {
      window.setTimeout(() => {
        if (!pinned && !section.contains(document.activeElement) && !section.matches(':hover')) close(false);
      }, 0);
    });
    byId('studio-media-filter').addEventListener('change', () => {
      if (!active) return;
      active.entry = getEntry(active.brand, byId('studio-media-filter').value);
      render();
      if (!active.entry.page && !active.entry.busy) loadPage(active.entry, 1);
    });
    byId('studio-titles-more').addEventListener('click', () => {
      if (active) loadPage(active.entry, active.entry.page + 1);
    });
    byId('studio-panel-close').addEventListener('click', () => close(true));
    // Existing catalogue credits may name companies or networks outside the
    // featured rail. Browse their exact source IDs without a company-search UI.
    document.addEventListener('zeus-open-studio-credit', (event) => {
      const { entry, kind, opener, preferredType } = event.detail || {};
      const id = Number(entry && entry.id);
      if (!Number.isSafeInteger(id) || id < 1 || !['company', 'network'].includes(kind) || !opener) return;
      const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : `Unnamed ${kind} (ID ${id})`;
      if (active) close(false);
      open({ kind, id, name }, opener, true, preferredType);
      panel.scrollIntoView({ block: 'start', behavior: 'auto' });
      const heading = byId('studio-panel-title');
      try { heading.focus({ preventScroll: true }); } catch (error) { heading.focus(); }
    });
    document.addEventListener('pointerdown', (event) => {
      if (active && pinned && !section.contains(event.target)) close(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && active && section.contains(event.target)) {
        event.preventDefault();
        close(true);
      }
    });
  });

  function makeCard(brand) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'studio-card';
    button.dataset.studioKind = brand.kind;
    button.dataset.studioId = String(brand.id);
    button.setAttribute('aria-controls', 'studio-panel');
    button.setAttribute('aria-expanded', 'false');
    const box = document.createElement('span');
    box.className = 'studio-logo-box';
    box.setAttribute('aria-hidden', 'true');
    const logo = document.createElement('img');
    logo.className = 'studio-logo';
    logo.src = IMAGE_BASE_URL + 'w185' + brand.logo;
    logo.alt = '';
    logo.loading = 'lazy';
    logo.decoding = 'async';
    logo.addEventListener('error', () => logo.remove(), { once: true });
    box.appendChild(logo);
    const name = document.createElement('span');
    name.className = 'studio-card-name';
    name.textContent = brand.name;
    button.append(box, name);
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      schedule(brand, button, hoverDelay);
    });
    button.addEventListener('pointerleave', () => clearTimeout(timer));
    button.addEventListener('focus', () => {
      if (!suppressFocus) schedule(brand, button, 80);
    });
    button.addEventListener('click', (event) => {
      clearTimeout(timer);
      if (active && active.card === button && pinned) { close(false); return; }
      open(brand, button, true);
      if (event.detail === 0) {
        try { byId('studio-panel-title').focus({ preventScroll: true }); } catch (error) { byId('studio-panel-title').focus(); }
      } else if (window.matchMedia && window.matchMedia('(hover: none)').matches) {
        byId('studio-panel').scrollIntoView({ block: 'nearest', behavior: 'auto' });
      }
    });
    return button;
  }

  function schedule(brand, card, delay) {
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    if (active && (active.card === card || pinned)) return;
    timer = window.setTimeout(() => open(brand, card, false), delay);
  }

  function open(brand, card, pin, preferredType) {
    if (active && active.card !== card) active.card.setAttribute('aria-expanded', 'false');
    pinned = pin || (active && active.card === card && pinned) || false;
    if (active && active.card === card) return;
    const filter = byId('studio-media-filter');
    filter.replaceChildren();
    const choices = brand.kind === 'network'
      ? [['tv', 'Series'], ['anime-tv', 'Anime series']]
      : [['movie', 'Films'], ['tv', 'Series'], ['anime-movie', 'Anime films'], ['anime-tv', 'Anime series']];
    choices.forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value; option.textContent = label; filter.appendChild(option);
    });
    if (preferredType && choices.some(([value]) => value === preferredType)) filter.value = preferredType;
    active = { brand, card, entry: getEntry(brand, filter.value) };
    card.setAttribute('aria-expanded', 'true');
    byId('studio-panel').hidden = false;
    byId('studio-panel-title').textContent = brand.name;
    byId('studio-panel-note').textContent = brand.kind === 'network'
      ? 'Series associated with this network on TMDB, not a streaming availability list.'
      : 'Productions credited to this company on TMDB, not a streaming availability list.';
    shownEntry = null;
    shownCount = 0;
    byId('studio-titles').replaceChildren();
    render();
    if (!active.entry.page && !active.entry.busy) loadPage(active.entry, 1);
  }

  function close(restore) {
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    if (!active) return;
    const card = active.card;
    card.setAttribute('aria-expanded', 'false');
    active = null;
    pinned = false;
    byId('studio-panel').hidden = true;
    byId('studio-titles').replaceChildren();
    shownEntry = null;
    shownCount = 0;
    if (restore && card.isConnected) {
      suppressFocus = true;
      card.focus();
      suppressFocus = false;
    }
  }

  function getEntry(brand, mode) {
    const key = `${brand.kind}:${brand.id}:${mode}`;
    if (!cache.has(key)) cache.set(key, { brand, mode, page: 0, total: 1, rawPages: 1,
      items: [], seen: new Set(), busy: false, failedPage: 0 });
    return cache.get(key);
  }

  function safeTitle(raw, type) {
    const safePath = (value) => typeof value === 'string' && /^\/[a-z0-9_-]+\.(?:png|jpe?g|webp|svg)$/i.test(value) ? value : null;
    return Object.assign({}, raw, {
      id: Number(raw.id), media_type: type,
      poster_path: safePath(raw.poster_path), backdrop_path: safePath(raw.backdrop_path),
      release_date: /^\d{4}-\d{2}-\d{2}$/.test(raw.release_date || '') ? raw.release_date : '',
      first_air_date: /^\d{4}-\d{2}-\d{2}$/.test(raw.first_air_date || '') ? raw.first_air_date : ''
    });
  }

  async function loadPage(entry, page) {
    if (entry.busy || page < 1 || page > limit || (entry.page && page > entry.total)) return;
    entry.busy = true;
    entry.failedPage = 0;
    render();
    const type = entry.mode === 'tv' || entry.mode === 'anime-tv' ? 'tv' : 'movie';
    const anime = entry.mode === 'anime-tv' || entry.mode === 'anime-movie';
    const params = { page, include_adult: 'false', sort_by: 'popularity.desc' };
    if (entry.brand.kind === 'network') params.with_networks = entry.brand.id;
    else params.with_companies = entry.brand.id;
    if (anime) { params.with_genres = 16; params.with_original_language = 'ja'; }
    try {
      const data = await fetchFromTMDB(`/discover/${type}`, params);
      const list = Array.isArray(data && data.results) ? data.results : [];
      list.forEach((item) => {
        const id = Number(item && item.id);
        if (!Number.isSafeInteger(id) || id < 1 || item.adult === true || entry.seen.has(id)) return;
        if (anime && (item.original_language !== 'ja' || !Array.isArray(item.genre_ids) || !item.genre_ids.some((genre) => Number(genre) === 16))) return;
        entry.seen.add(id);
        entry.items.push(safeTitle(item, type));
      });
      entry.page = page;
      entry.rawPages = Number(data && data.total_pages) || 1;
      entry.total = Math.min(limit, Math.max(1, Math.floor(entry.rawPages)));
    } catch (error) {
      entry.failedPage = page;
    } finally {
      entry.busy = false;
      render();
    }
  }

  function render() {
    if (!active) return;
    const entry = active.entry;
    const titles = byId('studio-titles');
    const status = byId('studio-panel-status');
    const more = byId('studio-titles-more');
    if (shownEntry !== entry) {
      shownEntry = entry;
      shownCount = 0;
      titles.replaceChildren();
      titles.scrollLeft = 0;
    }
    if (shownCount < entry.items.length) {
      const fragment = document.createDocumentFragment();
      entry.items.slice(shownCount).forEach((item) => {
        const tile = createMovieCard(item);
        tile.dataset.titleId = String(item.id);
        tile.dataset.mediaType = item.media_type;
        fragment.appendChild(tile);
      });
      titles.appendChild(fragment);
      shownCount = entry.items.length;
    }
    byId('studio-panel').setAttribute('aria-busy', entry.busy ? 'true' : 'false');
    status.replaceChildren();
    if (entry.busy) status.textContent = entry.page ? 'Loading more productions…' : 'Loading productions…';
    else if (entry.failedPage) {
      status.append('Productions could not be loaded. ');
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'studio-retry'; retry.textContent = 'Try again';
      retry.addEventListener('click', () => loadPage(entry, entry.failedPage));
      status.appendChild(retry);
    } else if (!entry.items.length) status.textContent = entry.page < entry.total
      ? 'No productions on this page. Load more to continue.' : 'No productions are listed for this selection.';
    else status.textContent = `Page ${entry.page} of ${entry.total}${entry.rawPages > limit ? ' · TMDB limit: 500 pages' : ''}`;
    more.hidden = entry.page === 0 || entry.page >= entry.total || !!entry.failedPage;
    more.disabled = entry.busy;
  }
})();
