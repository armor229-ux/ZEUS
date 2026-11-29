// Static contracts for the design refresh; interactive behavior is covered by
// website-genre-jump-browser.mjs using mock catalogue and player responses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const htmlPages = ['account.html', 'anime.html', 'browse.html', 'dmca.html', 'genre.html', 'index.html',
  'login.html', 'movie.html', 'party.html', 'privacy.html', 'search.html', 'settings.html',
  'terms.html', 'tv.html', 'watch.html', 'watchlist.html'];

test('all shipped pages omit genre navigation, footer lists and remote fonts', () => {
  for (const name of htmlPages) {
    const html = read(`public/${name}`);
    assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/i, name);
    assert.doesNotMatch(html, /href="(?:\/genre|browse\.html\?genre=)/i, name);
    assert.doesNotMatch(html, /id="genre-jump"|class="genre-subsection"|class="genre-card/i, name);
    assert.doesNotMatch(html, /<h[1-6][^>]*>\s*(?:Popular\s+)?Genres\s*</i, name);
  }
  const css = read('public/style.css');
  assert.doesNotMatch(css, /fonts\.(?:googleapis|gstatic)\.com/i);
  assert.match(css, /--font-sans:\s*-apple-system,\s*BlinkMacSystemFont/);
  assert.doesNotMatch(read('src/app/layout.tsx'), /next\/font\/google|Geist_Mono/);
  assert.match(read('src/app/globals.css'), /--font-sans:\s*-apple-system,\s*BlinkMacSystemFont/);
});

test('legacy routes and catalogue sources survive without genre-specific sections', () => {
  const home = read('public/index.html');
  const script = read('public/index.js');
  for (const id of ['tonight-picks-row', 'worth-watch-row', 'keep-exploring-row', 'more-films-row']) {
    assert.ok(home.includes(`id="${id}"`), id);
  }
  assert.match(script, /MORE_FILM_SOURCES = \[35, 28, 18, 27, 10749, 12, 878, 53\]/);
  assert.match(script, /discoverByGenre\(12\)/);
  assert.match(script, /seenIds\.has\(identity\)/, 'identical movies are not duplicated inside the mixed rail');
  assert.match(read('public/genre.js'), /getPopularMovies/);
  assert.match(read('public/browse.js'), /discoverByGenre\(browseGenreId, page, 'movie'\)/);
  assert.match(read('next.config.ts'), /source: "\/genre"/);
  assert.match(read('vercel.json'), /"source": "\/genre"/);
  assert.match(read('public/api.js'), /class="card-genre card-genre--\$\{color\}"/);
  assert.doesNotMatch(read('public/api.js'), /PREFETCH_PAGES\s*=\s*\[[^\]]*['"]\/genre['"]/);
  for (const name of ['public/index.js', 'public/anime.js', 'public/movie.js', 'public/tv.js', 'public/watch.js']) {
    assert.doesNotMatch(read(name), /class="(?:hero-genres|hero-genre-chip|genre-chips|genre-chip)"/, name);
  }
});

test('page changes use native view transitions without link interception or a hiding overlay', () => {
  const api = read('public/api.js'), header = read('public/header-autohide.js');
  const css = read('public/style.css'), theme = read('public/zeus-theme.css');
  assert.doesNotMatch(api, /initSmoothNavigation|initPlayLightning|NAV_FADE_MS/);
  assert.doesNotMatch(header, /page-exit|location\.assign|preventDefault\(\)/);
  assert.doesNotMatch(css, /body\.page-exit|body\.nav-leaving|animation:\s*zeusPageIn/);
  assert.match(theme, /@view-transition\s*\{\s*navigation:\s*auto/);
  assert.match(theme, /::view-transition\s*\{\s*pointer-events:\s*none/);
  assert.match(theme, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(theme, /data-reduce-motion="1"\]::view-transition-old/);
  assert.match(theme, /zeusBrandMarkIn/);
  assert.match(theme, /zeusBrandWordIn 230ms ease-out 140ms/);
  assert.match(read('public/zeus-theme.js'), /zeus_brand_intro_seen_v1/);
});
