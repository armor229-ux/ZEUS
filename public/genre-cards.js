/* Colorful genre links shared by the homepage and the legacy /genre route.
   GENRE_LIST remains the catalogue of names and IDs; these cards do not
   create genre-specific movie shelves or issue their own TMDB requests. */
'use strict';

const FEATURED_GENRE_IDS = [35, 28, 18, 27, 10749, 12, 878, 53];
const GENRE_CARD_PALETTES = {
  35: 'comedy', 28: 'action', 18: 'drama', 27: 'horror',
  10749: 'romance', 12: 'adventure', 878: 'scifi', 53: 'thriller'
};
const GENRE_CARD_FALLBACKS = ['comedy', 'action', 'drama', 'horror', 'romance', 'adventure', 'scifi', 'thriller'];

function renderGenreCards(container, { featuredFirst = false } = {}) {
  if (!container) return;
  const genres = GENRE_LIST.filter((genre) => genre && Number.isInteger(genre.id) && genre.id > 0 &&
    typeof genre.name === 'string' && genre.name.trim());
  const ordered = featuredFirst
    ? FEATURED_GENRE_IDS.map((id) => genres.find((genre) => genre.id === id)).filter(Boolean)
      .concat(genres.filter((genre) => !FEATURED_GENRE_IDS.includes(genre.id)))
    : genres;
  // The HTML ships the same links for no-script/fail-open use. Reuse them
  // when they match the catalogue so loading never replaces a focused card.
  const existing = Array.from(container.querySelectorAll('.genre-card'));
  if (existing.length === ordered.length && existing.every((card, index) =>
    card.dataset.genreId === String(ordered[index].id) &&
    card.getAttribute('href') === `/discover?genre=${ordered[index].id}` &&
    card.querySelector('.genre-name')?.textContent === ordered[index].name)) {
    container.dispatchEvent(new Event('zeus-row-content'));
    return;
  }
  const fragment = document.createDocumentFragment();
  ordered.forEach((genre, index) => {
    const card = document.createElement('a');
    const palette = GENRE_CARD_PALETTES[genre.id] || GENRE_CARD_FALLBACKS[index % GENRE_CARD_FALLBACKS.length];
    card.className = `genre-card genre-card--${palette}`;
    card.href = `/discover?genre=${genre.id}`;
    card.dataset.genreId = String(genre.id);
    card.setAttribute('aria-label', `Browse ${genre.name} movies`);
    const label = document.createElement('span');
    label.className = 'genre-name';
    label.textContent = genre.name;
    card.appendChild(label);
    fragment.appendChild(card);
  });
  container.replaceChildren(fragment);
  container.dispatchEvent(new Event('zeus-row-content'));
}

/* Add real backdrop art from responses already requested for movie rows.
   Cards remain colorful, usable links even when artwork is missing or a
   catalogue request fails. Reject malformed paths before using them in CSS. */
function decorateGenreCards(container, movies, sourceGenreId = null) {
  if (!container || !Array.isArray(movies)) return;
  const cards = new Map(Array.from(container.querySelectorAll('.genre-card'), (card) => [Number(card.dataset.genreId), card]));
  movies.forEach((movie) => {
    const backdrop = movie && movie.backdrop_path;
    if (typeof backdrop !== 'string' || !/^\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i.test(backdrop)) return;
    const ids = Array.isArray(movie.genre_ids) ? movie.genre_ids.map(Number) : [];
    if (sourceGenreId !== null && (!ids.length || ids.includes(sourceGenreId))) ids.push(sourceGenreId);
    ids.forEach((id) => {
      const card = cards.get(id);
      if (card && !card.style.getPropertyValue('--genre-art')) {
        card.style.setProperty('--genre-art', `url("${IMAGE_BASE_URL}${BACKDROP_MD_SIZE}${backdrop}")`);
      }
    });
  });
}
