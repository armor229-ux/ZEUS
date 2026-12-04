/* ============================================================
   ZEUS movie detail page. The primary player, watchlist, cast and
   shared catalog helpers stay on their existing code paths.
   ============================================================ */

'use strict';

let movieLoadGeneration = 0;

document.addEventListener('DOMContentLoaded', () => {
  initCommonUI();
  initMovieDetailRails();

  const id = getUrlParam('id');
  if (!id || !/^\d+$/.test(id)) {
    showInvalidState($('#detail-container'), 'Missing or invalid movie ID. Please open this page from a valid movie link.');
    return;
  }
  loadMovie(id);
});

async function loadMovie(id) {
  const container = $('#detail-container');
  if (!container) return;
  const generation = ++movieLoadGeneration;
  if (!$('#detail-skeleton')) {
    container.innerHTML = `
      <div class="movie-skeleton" id="detail-skeleton" role="status" aria-label="Loading movie details">
        <div class="movie-skeleton-kicker shimmer"></div>
        <div class="movie-skeleton-title shimmer"></div>
        <div class="movie-skeleton-line shimmer"></div>
        <div class="movie-skeleton-line shimmer"></div>
        <div class="movie-skeleton-actions shimmer"></div>
      </div>`;
  }
  const castSection = $('#cast-section');
  const relatedSection = $('#similar-section');
  if (castSection) castSection.hidden = true;
  if (relatedSection) relatedSection.hidden = true;

  try {
    // Append recommendations to the selected movie's own details in a single
    // request. The shared getMovieDetails used by playback remains unchanged.
    const movie = await fetchFromTMDB(`/movie/${id}`, { append_to_response: 'credits,recommendations' });
    if (generation !== movieLoadGeneration) return;
    renderMovieDetails(movie, id);
    renderCast(movie.credits ? movie.credits.cast : []);
    loadRelatedMovies(movie, id, generation);
  } catch (error) {
    if (generation !== movieLoadGeneration) return;
    showErrorState(container, error.message, () => loadMovie(id), 'page');
  }
}

