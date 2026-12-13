/* ============================================================
   ZEUS - index.js
   Homepage logic: a single auto-rotating hero with existing trailer
   controls and responsive content rows.
   ============================================================ */

'use strict';

/* ============================================================
   STATE
   ============================================================ */
let heroSlides = [];
const HERO_BACKDROP_SIZE = 'original'; // TMDB's source artwork, without an upscaling service
let heroPreload = null;
let heroHovered = false;
let heroFocused = false;
let heroLifecycleBound = false;
let currentSlide = 0;
let heroTimer = null;
let heroPaused = false;  /* hero pause button (2026-12-04 fix-all) */

/* Hero trailer state */
let heroTrailerHandle = null;  // the single shared <video> player handle
let heroTrailerMuted = true;   // sound state of the current trailer
let heroTrailerToken = 0;      // guards async work across slide changes

/* ============================================================
   INIT
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  initCommonUI();
  try {
    if (typeof renderGenreCards === 'function') renderGenreCards($('#genre-row'), { featuredFirst: true });
  } catch (error) { /* static genre links remain usable */ }
  initSectionArrows();
  initGenreCardFocus();
  loadHero();
  loadHomeRows();
  loadWatchlistRow();
  initGenreSectionNavigation();
  initHomeSectionNavigation('#section-collections');
});

/* The browser may leave a partly visible focused tile clipped by a horizontal
   snap rail. Reveal that tile within the rail without moving the page. */
function initGenreCardFocus() {
  const row = $('#genre-row');
  if (!row) return;
  row.addEventListener('focusin', (event) => {
    const card = event.target.closest('.genre-card');
    if (!card || !row.contains(card)) return;
    const rail = row.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const padding = 12; // match the rail's scroll padding and focus outline
    if (box.left < rail.left + padding || box.right > rail.right - padding) {
      row.scrollBy({ left: box.left - rail.left - padding, behavior: 'auto' });
    }
  });
}

/* Keep fragment navigation native while resolving the real heights of the
   offscreen rails for this one jump. Stop tracking as soon as the user takes
   over; back/forward, modified clicks and other links are never intercepted. */
function initGenreSectionNavigation() {
  initHomeSectionNavigation('#section-genres');
}

function initHomeSectionNavigation(hash) {
  const section = $(hash);
  const link = $(`.zeus-navpill a[href="${hash}"]`);
  const main = section && section.closest('.home-main');
  if (!section || !link || !main) return;
  let stopTracking = null;

  function trackJump(alignInitial) {
    if (stopTracking) stopTracking();
    main.classList.add('zeus-measure-rails');
    if (!heroReducedMotion()) document.documentElement.classList.add('zeus-home-fragment-scroll');
    // A single measurement before the browser's default fragment scroll keeps
    // content-visibility estimates from shifting the destination mid-flight.
    section.getBoundingClientRect();
    let timer;
    let settleTimer;
    const hasScrollEnd = 'onscrollend' in document;
    const interrupts = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(settleTimer);
      document.removeEventListener('scrollend', onScrollEnd);
      window.removeEventListener('scroll', onScroll);
      interrupts.forEach((type) => window.removeEventListener(type, interrupt));
      main.classList.remove('zeus-measure-rails');
      document.documentElement.classList.remove('zeus-home-fragment-scroll');
      if (stopTracking === cleanup) stopTracking = null;
    };
    const interrupt = () => {
      // Some browsers keep a native smooth fragment scroll running after a
      // wheel/touch/key gesture. Stop it, then let that gesture proceed.
      window.scrollTo({ top: window.scrollY, left: window.scrollX, behavior: 'instant' });
      cleanup();
    };
    const finish = () => {
      if (section.isConnected && location.hash === hash) {
        const margin = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
        if (Math.abs(section.getBoundingClientRect().top - margin) > 2) {
          section.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
      }
      cleanup();
    };
    const settle = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(finish, 160);
    };
    const onScrollEnd = (event) => { if (event.target === document) settle(); };
    const onScroll = () => settle();
    stopTracking = cleanup;
    if (hasScrollEnd) document.addEventListener('scrollend', onScrollEnd);
    else window.addEventListener('scroll', onScroll, { passive: true });
    interrupts.forEach((type) => window.addEventListener(type, interrupt, { passive: true }));
    timer = setTimeout(finish, 3000); // also handles a zero-distance jump
    if (alignInitial) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (stopTracking === cleanup) section.scrollIntoView({ behavior: heroReducedMotion() ? 'instant' : 'smooth', block: 'start' });
      }));
    }
  }

  link.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    trackJump(false);
  });
  const navigation = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  if (location.hash === hash && (!navigation || navigation.type !== 'back_forward')) trackJump(true);
}


