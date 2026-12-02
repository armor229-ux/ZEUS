import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'public/external-provider-links.js'), 'utf8');
const watchHtml = fs.readFileSync(path.join(root, 'public/watch.html'), 'utf8');
const partyHtml = fs.readFileSync(path.join(root, 'public/party.html'), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox, { filename: 'external-provider-links.js' });
const providers = sandbox.window.ZeusExternalProviders;

test('external provider URLs use only documented Vidy title routes and the Netplayz homepage', () => {
  assert.equal(providers.vidyHome, 'https://www.vidy.st/');
  assert.equal(providers.netplayzHome, 'https://netplayz.top/');
  assert.equal(providers.vidyUrl({ id: '315162', type: 'movie' }), 'https://www.vidy.st/movie/315162');
  assert.equal(providers.vidyUrl({ tmdb_id: '1399', media_type: 'tv', season: '2', episode: '7' }),
    'https://www.vidy.st/tv/1399/2/7');
});

test('invalid or unsupported media falls back to Vidy home rather than constructing a URL', () => {
  for (const media of [
    null,
    { id: '1/../2', type: 'movie' },
    { id: '123', type: 'anime', season: 1, episode: 1 },
    { id: '123', type: 'tv', season: 0, episode: 1 },
    { id: '123', type: 'tv', season: 1, episode: 10000 },
    { id: '123', type: 'tv', season: 1.5, episode: 1 }
  ]) {
    assert.equal(providers.vidyUrl(media), 'https://www.vidy.st/');
  }
});


test('Netplayz builds only the supplied public movie Watch URL', () => {
  assert.equal(providers.netplayzMovieWatchUrl({ id: '1255833', type: 'movie' }),
    'https://netplayz.top/watch?type=movie&id=1255833');
  assert.equal(providers.netplayzMovieWatchUrl({ tmdb_id: '1255833', media_type: 'movie' }),
    'https://netplayz.top/watch?type=movie&id=1255833');
  for (const media of [null, { id: '1255833', type: 'tv', season: 1, episode: 1 },
    { id: '1/../2', type: 'movie' }, { id: '1255833', type: 'anime' }])
    assert.equal(providers.netplayzMovieWatchUrl(media), '');
});

test('Vidy iframe helper uses the documented TMDB movie and TV episode routes', () => {
  assert.equal(providers.vidyEmbedOrigin, 'https://vidy.st');
  assert.equal(providers.vidyEmbedUrl({ id: '315162', type: 'movie' }), 'https://vidy.st/movie/315162');
  assert.equal(providers.vidyEmbedUrl({ tmdb_id: '1399', media_type: 'tv', season: '2', episode: '7' }),
    'https://vidy.st/tv/1399/2/7');
  assert.equal(providers.vidyEmbedUrl({ id: '1399', type: 'tv' }), 'https://vidy.st/tv/1399/1/1');
  for (const media of [{ id: '1/../2', type: 'movie' }, { id: '123', type: 'tv', season: 0, episode: 1 }])
    assert.equal(providers.vidyEmbedUrl(media), '');
});

test('normal viewing keeps Vidora first and embeds Vidy plus the supplied Netplayz movie page', () => {
  const serverIds = [...watchHtml.matchAll(/class="server-item" data-server="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(serverIds, ['vidora', 'vidy', 'netplayz']);
  assert.equal((watchHtml.match(/<iframe id="player-frame"/g) || []).length, 1, 'provider switches share one player iframe');
  assert.match(watchHtml, /No TV route is inferred/);
  assert.doesNotMatch(watchHtml, /watch-vidy-link|watch-netplayz-link|external-provider-card/);
  assert.match(watchHtml, /script src="external-provider-links\.js\?v=3"/);
});

test('Watch Party keeps CineSrc embedded and labels both other providers as unsynchronized external links', () => {
  const csp = partyHtml.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
  assert.match(csp, /frame-src 'self' https:\/\/cinesrc\.st/);
  assert.doesNotMatch(csp, /vidy\.st|netplayz\.top/);
  assert.equal((partyHtml.match(/<iframe\b/g) || []).length, 1);
  assert.match(partyHtml, /id="party-vidy-link"[^>]+target="_blank" rel="noopener noreferrer"/);
  assert.match(partyHtml, /id="party-netplayz-link"[^>]+target="_blank" rel="noopener noreferrer"/);
  assert.equal((partyHtml.match(/opens separately — not synchronized/g) || []).length, 2);
  assert.match(partyHtml, /CineSrc remains the synchronized party player/);
  assert.match(partyHtml, /do not sync video on another site/);
});
