/* Watch Party player adapters for the three synchronized servers.
   CineSrc: https://cinesrc.st/docs — `cinesrc:command` play/pause/seek/getters.
   VidSrc: https://vsembed.ru/vidsrc/docs/ — postMessage { player: true, action }
     play/pause, seekN (absolute seconds, e.g. `seek300`). No status getter is
     documented; playback state arrives through PLAYER_EVENT only.
     Live embed origin verified 2026-12-04: https://vidsrc.sh (vidsrc.me
     redirects there; vsembed.ru is the docs-canonical domain but returned a
     Cloudflare block to non-browser clients that day, so the verified
     vidsrc.sh origin is used for both the embed and postMessage).
   BingeAPI: https://bingeapi.com/docs/ — postMessage
     { source: 'bingeapi_player_command', command, value } — play/pause/
     toggle/seek (value = seconds)/volume/mute/unmute; events tagged source
     'bingeapi_player' (play/pause/ended/time/duration/seek/error/...).
     No status getter is documented; playback state arrives through the
     `time` events (at most once a second), like VidSrc.
     VidSpark (vidspark.to) SHUT DOWN on 2026-11-30 with MoviesAPI — its
     server now returns an empty reply, so every VidSpark embed fails.
     BingeAPI is the documented successor for the same team/player family
     (same TMDB ids, 12 servers with automatic failover) and its embed
     returned 200 live on 2026-12-05. 'bingeapi' was already in the
     Supabase provider check, so no database migration is needed.
   The room coordinates state; this module never fetches or relays video.
   `nextProvider` picks the next server for the automatic switch when
   the current server cannot play a title (each server tried once).
   No iframe load event is treated as proof that video is playable. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ZeusPartyProviders = api;
})(typeof window === 'undefined' ? null : window, function () {
  'use strict';

  const ORIGINS = {
    cinesrc: 'https://cinesrc.st',
    vidsrc: 'https://vidsrc.sh',
    bingeapi: 'https://bingeapi.st'
  };
  const LABELS = { cinesrc: 'CineSrc', vidsrc: 'VidSrc', bingeapi: 'BingeAPI' };
  const PROVIDERS = ['cinesrc', 'vidsrc', 'bingeapi'];
  const DEFAULT_PROVIDER = 'cinesrc';

  function hasProvider(provider) {
    return PROVIDERS.indexOf(provider) !== -1;
  }

  // Next server to try when the current one cannot play a title, in the
  // order CineSrc -> VidSrc -> BingeAPI, wrapping once. Each provider is
  // returned at most once per title: `tried` lists providers already
  // tried (the current one is skipped too). Returns '' when all three
  // have been tried. Used by the Watch Party auto-switch; pure, so it
  // is unit-tested in tests/watchparty-providers.test.mjs.
  function nextProvider(current, tried) {
    const triedSet = new Set(Array.isArray(tried) ? tried : []);
    const start = PROVIDERS.indexOf(current);
    for (let i = 1; i <= PROVIDERS.length; i++) {
      const candidate = PROVIDERS[(start + i) % PROVIDERS.length];
      if (candidate !== current && !triedSet.has(candidate)) return candidate;
    }
    return '';
  }

  function normalizeCode(input) {
    const code = String(input || '').trim().replace(/[\s-]/g, '').toUpperCase();
    return /^[0-9A-F]{20}$/.test(code) ? code : '';
  }

  function formatCode(input) {
    const code = normalizeCode(input);
    return code ? code.match(/.{1,4}/g).join('-') : '';
  }

  function codeFrom(input, base) {
    const direct = normalizeCode(input);
    if (direct) return direct;
    try {
      const url = new URL(String(input || '').trim(), base);
      const hash = new URLSearchParams(url.hash.slice(1));
      // Query-string invites are supported for old links, but new links put
      // the bearer code in the fragment so it is not sent in HTTP requests.
      return normalizeCode(hash.get('party') || url.searchParams.get('party') || '');
    } catch (error) { return ''; }
  }

  function inviteUrl(base, code) {
    const valid = normalizeCode(code);
    if (!valid) return '';
    try {
      const url = new URL('party.html', base);
      url.search = '';
      url.hash = 'party=' + valid;
      return url.href;
    } catch (error) { return ''; }
  }

  function finiteTime(value) {
    if (!['string', 'number'].includes(typeof value) || value === '' ||
        (typeof value === 'string' && !value.trim())) return null;
    const time = Number(value);
    return Number.isFinite(time) && time >= 0 && time <= 86400 ? time : null;
  }

  function validRoom(room) {
    if (!room || !hasProvider(room.provider) || !['movie', 'tv'].includes(room.media_type) ||
        !/^[0-9]{1,12}$/.test(String(room.tmdb_id))) return false;
    if (room.media_type === 'movie') return true;
    const season = Number(room.season);
    const episode = Number(room.episode);
    return Number.isInteger(season) && season >= 1 && season <= 999 &&
      Number.isInteger(episode) && episode >= 1 && episode <= 9999;
  }

  function buildUrl(room, start) {
    if (!validRoom(room)) throw new Error('Only valid party media can be loaded.');
    const id = String(room.tmdb_id);
    const position = Math.floor(finiteTime(start) ?? 0);
    let url;
    if (room.provider === 'cinesrc') {
      url = new URL(`/embed/${room.media_type}/${id}`, ORIGINS.cinesrc);
      if (room.media_type === 'tv') {
        url.searchParams.set('s', String(Number(room.season)));
        url.searchParams.set('e', String(Number(room.episode)));
      }
      url.searchParams.set('t', String(position));
      url.searchParams.set('continueprompt', 'false');
      url.searchParams.set('autoplay', 'false');
      url.searchParams.set('autonext', 'false');
      url.searchParams.set('autoskip', 'false');
      // CineSrc's lastserver is only a preference, not a source lock. Do not
      // expose, select, or claim to enforce an internal CineSrc server.
    } else if (room.provider === 'vidsrc') {
      url = new URL(room.media_type === 'tv'
        ? `/embed/tv/${id}/${Number(room.season)}/${Number(room.episode)}`
        : `/embed/movie/${id}`, ORIGINS.vidsrc);
      url.searchParams.set('startAt', String(position));
      url.searchParams.set('autoplay', '0');
      url.searchParams.set('autonext', '0');
    } else if (room.provider === 'bingeapi') {
      url = new URL(room.media_type === 'tv'
        ? `/embed/tv/${id}/${Number(room.season)}/${Number(room.episode)}`
        : `/embed/movie/${id}`, ORIGINS.bingeapi);
      // autoplay=0: wait for a click; resume=0: always start at the
      // beginning so the room clock, not a saved position, decides;
      // autonext=0: never advance to the next episode on its own.
      url.searchParams.set('autoplay', '0');
      url.searchParams.set('resume', '0');
      url.searchParams.set('autonext', '0');
      // Hide the player's own next-episode button and episode browser:
      // in a party the room, not a guest's clicks, decides the episode.
      url.searchParams.set('next', '0');
      url.searchParams.set('episodes', '0');
      // Try the 4K-capable servers first; the player falls back on its own.
      url.searchParams.set('servers', '80,94,87,84,88');
      url.searchParams.set('color', '00d4ff');
    } else {
      throw new Error('Only valid party media can be loaded.');
    }
    return url.href;
  }

  function commands(provider, action, time) {
    if (!hasProvider(provider)) return [];
    if (action === 'status') {
      if (provider === 'cinesrc') return [
        { type: 'cinesrc:command', command: 'getCurrentTime', args: [] },
        { type: 'cinesrc:command', command: 'getPaused', args: [] }
      ];
      // BingeAPI and VidSrc document no status getter; state arrives
      // via player events (BingeAPI `time`, VidSrc PLAYER_EVENT).
      return [];
    }
    if (!['play', 'pause', 'seek'].includes(action)) return [];
    const position = finiteTime(time);
    if (action === 'seek' && position === null) return [];
    if (provider === 'cinesrc') {
      return [{ type: 'cinesrc:command', command: action, args: action === 'seek' ? [position] : [] }];
    }
    if (provider === 'vidsrc') {
      // Docs: { player: true, action: 'seek300' } jumps to 5:00.
      return [{ player: true, action: action === 'seek' ? 'seek' + Math.floor(position) : action }];
    }
    // BingeAPI docs: { source: 'bingeapi_player_command', command, value }.
    // Commands sent before the player has loaded are dropped, so the
    // room only sends them after its first event (see watchparty-cinesrc.js).
    return [action === 'seek'
      ? { source: 'bingeapi_player_command', command: action, value: position }
      : { source: 'bingeapi_player_command', command: action }];
  }

  function send(frame, provider, action, time) {
    if (!frame || !frame.contentWindow || !hasProvider(provider)) return;
    commands(provider, action, time).forEach(payload =>
      frame.contentWindow.postMessage(payload, ORIGINS[provider]));
  }

  // A VidSrc event is useful only if it identifies the room's media. Fail
  // closed rather than publishing another title's playback state.
  function vidsrcMediaMatches(info, room) {
    if (!info || !room) return false;
    if (info.tmdb != null && String(info.tmdb) !== String(room.tmdb_id)) return false;
    if (info.imdb == null && info.tmdb == null) return false;
    if (info.mediaType != null && info.mediaType !== room.media_type) return false;
    if (room.media_type === 'tv') {
      if (info.season != null && Number(info.season) !== Number(room.season)) return false;
      if (info.episode != null && Number(info.episode) !== Number(room.episode)) return false;
    }
    return true;
  }

  function readEvent(event, frame, provider, room) {
    if (!hasProvider(provider) || !event || !frame || event.source !== frame.contentWindow ||
        event.origin !== ORIGINS[provider] || !event.data || typeof event.data !== 'object') return null;
    const data = event.data;
    let kind;
    let time = finiteTime(data.currentTime);
    let paused = typeof data.paused === 'boolean' ? data.paused : null;
    let error = '';
    if (provider === 'cinesrc') {
      if (typeof data.type !== 'string' || !data.type.startsWith('cinesrc:')) return null;
      kind = data.type.slice('cinesrc:'.length);
      if (kind === 'response') {
        if (data.command === 'getCurrentTime') {
          time = finiteTime(data.result);
          if (time === null) return null;
        } else if (data.command === 'getPaused' && typeof data.result === 'boolean') {
          paused = data.result;
        } else return null;
        kind = 'status';
      }
      if (kind === 'skipintro') { time = finiteTime(data.time); kind = 'seeked'; }
      if (!['ready', 'play', 'pause', 'ended', 'seeked', 'timeupdate', 'status', 'error', 'nextepisode'].includes(kind)) return null;
      if (kind === 'error') error = String(data.error || 'Player error').slice(0, 200);
    } else if (provider === 'vidsrc') {
      // Docs: { type: 'PLAYER_EVENT', data: { player_info, player_status,
      // player_progress, player_duration } }.
      if (data.type !== 'PLAYER_EVENT' || !data.data || typeof data.data !== 'object') return null;
      const info = data.data.player_info || {};
      if (!vidsrcMediaMatches(info, room)) return null;
      const status = data.data.player_status;
      if (status === 'playing') kind = 'play';
      else if (status === 'paused') kind = 'pause';
      else if (status === 'completed') kind = 'ended';
      else if (status === 'seeked') kind = 'seeked';
      else return null;
      time = finiteTime(data.data.player_progress);
    } else if (provider === 'bingeapi') {
      // Docs: messages tagged source 'bingeapi_player'; `event` names the
      // event and `info` carries its value (seconds for time/seek, a
      // message for error, null for play/pause/ended). There is no
      // `playerstatus` reply: `time` (at most once a second) is the
      // position feed, and `duration` is the title length, not a
      // position, so it is ignored rather than published as a time.
      if (data.source !== 'bingeapi_player') return null;
      if (data.event === 'error') {
        kind = 'error';
        error = String(data.info || 'Player error').slice(0, 200);
      } else if (data.event === 'seek') {
        kind = 'seeked';
        time = finiteTime(data.info);
      } else if (data.event === 'time') {
        kind = 'timeupdate';
        time = finiteTime(data.info);
      } else if (['play', 'pause', 'ended'].includes(data.event)) {
        kind = data.event;
        time = finiteTime(data.info);
      } else return null;
    } else return null;
    if (kind === 'play') paused = false;
    if (kind === 'pause' || kind === 'ended') paused = true;
    return { kind, time, paused, error };
  }

  function targetTime(room, serverOffsetMs, nowMs) {
    if (!room) return 0;
    const position = finiteTime(room.position_seconds) ?? 0;
    const updatedAt = Date.parse(room.state_updated_at);
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const elapsed = room.playing && Number.isFinite(updatedAt)
      ? Math.max(0, (now + (Number(serverOffsetMs) || 0) - updatedAt) / 1000) : 0;
    return Math.min(86400, position + elapsed);
  }

  return {
    ORIGINS, LABELS, PROVIDERS, DEFAULT_PROVIDER, hasProvider,
    normalizeCode, formatCode, codeFrom, inviteUrl, finiteTime,
    validRoom, buildUrl, commands, send, readEvent, targetTime, nextProvider
  };
});