/* My Watchlist row for returning visitors: same card components as the
   other rows, shown only when localStorage actually holds saved titles. */
function loadWatchlistRow() {
  const section = $('#section-watchlist');
  const row = $('#wl-row');
  if (!section || !row || typeof getWatchlist !== 'function' ||
      typeof createMovieCard !== 'function') return;
  let items = [];
  try { items = getWatchlist(); } catch (error) { items = []; }
  if (!items.length) return;
  section.hidden = false;
  row.innerHTML = '';
  const fragment = document.createDocumentFragment();
  items.slice(0, 18).forEach((item) => fragment.appendChild(createMovieCard(item)));
  row.appendChild(fragment);
}

/* ============================================================
   HOMEPAGE CONTENT ROWS
   Existing rows (unchanged) + the five new sections.
   ============================================================ */
function loadHomeRows() {
  /* --- NEW: TOP 10 Today (below the hero, above everything else) --- */
  loadTop10Row();

  // Three compact movie shelves reuse existing in-flight catalog requests.
  loadFilmShelves();

  // Trending leads with an editorial widescreen (16:9 backdrop) row;
  // the remaining rows stay classic 2:3 poster rails.
  loadSection($('#trending-row'), getTrending, {
    filterPerson: true,
    requireBackdrop: true,
    wide: true,
    horizontal: true,
    emptyMessage: 'No trending titles available right now.'
  });

  loadSection($('#popular-row'), getPopularMovies, {
    requirePoster: true,
    horizontal: true,
    emptyMessage: 'No popular movies available right now.'
  });

  /* --- NEW: Current & upcoming TV shows (16:9 backdrop cards) --- */
  loadTvUpcomingRow();

  loadSection($('#top-rated-row'), getTopRatedMovies, {
    requirePoster: true,
    horizontal: true,
    emptyMessage: 'No top rated movies available right now.'
  });

  /* Recently released titles (quality is not supplied by TMDB). */
  loadRecent4KRow();

  loadSection($('#latest-tv-row'), getOnTheAirTV, {
    requirePoster: true,
    horizontal: true,
    emptyMessage: 'No TV shows airing right now.'
  });

  // Keep the existing catalogue results, without separate genre shelves.
  loadMoreFilms();
}

/* ============================================================
   NEW SECTION 1 — TOP 10 TODAY
   ------------------------------------------------------------
   Ten 2:3 poster cards from /trending/all/day, each with a red
   "TOP / number" badge in the top-left corner. Same card
   component, hover trailers and watchlist hearts as every
   other row.
   ============================================================ */
async function loadTop10Row() {
  const row = $('#top10-row');
  if (!row) return;
  showSkeletons(row, 10, 'card');
  try {
    const data = await getTrendingToday();
    const items = ((data && data.results) || [])
      .filter((item) => item.media_type !== 'person' && item.poster_path)
      .slice(0, 10);
    if (!items.length) {
      showEmptyState(row, 'No trending titles available right now.');
      return;
    }
    row.innerHTML = '';
    const fragment = document.createDocumentFragment();
    items.forEach((item, index) => {
      fragment.appendChild(createMovieCard(item, { rank: index + 1 }));
    });
    row.appendChild(fragment);
  } catch (error) {
    showErrorState(row, error.message, loadTop10Row);
  }
}

/* ============================================================
   FILM SHELVES
   These are editorial labels, not claims about exclusivity or rank.
   Each source is already used on this page, so TMDB's existing
   in-flight/session cache reuses the same requests and artwork.
   ============================================================ */
