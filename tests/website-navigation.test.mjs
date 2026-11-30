// Static contracts for genre navigation and the retained visual refresh.
// Interactive behavior is covered by the mocked Chromium suites.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const mainPages = ['account.html', 'anime.html', 'browse.html', 'dmca.html', 'genre.html', 'index.html',
  'login.html', 'movie.html', 'privacy.html', 'search.html', 'settings.html',
  'terms.html', 'tv.html', 'watch.html', 'watchlist.html'];

test('the main navbar has Genres and Collections links and no genre dropdown or footer list', () => {
  for (const name of mainPages) {
    const html = read(`public/${name}`);
    const nav = html.match(/<nav class="zeus-navpill zeus-glass"[\s\S]*?<\/nav>/)?.[0];
    assert.ok(nav, name);
    const href = name === 'index.html' ? '#section-genres' : '/#section-genres';
    assert.equal((nav.match(/>Genres<\/a>/g) || []).length, 1, name);
    assert.ok(nav.includes(`href="${href}"`), name);
    const collectionsHref = name === 'index.html' ? '#section-collections' : '/#section-collections';
    assert.equal((nav.match(/>Collections<\/a>/g) || []).length, 1, name);
    assert.ok(nav.includes(`href="${collectionsHref}"`), name);
    assert.doesNotMatch(nav, /<select|dropdown|href="\/genre"/i, name);
    assert.doesNotMatch(html, /id="genre-jump"|class="genre-subsection"|id="genre-on-page-/i, name);
    assert.doesNotMatch(html.match(/<footer>[\s\S]*?<\/footer>/)?.[0] || '', /href="[^"\n]*\?genre=/i, name);
    assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/i, name);
  }
  const css = read('public/style.css');
  assert.doesNotMatch(css, /fonts\.(?:googleapis|gstatic)\.com/i);
  assert.match(css, /--font-sans:\s*-apple-system,\s*BlinkMacSystemFont/);
  assert.doesNotMatch(read('src/app/layout.tsx'), /next\/font\/google|Geist_Mono/);
  assert.match(read('src/app/globals.css'), /--font-sans:\s*-apple-system,\s*BlinkMacSystemFont/);
});

test('all genre data has colorful, functional card links even without scripts', () => {
  const config = read('public/config.js');
  const list = config.split('const GENRE_LIST = [')[1].split('];')[0];
  const entries = [...list.matchAll(/\{\s*id:\s*(\d+),\s*name:\s*'([^']+)'/g)].map(match => [match[1], match[2]]);
  const ids = entries.map(([id]) => id);
  assert.equal(ids.length, 18);
  for (const [page, container] of [['index.html', 'genre-row'], ['genre.html', 'genre-cards-grid']]) {
    const html = read(`public/${page}`);
    const cards = html.split(`id="${container}"`)[1].split('</div>')[0];
    const actual = [...cards.matchAll(/data-genre-id="(\d+)"/g)].map(match => match[1]);
    assert.deepEqual(actual.slice().sort(), ids.slice().sort(), page);
    for (const [id, name] of entries) {
      assert.ok(cards.includes(`data-genre-id="${id}" href="/discover?genre=${id}" aria-label="Browse ${name} movies"><span class="genre-name">${name}</span>`), `${page}: ${name}`);
    }
    assert.equal((cards.match(/class="genre-card genre-card--/g) || []).length, ids.length, page);
  }
  const home = read('public/index.html');
  assert.match(home, /id="section-genres" aria-labelledby="genres-title" tabindex="-1"/);
  assert.match(home, /id="section-collections" aria-labelledby="collections-title" tabindex="-1"/);
  assert.match(home, /id="genre-row"/);
  assert.match(read('public/genre-cards.js'), /GENRE_LIST\.filter/);
  assert.doesNotMatch(read('public/genre-cards.js'), /\bfetch\s*\(/, 'art reuses existing catalogue responses');
});

test('movie results, legacy routes and mixed shelves remain without genre-specific movie shelves', () => {
  const home = read('public/index.html');
  const script = read('public/index.js');
  for (const id of ['tonight-picks-row', 'worth-watch-row', 'keep-exploring-row', 'more-films-row']) {
    assert.ok(home.includes(`id="${id}"`), id);
  }
  assert.match(script, /MORE_FILM_SOURCES = \[35, 28, 18, 27, 10749, 12, 878, 53\]/);
  assert.match(script, /discoverByGenre\(12\)/);
  assert.match(script, /seenIds\.has\(identity\)/);
  assert.match(read('public/genre.js'), /getPopularMovies/);
  assert.match(read('public/genre.html'), /id="genre-page-grid"/);
  assert.match(read('public/browse.js'), /discoverByGenre\(browseGenreId, page, 'movie'\)/);
  assert.match(read('next.config.ts'), /source: "\/genre"/);
  assert.match(read('vercel.json'), /"source": "\/genre"/);
  assert.match(read('public/api.js'), /class="card-genre card-genre--\$\{color\}"/);
  for (const name of ['public/index.js', 'public/anime.js', 'public/movie.js', 'public/tv.js', 'public/watch.js']) {
    assert.doesNotMatch(read(name), /class="(?:hero-genres|hero-genre-chip|genre-chips|genre-chip)"/, name);
  }
});

test('fragment and page changes remain native, nonblocking and motion-aware', () => {
  const api = read('public/api.js'), header = read('public/header-autohide.js');
  const css = read('public/style.css'), theme = read('public/zeus-theme.css');
  assert.doesNotMatch(api, /initSmoothNavigation|initPlayLightning|NAV_FADE_MS/);
  assert.doesNotMatch(header, /page-exit|location\.assign|preventDefault\(\)/);
  assert.doesNotMatch(css, /body\.page-exit|body\.nav-leaving|animation:\s*zeusPageIn/);
  assert.match(theme, /#section-genres\s*\{\s*scroll-margin-top/);
  assert.match(theme, /#section-collections\s*\{\s*scroll-margin-top/);
  assert.match(theme, /@view-transition\s*\{\s*navigation:\s*auto/);
  assert.match(theme, /::view-transition\s*\{\s*pointer-events:\s*none/);
  assert.match(theme, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(theme, /data-reduce-motion="1"\]::view-transition-old/);
  assert.match(theme, /zeusBrandMarkIn/);
  assert.match(theme, /zeusBrandWordIn 230ms ease-out 140ms/);
  assert.match(read('public/zeus-theme.js'), /zeus_brand_intro_seen_v1/);
});
