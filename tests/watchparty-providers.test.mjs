import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const players = require('../public/watchparty-providers.js');

const movie = (provider) => ({ provider, media_type: 'movie', tmdb_id: '27205', season: 1, episode: 1 });
const tv = (provider) => ({ provider, media_type: 'tv', tmdb_id: '1399', season: 1, episode: 1 });

test('all three servers are offered, CineSrc is the default, others are rejected', () => {
  assert.deepEqual(players.PROVIDERS, ['cinesrc', 'vidsrc', 'bingeapi']);
  assert.equal(players.DEFAULT_PROVIDER, 'cinesrc');
  for (const provider of players.PROVIDERS) assert.equal(players.validRoom(movie(provider)), true);
  for (const provider of ['vidora', 'vidspark', 'native', '', null]) {
    assert.equal(players.validRoom(movie(provider)), false);
    assert.throws(() => players.buildUrl(movie(provider), 0));
  }
  assert.throws(() => players.buildUrl({ ...movie('cinesrc'), tmdb_id: '1/../../other' }, 0));
});

test('each server builds its own documented embed URL', () => {
  const cine = new URL(players.buildUrl(movie('cinesrc'), 12.8));
  assert.equal(cine.origin, 'https://cinesrc.st');
  assert.equal(cine.pathname, '/embed/movie/27205');
  assert.equal(cine.searchParams.get('t'), '12');
  assert.equal(cine.searchParams.get('autoplay'), 'false');

  const src = new URL(players.buildUrl(movie('vidsrc'), 300));
  assert.equal(src.origin, 'https://vidsrc.sh');
  assert.equal(src.pathname, '/embed/movie/27205');
  assert.equal(src.searchParams.get('startAt'), '300');
  assert.equal(src.searchParams.get('autoplay'), '0');
  const srcTv = new URL(players.buildUrl(tv('vidsrc'), 0));
  assert.equal(srcTv.pathname, '/embed/tv/1399/1/1');

  const binge = new URL(players.buildUrl(movie('bingeapi'), 90));
  assert.equal(binge.origin, 'https://bingeapi.st');
  assert.equal(binge.pathname, '/embed/movie/27205');
  assert.equal(binge.searchParams.get('autoplay'), '0');
  assert.equal(binge.searchParams.get('resume'), '0');
  assert.equal(binge.searchParams.get('autonext'), '0');
  assert.equal(binge.searchParams.get('next'), '0');
  assert.equal(binge.searchParams.get('episodes'), '0');
  assert.equal(binge.searchParams.get('servers'), '80,94,87,84,88');
  const bingeTv = new URL(players.buildUrl(tv('bingeapi'), 0));
  assert.equal(bingeTv.pathname, '/embed/tv/1399/1/1');
});

test('each server accepts play, pause and seek commands in its own format', () => {
  assert.deepEqual(players.commands('cinesrc', 'play'), [{ type: 'cinesrc:command', command: 'play', args: [] }]);
  assert.deepEqual(players.commands('cinesrc', 'seek', 42), [{ type: 'cinesrc:command', command: 'seek', args: [42] }]);
  assert.deepEqual(players.commands('cinesrc', 'status'), [
    { type: 'cinesrc:command', command: 'getCurrentTime', args: [] },
    { type: 'cinesrc:command', command: 'getPaused', args: [] }
  ]);

  assert.deepEqual(players.commands('vidsrc', 'play'), [{ player: true, action: 'play' }]);
  assert.deepEqual(players.commands('vidsrc', 'pause'), [{ player: true, action: 'pause' }]);
  assert.deepEqual(players.commands('vidsrc', 'seek', 300), [{ player: true, action: 'seek300' }]);
  // VidSrc documents no status getter; polling must send nothing.
  assert.deepEqual(players.commands('vidsrc', 'status'), []);

  assert.deepEqual(players.commands('bingeapi', 'play'),
    [{ source: 'bingeapi_player_command', command: 'play' }]);
  assert.deepEqual(players.commands('bingeapi', 'seek', 120),
    [{ source: 'bingeapi_player_command', command: 'seek', value: 120 }]);
  // BingeAPI documents no status getter; polling must send nothing.
  assert.deepEqual(players.commands('bingeapi', 'status'), []);

  for (const provider of players.PROVIDERS) {
    assert.deepEqual(players.commands(provider, 'seek', null), []);
    assert.deepEqual(players.commands(provider, 'rewind', 5), []);
  }
});