function loadFilmShelves() {
  const shelves = [
    { row: '#tonight-picks-row', fetcher: getPopularMovies, offset: 8 },
    { row: '#worth-watch-row', fetcher: getTopRatedMovies, offset: 6 },
    { row: '#keep-exploring-row', fetcher: () => discoverByGenre(12), offset: 0 }
  ];
  shelves.forEach(({ row, fetcher, offset }) => {
    const fetchFilms = async () => {
      let data;
      try { data = await fetcher(); }
      catch (error) { data = await getPopularMovies(); }  /* Keep Exploring fallback (2026-12-04 fix-all): a failed/short discover call left the shelf empty */
      const seen = new Set();
      const films = ((data && data.results) || []).filter((item) => {
        if (!item || !item.id || !item.poster_path || seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      const chosen = films.slice(offset, offset + 8);
      // If the catalogue page is short, fill from its beginning without
      // repeating a title inside the shelf or inventing any film data.
      if (chosen.length < 8) chosen.push(...films.slice(0, Math.min(offset, 8 - chosen.length)));
      // Still short (e.g. the discover call returned almost nothing):
      // fill the rest from Popular Movies, which is already cached.
      if (chosen.length < 8) {
        try {
          const fallback = await getPopularMovies();
          const extra = ((fallback && fallback.results) || []).filter((item) => item && item.id && item.poster_path && !seen.has(item.id));
          extra.forEach((item) => { seen.add(item.id); chosen.push(item); });
        } catch (error) { /* keep whatever we have */ }
      }
      return { results: chosen.map((item) => ({ ...item, media_type: 'movie' })) };
    };
    loadSection($(row), fetchFilms, {
      requirePoster: true,
      horizontal: true,
      limit: 8,
      emptyMessage: 'No films available here right now.'
    });
  });
}

/* ============================================================
   NEW SECTION 3 — CURRENT & UPCOMING TV SHOWS
   ------------------------------------------------------------
   Wide 16:9 backdrop cards fed by /tv/on_the_air and
   /tv/airing_today (merged, de-duplicated). Cards carry red
   "New episode" / "New season" flags and "S1·E3" episode info
   in the metadata line, derived from the episode data TMDB
   attaches to those endpoints.
   ============================================================ */
async function loadTvUpcomingRow() {
  const row = $('#tv-upcoming-row');
  if (!row) return;
  showSkeletons(row, 8, 'card-wide');
  try {
    const [onAir, airingToday] = await Promise.allSettled([
      getOnTheAirTV(),
      getAiringTodayTV()
    ]);
    const onAirItems = onAir.status === 'fulfilled' ? (onAir.value.results || []) : [];
    const airingItems = airingToday.status === 'fulfilled' ? (airingToday.value.results || []) : [];
    if (!onAirItems.length && !airingItems.length) {
      throw new Error('No TV schedule data available.');
    }

    // Shows with an episode airing today come first, then the rest.
    const seen = new Set();
    const items = [...airingItems, ...onAirItems]
      .filter((show) => {
        if (!show || !show.backdrop_path || seen.has(show.id)) return false;
        seen.add(show.id);
        return true;
      })
      .slice(0, CONFIG.cardsPerRow);

    if (!items.length) {
      showEmptyState(row, 'No upcoming TV shows available right now.');
      return;
    }

    // List endpoints don't carry episode data — pull each show's
    // brief details (next/last episode) so cards can show the
    // "New episode" / "New season" flags and "S1·E3" info.
    // Requests are staggered to stay well inside TMDB rate limits.
    const enriched = await Promise.all(items.map(async (show, index) => {
      try {
        await new Promise((resolve) => setTimeout(resolve, index * 60));
        const detail = await getTVBrief(show.id);
        return {
          ...show,
          next_episode_to_air: detail.next_episode_to_air || null,
          last_episode_to_air: detail.last_episode_to_air || null,
          production_companies: detail.production_companies || show.production_companies
        };
      } catch (error) {
        return show; // episode info is optional decoration
      }
    }));

    row.innerHTML = '';
    const fragment = document.createDocumentFragment();
    enriched.forEach((show) => {
      const { badge, metaNote } = describeTvEpisode(show);
      fragment.appendChild(createMovieCard(show, { wide: true, badge, metaNote }));
    });
    row.appendChild(fragment);
  } catch (error) {
    showErrorState(row, error.message, loadTvUpcomingRow);
  }
}

/** Derive the "New episode" / "New season" flag and "S1·E3"
    metadata from a show's next/last episode data. */
function describeTvEpisode(show) {
  const next = show.next_episode_to_air;
  const last = show.last_episode_to_air;
  const today = new Date().toISOString().slice(0, 10);

  if (next && next.season_number && next.episode_number && next.air_date >= today) {
    return {
      badge: next.episode_number === 1 ? { text: 'New season' } : { text: 'New episode' },
      metaNote: `S${next.season_number}·E${next.episode_number}`
    };
  }
  if (last && last.season_number && last.episode_number) {
    const airedRecently = last.air_date &&
      (Date.now() - new Date(last.air_date).getTime()) / 86400000 <= 7;
    return {
      badge: airedRecently ? { text: 'New episode' } : null,
      metaNote: `S${last.season_number}·E${last.episode_number}`
    };
  }
  return { badge: null, metaNote: null };
}

/* ============================================================
   RECENTLY ADDED
   Wide 16:9 backdrop cards for already-released titles. TMDB's
   list does not verify streaming resolution, so no quality badge.
   ============================================================ */
async function loadRecent4KRow() {
  const row = $('#recent-4k-row');
  if (!row) return;
  showSkeletons(row, 8, 'card-wide');
  try {
    const data = await getRecentMovies();
    const today = new Date().toISOString().slice(0, 10);
    const items = ((data && data.results) || [])
      .filter((movie) => movie.backdrop_path && movie.release_date && movie.release_date <= today)
      .slice(0, CONFIG.cardsPerRow);

    if (!items.length) {
      showEmptyState(row, 'No recent releases available right now.');
      return;
    }

    row.innerHTML = '';
    const fragment = document.createDocumentFragment();
    items.forEach((movie) => {
      fragment.appendChild(createMovieCard(movie, { wide: true }));
    });
    row.appendChild(fragment);
  } catch (error) {
    showErrorState(row, error.message, loadRecent4KRow);
  }
}

/* ============================================================
   MORE TO WATCH
   Interleave the same eight existing catalogue sources into one
   neutral rail. Every formerly displayed title remains eligible;
   duplicate movie IDs are shown once, and one failed source cannot
   hide results from the other sources.
   ============================================================ */
const MORE_FILM_SOURCES = [35, 28, 18, 27, 10749, 12, 878, 53];

function loadMoreFilms() {
  const row = $('#more-films-row');
  if (!row) return;
  showSkeletons(row, 8, 'card');
  const cards = new Map();
  const seenIds = new Set();
  let settled = 0;
  let failures = 0;

  MORE_FILM_SOURCES.forEach(async (id, sourceIndex) => {
    try {
      const data = await discoverByGenre(id);
      const results = (data && data.results) || [];
      try {
        if (typeof decorateGenreCards === 'function') decorateGenreCards($('#genre-row'), results, id);
      } catch (error) { /* artwork must never block films */ }
      const items = results.filter((movie) => movie && movie.poster_path &&
        (!Array.isArray(movie.genre_ids) || movie.genre_ids.includes(id))).slice(0, 8);
      if (items.length && !cards.size) row.replaceChildren();
      items.forEach((item, position) => {
        // A film can appear in several source responses; keep the first
        // existing card rather than repeating the same movie in one rail.
        const identity = item.id == null ? null : String(item.id);
        if (identity && seenIds.has(identity)) return;
        if (identity) seenIds.add(identity);
        // Inserting into fixed round-robin slots lets fast sources appear
        // immediately without replacing cards the user may be interacting with.
        const order = position * MORE_FILM_SOURCES.length + sourceIndex;
        const card = createMovieCard(item);
        let next = order + 1;
        while (next < MORE_FILM_SOURCES.length * 8 && !cards.has(next)) next += 1;
        row.insertBefore(card, cards.get(next) || null);
        cards.set(order, card);
      });
      if (items.length) row.dispatchEvent(new Event('zeus-row-content'));
    } catch (error) {
      failures += 1;
    } finally {
      settled += 1;
      if (settled === MORE_FILM_SOURCES.length && !cards.size) {
        if (failures) showErrorState(row, 'More films are unavailable right now.', loadMoreFilms);
        else showEmptyState(row, 'No more films available right now.');
      }
    }
  });
}

/* ============================================================
   HERO SLIDER
   ============================================================ */
async function loadHero() {
  try {
    const data = await getTrending();
    const results = (data.results || [])
      .filter((item) => item.media_type !== 'person' && item.backdrop_path)
      .slice(0, CONFIG.heroSlideCount);

    if (!results.length) {
      showHeroError('Couldn\'t load titles — tap Try Again to retry.');
      return;
    }

    heroSlides = results;
    renderHeroSlides();
    startAutoSlide();
  } catch (error) {
    showHeroError(error.message);
  }
}

function showHeroError(message) {
  const hero = $('#hero');
  if (!hero) return;
  // Hide (don't remove) controls so a later successful re-render can restore them
  ['#hero-skeleton'].forEach((sel) => {
    const el = $(sel);
    if (el) el.setAttribute('hidden', '');
  });

  const existingError = $('#hero-error');
  if (existingError) existingError.remove();

  const errorBox = document.createElement('div');
  errorBox.className = 'hero-content';
  errorBox.id = 'hero-error';
  errorBox.innerHTML = `
    <div class="container">
      <div class="hero-text">
        <h1 class="hero-title">Watch Movies &amp; TV Shows Online Free</h1>
        <p class="hero-overview">Couldn't load titles — tap Try Again to retry. ${escapeHtml(message)}</p>
        <div class="hero-buttons">
          <button class="btn btn-primary" id="hero-retry">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>
            Try Again
          </button>
          <a href="search.html" class="btn btn-glass">Browse Titles</a>
        </div>
      </div>
    </div>
  `;
  hero.appendChild(errorBox);
  const retry = errorBox.querySelector('#hero-retry');
  if (retry) {
    retry.addEventListener('click', async () => {
      errorBox.remove();
      // Reuse the hidden skeleton rather than creating duplicate IDs; a
      // successful retry removes it before displaying the featured slide.
      let skeleton = $('#hero-skeleton');
      if (!skeleton) {
        skeleton = document.createElement('div');
        skeleton.className = 'hero-skeleton';
        skeleton.id = 'hero-skeleton';
        hero.prepend(skeleton);
      }
      skeleton.hidden = false;
      evictCachedTMDBResponse('/trending/all/week', { page: 1 });
      await loadHero();
    });
  }
}

function heroReducedMotion() {
  return document.documentElement.hasAttribute('data-reduce-motion') ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function heroArtwork(item) {
  return imageUrl(item.backdrop_path, HERO_BACKDROP_SIZE, FALLBACK_STILL);
}

/* Hero synopsis ends at a sentence boundary (2026-12-04 fix-all): the
   3-line clamp cut overviews mid-sentence ("Jay com..."). Trim to ~200
   chars at the last sentence end inside that window; only fall back to
   a word boundary + ellipsis when no sentence end is near. */
function heroOverviewText(text) {
  const clean = (text || '').trim();
  if (!clean) return 'No description available.';
  if (clean.length <= 200) return clean;
  const cut = clean.slice(0, 200);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (end > 80) return cut.slice(0, end + 1);
  return cut.replace(/\s+\S*$/, '') + '…';
}

function renderHeroSlides() {
  const hero = $('#hero');
  if (!hero) return;
  const skeleton = $('#hero-skeleton');
  if (skeleton) skeleton.remove();
  const staleError = $('#hero-error');
  if (staleError) staleError.remove();
  $$('.hero-slide', hero).forEach((slide) => slide.remove());
  $$('.hero-dots, .hero-arrow, .hero-pause-btn', hero).forEach((el) => el.remove());
  currentSlide = 0;

  const slidesHtml = heroSlides.map((item, index) => {
    const title = getMediaTitle(item);
    const year = getMediaYear(item);
    const rating = Number.isFinite(item.vote_average) && item.vote_average > 0 ? item.vote_average.toFixed(1) : '';
    const studio = getProductionName(item);
    const overview = heroOverviewText(item.overview);
    return `
      <div class="hero-slide ${index === 0 ? 'active' : ''}" aria-hidden="${index !== 0}" ${index === 0 ? '' : 'inert'}>
        <div class="hero-backdrop"></div>
        <div class="hero-trailer" aria-hidden="true"></div>
        <div class="hero-overlay"></div>
        <div class="hero-content"><div class="container"><div class="hero-text">
          <h1 class="hero-title">${escapeHtml(title)}</h1>
          <div class="hero-meta">
            ${rating ? `<span class="rating-badge"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><span>${rating}</span></span>` : ''}
            ${year !== 'N/A' ? `<span>${escapeHtml(year)}</span>` : ''}
            <span class="hero-studio" ${studio ? '' : 'hidden'}>${escapeHtml(studio)}</span>
          </div>
          <p class="hero-overview">${escapeHtml(overview)}</p>
          <div class="hero-buttons">
            <a class="btn btn-primary btn-watchnow" href="${getWatchHref(item)}"><svg class="btn-watchnow-bolt" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4.5 13.5h5.2L8.6 22l8.9-11.8h-5.4L13 2z"/></svg>Play Now</a>
            <a class="btn btn-glass" href="${getMediaHref(item)}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11 7h2v2h2v2h-2v2h-2v-2H9V9h2V7zm7 3c0 4-3.1 7.4-7 8.9-3.9-1.5-7-4.9-7-8.9V6l7-3 7 3v4z"/></svg>More Details</a>
          </div>
        </div></div></div>
      </div>`;
  }).join('');
  hero.insertAdjacentHTML('afterbegin', slidesHtml);
  /* Hero controls (2026-12-04 fix-all): the .hero-dots / .hero-arrow CSS
     already existed, but nothing ever created the elements — so the hero
     rotated with no dots, arrows or pause control. Build them here. */
  const controlsHtml = `
    <button class="hero-arrow prev" type="button" aria-label="Previous featured title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg></button>
    <button class="hero-arrow next" type="button" aria-label="Next featured title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg></button>
    <div class="hero-dots" role="tablist" aria-label="Featured titles">${heroSlides.map((_, i) => `<button class="hero-dot${i === 0 ? ' active' : ''}" type="button" role="tab" aria-label="Featured title ${i + 1}" data-hero-dot="${i}"></button>`).join('')}</div>
    <button class="hero-pause-btn" type="button" aria-label="Pause hero rotation" aria-pressed="false"><svg class="icon-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg><svg class="icon-play" viewBox="0 0 24 24" aria-hidden="true" style="display:none"><path d="M8 5v14l11-7z"/></svg></button>`;
  hero.insertAdjacentHTML('beforeend', controlsHtml);
  hero.querySelector('.hero-arrow.prev').addEventListener('click', () => { goToSlide(currentSlide - 1); });
  hero.querySelector('.hero-arrow.next').addEventListener('click', () => { goToSlide(currentSlide + 1); });
  hero.querySelectorAll('[data-hero-dot]').forEach((dot) => {
    dot.addEventListener('click', () => { goToSlide(Number(dot.getAttribute('data-hero-dot'))); });
  });
  hero.querySelector('.hero-pause-btn').addEventListener('click', (event) => {
    const btn = event.currentTarget;
    heroPaused = !heroPaused;
    btn.setAttribute('aria-pressed', String(heroPaused));
    btn.setAttribute('aria-label', heroPaused ? 'Play hero rotation' : 'Pause hero rotation');
    btn.querySelector('.icon-pause').style.display = heroPaused ? 'none' : '';
    btn.querySelector('.icon-play').style.display = heroPaused ? '' : 'none';
    if (heroPaused) stopAutoSlide(); else startAutoSlide();
  });
  setHeroArtwork(0);
  preloadNextHeroArtwork();
  loadHeroStudio(heroSlides[0], $$('.hero-slide', hero)[0]);
  bindHeroLifecycle(hero);
  syncHeroTrailer();
}

function setHeroArtwork(index) {
  const slide = $$('.hero-slide')[index];
  const backdrop = slide && slide.querySelector('.hero-backdrop');
  if (backdrop) backdrop.style.backgroundImage = `url("${heroArtwork(heroSlides[index])}")`;
}

function preloadNextHeroArtwork() {
  if (heroSlides.length < 2 || heroReducedMotion() || document.hidden) return;
  const next = heroSlides[(currentSlide + 1) % heroSlides.length];
  heroPreload = new Image();
  heroPreload.fetchPriority = 'low';
  heroPreload.src = heroArtwork(next);
}

// The list endpoint often omits studios. Enrich only the active hero,
// asynchronously, using TMDB's existing details endpoint; never delay
// display and never issue a request per card.
function loadHeroStudio(item, slide) {
  if (!item || !slide || getProductionName(item)) return;
  const type = getMediaType(item) === 'tv' ? 'tv' : 'movie';
  fetchFromTMDB(`/${type}/${item.id}`).then((detail) => {
    const studio = getProductionName(detail);
    const field = slide.querySelector('.hero-studio');
    if (!studio || !field || !slide.isConnected) return;
    field.textContent = studio;
    field.hidden = false;
  }).catch(() => {});
}

function bindHeroLifecycle(hero) {
  if (heroLifecycleBound) return;
  heroLifecycleBound = true;
  const mute = $('#hero-mute-btn');
  if (mute) mute.addEventListener('click', toggleHeroTrailerMute);
  heroHovered = hero.matches(':hover');
  heroFocused = hero.contains(document.activeElement);
  hero.addEventListener('mouseenter', () => { heroHovered = true; stopAutoSlide(); });
  hero.addEventListener('mouseleave', () => { heroHovered = false; startAutoSlide(); });
  hero.addEventListener('focusin', () => { heroFocused = true; stopAutoSlide(); });
  hero.addEventListener('focusout', (event) => {
    if (event.relatedTarget && hero.contains(event.relatedTarget)) return;
    heroFocused = false;
    startAutoSlide();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAutoSlide();
      heroTrailerToken++;
      stopHeroTrailer();
    } else {
      preloadNextHeroArtwork();
      syncHeroTrailer();
      startAutoSlide();
    }
  });
  let wasReduced = heroReducedMotion();
  const motionChange = () => {
    const reduced = heroReducedMotion();
    if (reduced === wasReduced) return;
    wasReduced = reduced;
    if (reduced) {
      stopAutoSlide();
      heroTrailerToken++;
      stopHeroTrailer();
    } else {
      preloadNextHeroArtwork();
      syncHeroTrailer();
      startAutoSlide();
    }
  };
  const media = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  if (media && media.addEventListener) media.addEventListener('change', motionChange);
  else if (media && media.addListener) media.addListener(motionChange);
  window.addEventListener('zeus-theme-change', motionChange);
}

function goToSlide(index) {
  if (!heroSlides.length) return;
  const slides = $$('.hero-slide');
  if (!slides.length) return;
  const previous = currentSlide;
  currentSlide = (index + heroSlides.length) % heroSlides.length;
  setHeroArtwork(currentSlide);
  slides.forEach((slide, i) => {
    const active = i === currentSlide;
    slide.classList.toggle('active', active);
    slide.setAttribute('aria-hidden', String(!active));
    slide.toggleAttribute('inert', !active);
  });
  // Let the outgoing slide fade, then release its decoded background.
  if (previous !== currentSlide) setTimeout(() => {
    if (previous === currentSlide) return;
    const backdrop = slides[previous] && slides[previous].querySelector('.hero-backdrop');
    if (backdrop) backdrop.style.backgroundImage = '';
  }, heroReducedMotion() ? 0 : 500);
  preloadNextHeroArtwork();
  loadHeroStudio(heroSlides[currentSlide], slides[currentSlide]);
  syncHeroTrailer();
  $$('.hero-dot').forEach((dot, i) => dot.classList.toggle('active', i === currentSlide));
}

function startAutoSlide() {
  stopAutoSlide();
  if (heroSlides.length < 2 || document.hidden || heroHovered || heroFocused || heroPaused || heroReducedMotion()) return;
  heroTimer = setInterval(() => goToSlide(currentSlide + 1), CONFIG.heroAutoPlayInterval);
}

function stopAutoSlide() {
  if (heroTimer) { clearInterval(heroTimer); heroTimer = null; }
}

/* ============================================================
   HERO TRAILER — use the existing preview chain without an
   artificial wait; never start decorative motion when reduced.
   ============================================================ */
function syncHeroTrailer() {
  const token = ++heroTrailerToken;
  stopHeroTrailer();
  const item = heroSlides[currentSlide];
  if (!item || document.hidden || heroReducedMotion()) return;
  getTrailerKey(item.id, getMediaType(item)).then((key) => {
    if (token !== heroTrailerToken || heroSlides[currentSlide] !== item || document.hidden || heroReducedMotion()) return;
    startHeroTrailer(item, key, token);
  });
}

function startHeroTrailer(item, videoKey, token) {
  const slide = $$('.hero-slide')[currentSlide];
  const layer = slide ? slide.querySelector('.hero-trailer') : null;
  if (!layer) return;

  const mediaType = getMediaType(item);
  const cached = trailerSourceCache.get(trailerCacheKey(item.id, mediaType));
  // Cached total failure or tripped session circuit breaker ->
  // no network, straight to Ken Burns.
  const sources = (cached && cached.status === 'failed') || !trailerChainEnabled()
    ? []
    : orderedTrailerSources(item, videoKey);
  if (!sources.length) {
    applyHeroKenBurns(slide);
    return;
  }

  // Baseline: the backdrop is alive (Ken Burns pan) while the
  // stream connects — the video fades in over it on playback.
  applyHeroKenBurns(slide);

  heroTrailerHandle = mountTrailerVideo(layer, sources, {
    watchdogMs: 5000,
    onSourceDead: noteSourceDead,
    onResolved(src) {
      rememberTrailerSource(item.id, mediaType, src);
    },
    onPlaying() {
      // A late event from a previous slide must not stop or reveal
      // the current slide's player after a hide or preference change.
      if (token !== heroTrailerToken || heroSlides[currentSlide] !== item || document.hidden || heroReducedMotion()) return;
      removeHeroKenBurns(slide);
      heroTrailerMuted = true;
      updateHeroMuteButton();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (token === heroTrailerToken && !document.hidden && !heroReducedMotion()) layer.classList.add('playing');
      }));
      const muteBtn = $('#hero-mute-btn');
      if (muteBtn) muteBtn.hidden = false;
    },
    onFailed() {
      // Keep the still artwork if every direct source fails.
      if (token !== heroTrailerToken || heroSlides[currentSlide] !== item) return;
      applyHeroKenBurns(slide);
    }
  });
}

