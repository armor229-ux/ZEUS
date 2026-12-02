import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'public/external-provider-links.js'), 'utf8');
const watchHtml = fs.readFileSync(path.join(root, 'public/watch.html'), 'utf8');
const watchJs = fs.readFileSync(path.join(root, 'public/watch.js'), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox, { filename: 'external-provider-links.js' });
const providers = sandbox.window.ZeusExternalProviders;

test('Netplayz uses only the public movie Watch URL supplied by the user', () => {
  assert.equal(providers.netplayzMovieWatchUrl({ id: '1255833', type: 'movie' }),
    'https://netplayz.top/watch?type=movie&id=1255833');
  assert.equal(providers.netplayzMovieWatchUrl({ tmdb_id: '1255833', media_type: 'movie' }),
    'https://netplayz.top/watch?type=movie&id=1255833');
});

test('Netplayz does not construct unverified TV or unsafe routes', () => {
  for (const media of [
    null,
    { id: '1/../2', type: 'movie' },
    { id: '1255833', type: 'tv', season: 1, episode: 1 },
    { id: '1255833', type: 'anime' },
    { id: '', type: 'movie' }
  ]) assert.equal(providers.netplayzMovieWatchUrl(media), '');
});

test('Netplayz is a movie choice in the normal Watch selector, not an external Watch card', () => {
  const serverIds = [...watchHtml.matchAll(/class="server-item" data-server="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(serverIds, ['vidora', 'vidy', 'netplayz']);
  assert.equal((watchHtml.match(/<iframe id="player-frame"/g) || []).length, 1,
    'provider choices share the existing single player iframe');
  assert.match(watchHtml, /No TV route is inferred/);
  assert.doesNotMatch(watchHtml, /watch-vidy-link|watch-netplayz-link|external-provider-card/);
  assert.match(watchJs, /server\.id === 'netplayz' && !buildServerUrl\(server\)[\s\S]*?btn\.remove\(\)/,
    'the unsupported TV route is removed from the selector instead of guessed');
  assert.match(watchHtml, /script src="external-provider-links\.js\?v=3"/);
});