function renderMovieDetails(movie, requestedId) {
  const container = $('#detail-container');
  if (!container) return;
  const originalTitle = typeof movie.original_title === 'string' ? movie.original_title.trim() : '';
  const title = (typeof movie.title === 'string' && movie.title.trim()) || originalTitle || 'Untitled';
  const year = typeof movie.release_date === 'string' && /^\d{4}/.test(movie.release_date)
    ? movie.release_date.slice(0, 4) : '';
  const runtime = Number(movie.runtime) > 0 ? formatRuntime(Number(movie.runtime)) : '';
  const ratingValue = Number(movie.vote_average);
  const rating = Number.isFinite(ratingValue) && ratingValue > 0 ? ratingValue.toFixed(1) : '';
  const votes = Number(movie.vote_count) > 0 ? formatCompactNumber(Number(movie.vote_count)) : '';
  const genres = (Array.isArray(movie.genres) ? movie.genres : [])
    .filter((genre) => genre && typeof genre.name === 'string' && genre.name.trim())
    .slice(0, 3).map((genre) => genre.name.trim());
  const directors = (movie.credits && Array.isArray(movie.credits.crew) ? movie.credits.crew : [])
    .filter((person) => person && person.job === 'Director' && typeof person.name === 'string' && person.name.trim())
    .map((person) => person.name.trim())
    .filter((name, index, names) => names.indexOf(name) === index);
  const studios = (Array.isArray(movie.production_companies) ? movie.production_companies : [])
    .filter((company) => company && typeof company.name === 'string' && company.name.trim())
    .slice(0, 2).map((company) => company.name.trim());
  const yearSuffix = year ? ` (${year})` : '';

  updateMetaTags({
    title: `${title}${yearSuffix} - Watch Online Free | ZEUS`,
    description: movie.overview ? movie.overview.slice(0, 155) : `Watch ${title}${yearSuffix} online on ZEUS.`,
    image: movie.backdrop_path ? IMAGE_BASE_URL + BACKDROP_SIZE + movie.backdrop_path : undefined
  });

  const backdrop = $('#detail-backdrop');
  if (backdrop) {
    const artwork = movie.backdrop_path || movie.poster_path;
    backdrop.hidden = !artwork;
    if (artwork) {
      backdrop.onerror = () => { backdrop.hidden = true; };
      backdrop.src = imageUrl(artwork, movie.backdrop_path ? BACKDROP_SIZE : POSTER_SIZE, FALLBACK_STILL);
    }
  }
  if (typeof ambientBackdrop !== 'undefined' && ambientBackdrop.el) ambientBackdrop.setBase(movie);

  // Only metadata supplied for this movie is displayed; zero / absent values
  // do not become invented ratings, dates, financial figures or studios.
  const facts = [];
  if (movie.release_date) facts.push({ label: 'Release date', value: formatDate(movie.release_date) });
  if (runtime) facts.push({ label: 'Runtime', value: runtime });
  if (movie.original_language) facts.push({ label: 'Original language', value: getLanguageName(movie.original_language) });
  // TMDB can list a future-dated title as "Released" (Dune: Part Three:
  // release 2026-12-15, status "Released" on 2026-12-04) — the date wins.
  const today = new Date().toISOString().slice(0, 10);
  const isUnreleased = typeof movie.release_date === 'string' && movie.release_date > today;
  const displayStatus = isUnreleased ? 'Coming Soon' : (typeof movie.status === 'string' ? movie.status.trim() : '');
  if (displayStatus) facts.push({ label: 'Status', value: displayStatus });
  if (Number(movie.budget) > 0) facts.push({ label: 'Budget', value: formatMoney(Number(movie.budget)) });
  if (Number(movie.revenue) > 0) facts.push({ label: 'Revenue', value: formatMoney(Number(movie.revenue)) });
  if (studios.length) facts.push({ label: 'Production', value: studios.join(', ') });

  const movieId = /^\d+$/.test(String(movie.id)) ? String(movie.id) : String(requestedId);
  container.innerHTML = `
    <div class="movie-hero-copy fade-in-up">
      <p class="movie-kicker"><span class="movie-kicker-line"></span>ZEUS <span aria-hidden="true">/</span> MOVIE</p>
      <h1 class="detail-title">${escapeHtml(title)}</h1>
      ${originalTitle && originalTitle !== title ? `<p class="movie-original-title">Original title: ${escapeHtml(originalTitle)}</p>` : ''}
      ${movie.tagline ? `<p class="movie-tagline">${escapeHtml(movie.tagline)}</p>` : ''}
      ${genres.length ? `<p class="movie-genres">${genres.map(escapeHtml).join('<span aria-hidden="true"> · </span>')}</p>` : ''}
      <div class="detail-meta" aria-label="Movie information">
        <span class="movie-score" aria-label="${rating ? `TMDB rating ${rating} out of 10${votes ? `, ${votes} votes` : ''}` : 'No TMDB rating yet'}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
          <span>TMDB</span><strong>${rating || 'N/A'}</strong><span class="movie-votes">${votes ? `${escapeHtml(votes)} votes` : 'No votes yet'}</span>
        </span>
        ${year ? `<span class="movie-meta-value">${escapeHtml(year)}</span>` : ''}
        ${runtime ? `<span class="movie-meta-value">${escapeHtml(runtime)}</span>` : ''}
      </div>
      ${directors.length ? `<p class="movie-director"><span>${directors.length === 1 ? 'Director' : 'Directors'}</span> ${directors.map(escapeHtml).join(', ')}</p>` : ''}
      <div class="movie-synopsis">
        <h2>Overview</h2>
        <p class="detail-overview">${escapeHtml(movie.overview || 'No overview is available for this movie yet.')}</p>
      </div>
      <div class="detail-actions">
        <a class="btn btn-primary btn-watchnow movie-play" href="watch.html?id=${movieId}&amp;type=movie">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
          Play
        </a>
        ${typeof createWatchlistDetailButton === 'function' ? createWatchlistDetailButton(movie) : ''}
        <a class="btn btn-glass movie-back" id="movie-back" href="/">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m7-7-7 7 7 7"/></svg>
          Back
        </a>
      </div>
    </div>
    ${facts.length ? `<aside class="movie-facts" aria-labelledby="movie-facts-title">
      ${movie.poster_path ? `<img class="movie-facts-poster" src="${imageUrl(movie.poster_path, POSTER_SIZE)}" alt="${escapeHtml(title)} poster" loading="lazy" decoding="async">` : ''}
      <div class="movie-facts-heading"><span class="movie-facts-mark" aria-hidden="true"></span><h2 id="movie-facts-title">Film details</h2></div>
      <dl>${facts.map((fact) => `<div class="movie-fact"><dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(String(fact.value))}</dd></div>`).join('')}</dl>
    </aside>` : ''}
  `;

  const back = $('#movie-back');
  if (back) back.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (window.history.length > 1) {
      event.preventDefault();
      window.history.back();
    }
  });
}