/** Ken Burns fallback: the slide's backdrop slowly pans/zooms
    (20s loop) — premium even without video. */
function applyHeroKenBurns(slide) {
  const backdrop = slide ? slide.querySelector('.hero-backdrop') : null;
  if (backdrop) backdrop.classList.add('trailer-fallback');
}

function removeHeroKenBurns(slide) {
  const backdrop = slide ? slide.querySelector('.hero-backdrop') : null;
  if (backdrop) backdrop.classList.remove('trailer-fallback');
}

function stopHeroTrailer() {
  $$('.hero-slide .hero-trailer').forEach((layer) => layer.classList.remove('playing'));
  $$('.hero-slide .hero-backdrop.trailer-fallback').forEach((bd) => bd.classList.remove('trailer-fallback'));

  const muteBtn = $('#hero-mute-btn');
  if (muteBtn) muteBtn.hidden = true;

  if (heroTrailerHandle) {
    // Free the decoder immediately — no fade-out wait needed.
    heroTrailerHandle.destroy();
    heroTrailerHandle = null;
  }
  heroTrailerMuted = true;
}

function toggleHeroTrailerMute() {
  const video = heroTrailerHandle ? heroTrailerHandle.video : null;
  if (!video) return;
  heroTrailerMuted = !heroTrailerMuted;
  video.muted = heroTrailerMuted;
  if (!heroTrailerMuted) {
    try {
      video.volume = 1;
      const attempt = video.play();
      if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {});
    } catch (playError) { /* unmuted resume is best-effort */ }
  }
  updateHeroMuteButton();
}

