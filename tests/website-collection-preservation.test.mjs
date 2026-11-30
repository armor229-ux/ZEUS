import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name));
const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');

test('the existing curated collection data, artwork logic, ordering and markup remain byte-for-byte unchanged', () => {
  assert.equal(hash(read('public/collections.js')), '4768e9210986be465a1b1ad4bc391a8e89d17f20d39b9febad1f94dfd542ef60');
  assert.equal(hash(read('public/collections.css')), '4838b721cd1218d2b1ab7eb5dc28a27d49d36354d19a7430e3c4ced70fc66d77');
  const home = read('public/index.html').toString();
  const section = home.match(/    <!-- Official TMDB collections,[\s\S]*?    <\/section>/)?.[0];
  assert.ok(section, 'original featured collection section exists');
  assert.equal(hash(section), '1fe0e0ac5c41c05945ba137f641232da9af3979b73d5d04cce00a1309d1eaa70');
});

test('expanded browsing is separate and does not change routes, providers or collection storage', () => {
  const home = read('public/index.html').toString();
  const browser = read('public/catalog-browse.js').toString();
  assert.ok(home.indexOf('id="section-collections"') < home.indexOf('id="catalogue-explorer"'));
  assert.ok(home.indexOf('id="catalogue-explorer"') < home.indexOf('id="section-studios"'));
  assert.match(home, /catalog-browse\.js\?v=1/);
  assert.doesNotMatch(browser, /localStorage|sessionStorage|with_watch_providers|discoverByProvider|verifiedEdges|studio-brand-edge/);
  assert.match(browser, /with_companies/);
  assert.match(browser, /with_networks/);
  assert.match(browser, /with_original_language = 'ja'/);
  assert.match(browser, /with_genres = 16/);
  assert.match(browser, /const pageLimit = 500/);
});
