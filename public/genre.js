/* The legacy /genre URL keeps its genre cards and its mixed movie grid. */
'use strict';

document.addEventListener('DOMContentLoaded', () => {
  initCommonUI();
  const genreCards = $('#genre-cards-grid');
  try {
    if (typeof renderGenreCards === 'function') renderGenreCards(genreCards);
  } catch (error) { /* static genre links remain usable */ }
  loadSection($('#genre-page-grid'), async () => {
    const data = await getPopularMovies();
    try {
      if (typeof decorateGenreCards === 'function') decorateGenreCards(genreCards, data && data.results);
    } catch (error) { /* artwork must never block films */ }
    return data;
  }, {
    requirePoster: true,
    emptyMessage: 'No movies available right now.'
  });
});
