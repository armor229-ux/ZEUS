/* Build public provider routes from selected media details. */
(function (global) {
  'use strict';

  const VIDY_HOME = 'https://www.vidy.st/';
  const NETPLAYZ_HOME = 'https://netplayz.top/';
  const NETPLAYZ_ORIGIN = 'https://netplayz.top';
  const VIDY_EMBED_ORIGIN = 'https://vidy.st';

  function positiveInteger(value, maximum) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= maximum ? number : null;
  }

  function documentedInteger(value, fallback, maximum) {
    if (value == null || String(value).trim() === '') return fallback;
    return positiveInteger(value, maximum);
  }

  // Netplayz's public Watch page example was supplied directly by the user.
  // Only its movie route is implemented; no TV route or stream URL is inferred.
  function netplayzMovieWatchUrl(media) {
    const item = media || {};
    const id = String(item.id ?? item.tmdbId ?? item.tmdb_id ?? '').trim();
    const type = item.type ?? item.mediaType ?? item.media_type;
    if (type !== 'movie' || !/^[0-9]{1,12}$/.test(id)) return '';
    return NETPLAYZ_ORIGIN + '/watch?type=movie&id=' + id;
  }

  function vidyEmbedUrl(media) {
    const item = media || {};
    const id = String(item.id ?? item.tmdbId ?? item.tmdb_id ?? '').trim();
    const type = item.type ?? item.mediaType ?? item.media_type;
    if (!/^[0-9]{1,12}$/.test(id)) return '';

    if (type === 'movie') return VIDY_EMBED_ORIGIN + '/movie/' + id;
    if (type === 'tv') {
      const season = documentedInteger(item.season, 1, 999);
      const episode = documentedInteger(item.episode, 1, 9999);
      if (!season || !episode) return '';
      return VIDY_EMBED_ORIGIN + '/tv/' + id + '/' + season + '/' + episode;
    }
    return '';
  }

  // Keep the existing Watch Party's external-link helper intact. Normal Watch
  // uses vidyEmbedUrl; the party page still uses vidyUrl for its separate link.
  function vidyUrl(media) {
    const item = media || {};
    const id = String(item.id ?? item.tmdbId ?? item.tmdb_id ?? '').trim();
    const type = item.type ?? item.mediaType ?? item.media_type;
    if (!/^[0-9]{1,12}$/.test(id)) return VIDY_HOME;
    if (type === 'movie') return VIDY_HOME + 'movie/' + id;
    if (type === 'tv') {
      const season = positiveInteger(item.season, 999);
      const episode = positiveInteger(item.episode, 9999);
      if (!season || !episode) return VIDY_HOME;
      return VIDY_HOME + 'tv/' + id + '/' + season + '/' + episode;
    }
    return VIDY_HOME;
  }

  global.ZeusExternalProviders = Object.freeze({
    vidyHome: VIDY_HOME,
    netplayzHome: NETPLAYZ_HOME,
    netplayzMovieWatchUrl,
    vidyUrl,
    vidyEmbedOrigin: VIDY_EMBED_ORIGIN,
    vidyEmbedUrl
  });
})(window);
