/* ============================================================
   ZEUS homepage collections
   Four bounded TMDB collection searches provide the cards. A
   collection's films are fetched only when that card is opened;
   the shared TMDB cache reuses successful requests on repeat.
   ============================================================ */
(function () {
  'use strict';

  // These are official TMDB collection IDs, not substitute titles. Names and
  // artwork always come from current search responses, and missing entries
  // are omitted. A small fixed set of searches returns multiple cards each.
  const featuredIds = [86311, 10, 1241, 531241, 263, 115575, 120794, 948485];
  const searchTerms = ['avengers', 'star', 'harry', 'batman'];
  const renderedCards = new Map();
  let requestGeneration = 0;
  let selectionGeneration = 0;
  let selectedCard = null;

  document.addEventListener('DOMContentLoaded', () => {
    const row = document.querySelector('#collections-row');
    const panel = document.querySelector('#collection-panel');
    const close = document.querySelector('#collection-close');
    const movies = document.querySelector('#collection-movies');
    if (!row || !panel || !close || !movies) return;

    close.addEventListener('click', closeCollection);
    revealFocusedCard(row, '.collection-card');
    revealFocusedCard(movies, '.movie-card');
    loadCollections();
  });

  function revealFocusedCard(row, selector) {
    row.addEventListener('focusin', (event) => {
      const card = event.target.closest(selector);
      if (!card || !row.contains(card)) return;
      const rail = row.getBoundingClientRect();
      const bounds = card.getBoundingClientRect();
      const padding = 10;
      if (bounds.left < rail.left + padding || bounds.right > rail.right - padding) {
        row.scrollBy({ left: bounds.left - rail.left - padding, behavior: 'auto' });
      }
    });
  }

  function setNotice(message, retry) {
    const notice = document.querySelector('#collections-notice');
    if (!notice) return;
    notice.replaceChildren();
    notice.hidden = !message;
    if (!message) return;
    notice.append(document.createTextNode(message));
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'collection-retry';
      button.textContent = 'Try again';
      button.addEventListener('click', retry);
      notice.append(' ', button);
    }
  }

  async function loadCollections() {
    const row = document.querySelector('#collections-row');
    if (!row) return;
    const generation = ++requestGeneration;
    row.setAttribute('aria-busy', 'true');
    let status = row.querySelector('.collections-status');
    if (!renderedCards.size) {
      if (!status) {
        status = document.createElement('p');
        status.className = 'collections-status';
        status.setAttribute('role', 'status');
        row.appendChild(status);
      }
      status.hidden = false;
      status.textContent = 'Finding collections…';
    }
    setNotice('', null);

    // Paint each source as soon as it arrives. Inserting only new cards in the
    // curated order preserves a focused/open card across late responses and
    // partial retries; a slow source cannot block the others from being used.
    const outcomes = await Promise.allSettled(searchTerms.map(async (query) => {
      const data = await fetchFromTMDB('/search/collection', { query, include_adult: 'false', page: 1 });
      if (generation !== requestGeneration) return;
      const results = Array.isArray(data && data.results) ? data.results : [];
      results.forEach((collection) => {
        const id = Number(collection && collection.id);
        const order = featuredIds.indexOf(id);
        if (order < 0 || renderedCards.has(id) || collection.adult === true ||
            typeof collection.name !== 'string' || !collection.name.trim() ||
            !(collection.backdrop_path || collection.poster_path)) return;
        const card = createCollectionCard(collection);
        const nextId = featuredIds.slice(order + 1).find((candidate) => renderedCards.has(candidate));
        row.insertBefore(card, nextId === undefined ? null : renderedCards.get(nextId));
        renderedCards.set(id, card);
      });
      if (renderedCards.size && status) { status.remove(); status = null; }
      row.dispatchEvent(new Event('zeus-row-content'));
    }));
    if (generation !== requestGeneration) return;
    const failures = outcomes.filter((outcome) => outcome.status === 'rejected').length;
    if (!renderedCards.size) {
      status.textContent = failures ? 'Collections are unavailable right now.' : 'No featured collections are available right now.';
      if (failures) setNotice('Please check your connection.', loadCollections);
    } else if (failures) {
      setNotice('Some collections could not be loaded.', loadCollections);
    }
    row.setAttribute('aria-busy', 'false');
    row.dispatchEvent(new Event('zeus-row-content'));
  }

  function createCollectionCard(collection) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'collection-card';
    card.dataset.collectionId = String(collection.id);
    card.setAttribute('aria-expanded', 'false');
    card.setAttribute('aria-controls', 'collection-panel');

    const image = document.createElement('img');
    const hasBackdrop = Boolean(collection.backdrop_path);
    image.src = imageUrl(collection.backdrop_path || collection.poster_path,
      hasBackdrop ? BACKDROP_MD_SIZE : POSTER_SIZE, FALLBACK_STILL);
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.dataset.fallback = 'still';
    image.addEventListener('error', () => handleImageError(image), { once: true });

    const overlay = document.createElement('span');
    overlay.className = 'collection-card-copy';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'collection-card-eyebrow';
    eyebrow.textContent = 'Movie collection';
    const name = document.createElement('span');
    name.className = 'collection-card-name';
    name.textContent = collection.name;
    const affordance = document.createElement('span');
    affordance.className = 'collection-card-open';
    affordance.textContent = 'Explore';
    overlay.append(eyebrow, name, affordance);
    card.append(image, overlay);
    card.addEventListener('click', () => {
      if (selectedCard === card && !document.querySelector('#collection-panel').hidden) closeCollection();
      else openCollection(collection, card);
    });
    return card;
  }

  function closeCollection() {
    selectionGeneration += 1;
    const panel = document.querySelector('#collection-panel');
    if (panel) {
      panel.hidden = true;
      panel.setAttribute('aria-busy', 'false');
    }
    if (selectedCard) {
      selectedCard.setAttribute('aria-expanded', 'false');
      selectedCard.focus();
    }
    selectedCard = null;
  }

  async function openCollection(collection, card) {
    const panel = document.querySelector('#collection-panel');
    const title = document.querySelector('#collection-panel-title');
    const status = document.querySelector('#collection-panel-status');
    const row = document.querySelector('#collection-movies');
    if (!panel || !title || !status || !row) return;

    const generation = ++selectionGeneration;
    if (selectedCard && selectedCard !== card) selectedCard.setAttribute('aria-expanded', 'false');
    selectedCard = card;
    card.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    panel.setAttribute('aria-busy', 'true');
    title.textContent = collection.name;
    status.textContent = 'Loading movies…';
    row.replaceChildren();
    row.scrollLeft = 0;

    try {
      const data = await fetchFromTMDB(`/collection/${Number(collection.id)}`);
      if (generation !== selectionGeneration) return;
      const seen = new Set();
      const parts = (Array.isArray(data && data.parts) ? data.parts : []).filter((movie) => {
        const id = Number(movie && movie.id);
        if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id) || movie.adult === true) return false;
        seen.add(id);
        return true;
      }).sort((a, b) => String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')));

      if (!parts.length) {
        status.textContent = 'No movies in this collection are available right now.';
      } else {
        const fragment = document.createDocumentFragment();
        parts.forEach((movie) => fragment.appendChild(createMovieCard({ ...movie, media_type: 'movie' }, { wide: true })));
        row.appendChild(fragment);
        status.textContent = '';
        row.dispatchEvent(new Event('zeus-row-content'));
      }
    } catch (error) {
      if (generation !== selectionGeneration) return;
      status.replaceChildren(document.createTextNode('This collection could not be loaded. '));
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'collection-retry';
      retry.textContent = 'Try again';
      retry.addEventListener('click', () => openCollection(collection, card));
      status.appendChild(retry);
    } finally {
      if (generation === selectionGeneration) panel.setAttribute('aria-busy', 'false');
    }
  }
})();
