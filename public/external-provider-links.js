/* Build safe, title-specific links to third-party sites without embedding them. */
(function (global) {
  'use strict';

  const VIDY_HOME = 'https://www.vidy.st/';
  const NETPLAYZ_HOME = 'https://netplayz.top/';

  function positiveInteger(value, maximum) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= maximum ? number : null;
  }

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
    vidyUrl
  });
})(window);