function renderCast(cast) {
  const section = $('#cast-section');
  const row = $('#cast-row');
  if (!section || !row) return;
  const members = (Array.isArray(cast) ? cast : []).slice(0, CONFIG.castCount);
  section.hidden = !members.length;
  row.replaceChildren();
  if (!members.length) return;
  const fragment = document.createDocumentFragment();
  members.forEach((person) => fragment.appendChild(createCastCard(person)));
  row.appendChild(fragment);
  row.dispatchEvent(new Event('zeus-row-content'));
}

/* Never substitute trending or genre-only results. Official collection parts
   win when available; otherwise use recommendations for this exact movie. */
async function loadRelatedMovies(movie, requestedId, generation) {
  let collectionParts = [];
  const collection = movie && movie.belongs_to_collection;
  const collectionId = Number(collection && collection.id);
  if (Number.isSafeInteger(collectionId) && collectionId > 0) {
    let timeout;
    try {
      const data = await Promise.race([
        fetchFromTMDB(`/collection/${collectionId}`),
        new Promise((resolve, reject) => { timeout = setTimeout(() => reject(new Error('Collection timed out')), 6000); })
      ]);
      collectionParts = Array.isArray(data && data.parts) ? data.parts : [];
    } catch (error) { /* recommendations remain a safe title-specific fallback */ }
    finally { clearTimeout(timeout); }
  }
  if (generation !== movieLoadGeneration) return;

  const excluded = new Set([String(requestedId), String(movie.id)]);
  const official = uniqueRelatedMovies(collectionParts, excluded).sort((a, b) =>
    String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')));
  const recommendations = uniqueRelatedMovies(movie.recommendations && movie.recommendations.results, excluded);
  const items = (official.length ? official : recommendations).slice(0, CONFIG.similarCount);
  const source = official.length
    ? (collection && collection.name ? `From ${collection.name}` : 'From the same collection')
    : 'Recommended for this movie';
  renderMoreLikeThis(items, source);
}

function uniqueRelatedMovies(results, excluded) {
  const seen = new Set();
  return (Array.isArray(results) ? results : []).filter((item) => {
    const id = Number(item && item.id);
    if (!Number.isSafeInteger(id) || id <= 0 || excluded.has(String(id)) || seen.has(id) ||
        item.adult === true || item.media_type === 'tv' || item.media_type === 'person') return false;
    seen.add(id);
    return true;
  });
}

function renderMoreLikeThis(items, source) {
  const section = $('#similar-section');
  const row = $('#similar-grid');
  const label = $('#related-source');
  if (!section || !row || !label) return;
  section.hidden = false;
  row.replaceChildren();
  label.textContent = items.length ? source : 'No related movies are available right now.';
  if (items.length) {
    const fragment = document.createDocumentFragment();
    items.forEach((item) => fragment.appendChild(createMovieCard({ ...item, media_type: 'movie' }, { wide: true })));
    row.appendChild(fragment);
  }
  row.dispatchEvent(new Event('zeus-row-content'));
}

function initMovieDetailRails() {
  $$('[data-detail-scroll]').forEach((button) => {
    const row = $(button.dataset.detailScroll);
    if (!row) return;
    const update = () => {
      const max = Math.max(0, row.scrollWidth - row.clientWidth);
      button.disabled = button.classList.contains('prev') ? row.scrollLeft <= 4 : row.scrollLeft >= max - 4;
    };
    button.addEventListener('click', () => {
      const reduceMotion = document.documentElement.hasAttribute('data-reduce-motion') ||
        (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      row.scrollBy({ left: row.clientWidth * 0.8 * (button.classList.contains('next') ? 1 : -1),
        behavior: reduceMotion ? 'auto' : 'smooth' });
    });
    row.addEventListener('scroll', update, { passive: true });
    row.addEventListener('zeus-row-content', () => requestAnimationFrame(update));
    window.addEventListener('resize', update, { passive: true });
    update();
  });
  const related = $('#similar-grid');
  if (related) related.addEventListener('focusin', (event) => {
    const card = event.target.closest('.movie-card');
    if (!card || !related.contains(card)) return;
    const rail = related.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    if (box.left < rail.left + 10 || box.right > rail.right - 10) {
      related.scrollBy({ left: box.left - rail.left - 10, behavior: 'auto' });
    }
  });
}