function fakeEvent(frame, origin, data) {
  return { source: frame.contentWindow, origin, data };
}

test('events from each server map to the same play/pause/seek/status kinds', () => {
  const frame = { contentWindow: {} };
  const cine = fakeEvent(frame, 'https://cinesrc.st', { type: 'cinesrc:play' });
  assert.deepEqual(players.readEvent(cine, frame, 'cinesrc'), { kind: 'play', time: null, paused: false, error: '' });
  const cineStatus = fakeEvent(frame, 'https://cinesrc.st', { type: 'cinesrc:response', command: 'getCurrentTime', result: 42 });
  assert.deepEqual(players.readEvent(cineStatus, frame, 'cinesrc'), { kind: 'status', time: 42, paused: null, error: '' });

  const srcEvent = fakeEvent(frame, 'https://vidsrc.sh', {
    type: 'PLAYER_EVENT',
    data: { player_info: { tmdb: '27205', mediaType: 'movie' }, player_status: 'paused', player_progress: 125.4 }
  });
  assert.deepEqual(players.readEvent(srcEvent, frame, 'vidsrc', movie('vidsrc')),
    { kind: 'pause', time: 125.4, paused: true, error: '' });
  // A VidSrc event for a different title must be ignored, not published.
  const wrongTitle = fakeEvent(frame, 'https://vidsrc.sh', {
    type: 'PLAYER_EVENT',
    data: { player_info: { tmdb: '99999', mediaType: 'movie' }, player_status: 'playing', player_progress: 10 }
  });
  assert.equal(players.readEvent(wrongTitle, frame, 'vidsrc', movie('vidsrc')), null);
  // Wrong origin is ignored for every provider.
  assert.equal(players.readEvent(fakeEvent(frame, 'https://evil.example', { type: 'cinesrc:play' }), frame, 'cinesrc'), null);

  const bingeTime = fakeEvent(frame, 'https://bingeapi.st', { source: 'bingeapi_player', event: 'time', info: 77 });
  assert.deepEqual(players.readEvent(bingeTime, frame, 'bingeapi'),
    { kind: 'timeupdate', time: 77, paused: null, error: '' });
  const bingePlay = fakeEvent(frame, 'https://bingeapi.st', { source: 'bingeapi_player', event: 'play', info: null });
  assert.deepEqual(players.readEvent(bingePlay, frame, 'bingeapi'),
    { kind: 'play', time: null, paused: false, error: '' });
  const bingeSeek = fakeEvent(frame, 'https://bingeapi.st', { source: 'bingeapi_player', event: 'seek', info: 120 });
  assert.deepEqual(players.readEvent(bingeSeek, frame, 'bingeapi'),
    { kind: 'seeked', time: 120, paused: null, error: '' });
  // BingeAPI `duration` is the title length, not a position: ignored.
  const bingeDuration = fakeEvent(frame, 'https://bingeapi.st', { source: 'bingeapi_player', event: 'duration', info: 7200 });
  assert.equal(players.readEvent(bingeDuration, frame, 'bingeapi'), null);
});

test('auto-switch picks the next untried server, each once, then stops', () => {
  assert.equal(players.nextProvider('cinesrc', []), 'vidsrc');
  assert.equal(players.nextProvider('vidsrc', []), 'bingeapi');
  assert.equal(players.nextProvider('bingeapi', []), 'cinesrc');
  assert.equal(players.nextProvider('cinesrc', ['vidsrc']), 'bingeapi');
  assert.equal(players.nextProvider('cinesrc', ['vidsrc', 'bingeapi']), '');
  assert.equal(players.nextProvider('vidsrc', ['cinesrc', 'vidsrc', 'bingeapi']), '');
});

test('invites still use 80-bit codes in fragments', () => {
  const code = '0123456789ABCDEF0123';
  assert.equal(players.normalizeCode('0123-4567-89ab-cdef-0123'), code);
  assert.equal(players.formatCode(code), '0123-4567-89AB-CDEF-0123');
  assert.equal(players.codeFrom('https://zeus-self.vercel.app/party.html#party=' + code, 'https://zeus-self.vercel.app/'), code);
});
