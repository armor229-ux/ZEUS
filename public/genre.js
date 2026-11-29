/* The existing /genre URL remains available as a mixed movie catalogue. */
'use strict';

document.addEventListener('DOMContentLoaded', () => {
  initCommonUI();
  loadSection($('#genre-page-grid'), getPopularMovies, {
    requirePoster: true,
    emptyMessage: 'No movies available right now.'
  });
});
