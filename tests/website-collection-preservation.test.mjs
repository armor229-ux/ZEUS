import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name));
const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');

test('the original collection data, renderer, artwork and ordering are unchanged', () => {
  assert.equal(hash(read('public/collections.js')), '4768e9210986be465a1b1ad4bc391a8e89d17f20d39b9febad1f94dfd542ef60');
  assert.equal(hash(read('public/collections.css')), '4838b721cd1218d2b1ab7eb5dc28a27d49d36354d19a7430e3c4ced70fc66d77');
  const home = read('public/index.html').toString();
  const section = home.match(/    <!-- Official TMDB collections,[\s\S]*?    <\/section>/)?.[0];
  assert.ok(section, 'original collection section exists');
  // The only changes inside the original markup are the requested navigation
  // link and a descriptive panel label; no card data or panel IDs changed.
  const original = section
    .replace('            <a class="see-all" href="collections.html">See More <span aria-hidden="true">→</span></a>\n', '')
    .replace('>Selected collection</p>', '>Explore the collection</p>');
  assert.equal(hash(original), '1fe0e0ac5c41c05945ba137f641232da9af3979b73d5d04cce00a1309d1eaa70');
  const page = read('public/collections.html').toString();
  assert.match(page, /collections\.js\?v=1/);
  assert.doesNotMatch(page, /profitableratecpmnetwork|<script src=\"https?:/i, 'the new page adds no external script service');
  for (const id of ['collections-row', 'collections-notice', 'collection-panel', 'collection-close', 'collection-movies']) {
    assert.ok(page.includes(`id="${id}"`), 'the dedicated page reuses ' + id);
  }
});

test('one homepage collection section, source-backed brands and intact genre data', () => {
  const home = read('public/index.html').toString();
  const browser = read('public/studios.js').toString();
  assert.equal((home.match(/id="section-collections"/g) || []).length, 1);
  assert.doesNotMatch(home, /id="studio-search-form"|id="studio-query"/);
  assert.match(home, /id="catalogue-explorer"/);
  assert.match(home, /catalog-browse\.js\?v=2/);
  assert.match(home, /href="collections\.html">See More/);
  assert.ok(home.indexOf('id="section-collections"') < home.indexOf('id="section-genres"'));
  assert.match(browser, /with_companies/);
  assert.match(browser, /with_networks/);
  assert.match(browser, /with_original_language = 'ja'/);
  assert.match(browser, /with_genres = 16/);
  assert.match(browser, /const limit = 500/);
  assert.doesNotMatch(browser, /localStorage|sessionStorage|with_watch_providers|discoverByProvider/);
  assert.equal(hash(read('public/genre-cards.js')), 'd5ab73e7f8b90c3627db5d11df5559ed2fd6fd7aee976afdd6d1745291285503');
  assert.equal(hash(read('public/genre.js')), 'b234ee0c6ce8c7ad7de284eb5186ed980c1ee6d8e656528e8f5b7d7c3374b973');
});