function updateHeroMuteButton() {
  const btn = $('#hero-mute-btn');
  if (!btn) return;
  btn.classList.toggle('muted', heroTrailerMuted);
  btn.setAttribute('aria-pressed', String(!heroTrailerMuted));
  const label = heroTrailerMuted ? 'Unmute trailer' : 'Mute trailer';
  btn.setAttribute('aria-label', label);
  btn.title = label;
}

/* ============================================================
   HORIZONTAL SCROLL ARROWS (all content rows)
   ============================================================ */
function initSectionArrows() {
  const rows = new Map();
  $$('.scroll-btn').forEach((button) => {
    const row = $(button.dataset.target);
    if (!row) return;

    let state = rows.get(row);
    if (!state) {
      state = { row, prevBtn: null, nextBtn: null, cachedMax: 0, ticking: false };
      rows.set(row, state);
    }
    if (button.classList.contains('prev')) state.prevBtn = button;
    if (button.classList.contains('next')) state.nextBtn = button;

    // Scroll by ~85% of visible width. The buttons retain native click,
    // focus, and reduced-motion behavior; only their shared row bookkeeping
    // is consolidated below.
    button.addEventListener('click', () => {
      const amount = row.clientWidth * CONFIG.scrollAmountRatio;
      const direction = button.classList.contains('next') ? 1 : -1;
      row.scrollBy({ left: amount * direction, behavior: heroReducedMotion() ? 'auto' : 'smooth' });
    });
  });

  rows.forEach((state) => {
    const { row, prevBtn, nextBtn } = state;
    const cacheRowMetrics = () => {
      state.cachedMax = Math.max(0, row.scrollWidth - row.clientWidth);
    };
    const updateArrows = () => {
      cacheRowMetrics();
      if (prevBtn) prevBtn.disabled = row.scrollLeft <= 4;
      if (nextBtn) nextBtn.disabled = row.scrollLeft >= state.cachedMax - 4;
    };

    // One passive listener and one rAF update per rail, regardless of its
    // number of arrow buttons. The hot path reads only cached scroll state.
    row.addEventListener('scroll', () => {
      if (state.ticking) return;
      state.ticking = true;
      window.requestAnimationFrame(() => {
        if (prevBtn) prevBtn.disabled = row.scrollLeft <= 4;
        if (nextBtn) nextBtn.disabled = row.scrollLeft >= state.cachedMax - 4;
        state.ticking = false;
      });
    }, { passive: true });

    updateArrows();
    row.addEventListener('zeus-row-content', updateArrows);
    setTimeout(updateArrows, 1500);
    setTimeout(updateArrows, 3500);
    window.addEventListener('resize', debounce(updateArrows, 200), { passive: true });
  });
}
