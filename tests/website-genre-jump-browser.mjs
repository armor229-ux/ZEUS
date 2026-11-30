// Regression coverage for genre cards, retained catalogue results,
// logo-only entrance and native navigation. All external
// catalogues, artwork and players are fixtures; this does not test live media.
// ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-genre-jump-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const sources = [35, 28, 18, 27, 10749, 12, 878, 53];
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750"><rect width="500" height="750" fill="#342d46"/><circle cx="260" cy="240" r="180" fill="#836781"/></svg>';
const film = (genre, index) => ({
  id: genre * 100 + index + 1, title: `Film ${genre}-${index + 1}`, media_type: 'movie',
  poster_path: `/poster-${genre}-${index + 1}.jpg`, backdrop_path: `/backdrop-${genre}-${index + 1}.jpg`,
  release_date: '2023-03-01', vote_average: 7.4, overview: 'A catalogue fixture.',
  genre_ids: genre === 35 ? [35] : [genre, 35]
});
const genericFilms = Array.from({ length: 12 }, (_, i) => film(28, i));
const show = {
  id: 42, name: 'Fixture Show', media_type: 'tv', poster_path: '/show.jpg', backdrop_path: '/show-bg.jpg',
  first_air_date: '2022-01-01', vote_average: 8, vote_count: 200, overview: 'Fixture show.',
  genres: [{ id: 18, name: 'Drama' }], genre_ids: [18, 10765],
  number_of_seasons: 2, number_of_episodes: 4,
  seasons: [{ season_number: 1, name: 'Season 1', episode_count: 2 },
    { season_number: 2, name: 'Season 2', episode_count: 2 }],
  credits: { cast: [] }, similar: { results: genericFilms.slice(0, 2) }
};
let server, browser;

try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const routes = { '/anime': '/anime.html', '/genre': '/genre.html', '/discover': '/browse.html',
      '/search': '/search.html', '/movie': '/movie.html', '/tv': '/tv.html', '/watch': '/watch.html',
      '/settings': '/settings.html', '/party': '/party.html', '/watchlist': '/watchlist.html' };
    pathname = routes[pathname] || pathname;
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || pathname.startsWith('/media/')) { response.writeHead(404).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { response.writeHead(404).end(); return; }
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); response.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function setup({ width = 1280, touch = false, motion = 'no-preference', stored, slowGenre, failed = [],
    empty = false, blockedSession = false, duplicates = false } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: touch,
      isMobile: touch, reducedMotion: motion, serviceWorkers: 'block', acceptDownloads: true });
    const requests = [], external = [], errors = [], violations = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await context.addInitScript(({ stored, blockedSession }) => {
      if (stored !== undefined) localStorage.setItem('zeus_settings', stored);
      if (blockedSession) Object.defineProperty(window, 'sessionStorage', {
        configurable: true, get() { throw new Error('session storage blocked'); }
      });
      window.__brandEvents = [];
      document.addEventListener('animationstart', event => {
        if (event.animationName.startsWith('zeusBrand')) {
          window.__brandEvents.push({ name: event.animationName, time: performance.now(), pseudo: event.pseudoElement });
        }
      });
      document.addEventListener('DOMContentLoaded', () => {
        const main = document.querySelector('main');
        const loader = document.querySelector('#page-loader');
        const logo = document.querySelector('.zeus-logo-btn .nav-logo, .brand-logo-wrap');
        window.__firstContent = {
          intro: document.documentElement.classList.contains('zeus-brand-intro'),
          bodyOpacity: getComputedStyle(document.body).opacity,
          mainOpacity: main && getComputedStyle(main).opacity,
          loaderDisplay: loader && getComputedStyle(loader).display,
          logo: !!logo,
          markDelay: logo && getComputedStyle(logo, '::before').animationDelay,
          wordDelay: logo && getComputedStyle(logo.querySelector('img')).animationDelay
        };
      }, { once: true });
      window.addEventListener('pagereveal', event => {
        window.__pageReveal = { supported: true, transition: !!event.viewTransition };
        if (event.viewTransition) event.viewTransition.ready.then(() => {
          window.__pageReveal.styles = ['group', 'old', 'new'].map(part =>
            getComputedStyle(document.documentElement, `::view-transition-${part}(root)`).animationName);
        }).catch(() => {});
      });
    }, { stored, blockedSession });
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url);
        requests.push(parsed);
        const genreRequest = parsed.pathname.endsWith('/discover/movie') && parsed.searchParams.has('with_genres');
        const id = Number(parsed.searchParams.get('with_genres'));
        if (genreRequest && id === slowGenre) await gate;
        if (genreRequest && failed.includes(id)) {
          return route.fulfill({ status: 503, contentType: 'application/json', body: '{"status_message":"Fixture unavailable"}' });
        }
        let payload = { page: 1, total_pages: 1, results: genericFilms };
        if (genreRequest) {
          const results = empty ? [] : Array.from({ length: 10 }, (_, i) => film(id, i));
          if (duplicates && id === 28 && results.length) results[0] = { ...film(35, 0), genre_ids: [28, 35] };
          payload = { page: 1, total_pages: 1, results };
        }
        else if (/\/tv\/\d+\/season\/\d+$/.test(parsed.pathname)) {
          const season = Number(parsed.pathname.split('/').at(-1));
          payload = { episodes: [1, 2].map(episode_number => ({ episode_number, name: `Episode ${season}-${episode_number}`,
            air_date: '2023-01-01', overview: 'An episode fixture.', still_path: '/still.jpg' })) };
        } else if (/\/tv\/\d+$/.test(parsed.pathname)) payload = show;
        else if (/\/movie\/\d+$/.test(parsed.pathname)) payload = { ...genericFilms[0], runtime: 90,
          genres: [{ id: 28, name: 'Action' }], credits: { cast: [] }, similar: { results: genericFilms.slice(0, 2) } };
        else if (/\/videos$/.test(parsed.pathname)) payload = { results: [] };
        else if (/\/genre\/.*\/list$/.test(parsed.pathname)) payload = { genres: [] };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      if (url.startsWith('https://vidora.ac/')) return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Fixture player</title>' });
      external.push(url);
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.text().includes('Content Security Policy')) violations.push(message.text()); });
    return { context, page, requests, external, errors, violations, release };
  }

  // Fast sources become interactive even if one is late. When it arrives,
  // every original result is retained in stable, round-robin slots without
  // replacing a focused card. Genre cards remain, without the old dropdown or shelves.
  {
    const { context, page, requests, external, errors, release } = await setup({ slowGenre: 27 });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 56);
    assert.deepEqual(await page.locator('.zeus-navpill .zeus-nav-item').allTextContents().then(items => items.map(item => item.trim())),
      ['Home', 'Genres', 'Collections', 'Anime', 'Discover', 'Library', 'Search']);
    assert.equal(await page.locator('#genre-row .genre-card').count(), 18);
    assert.equal(await page.locator('#genre-jump, .genre-subsection, a[href="/genre"]').count(), 0);
    const selected = page.locator('#more-films-row .movie-card').nth(5);
    const handle = await selected.elementHandle();
    await selected.locator('.card-link').focus();
    release();
    await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 64);
    assert.equal(await handle.evaluate(node => node.isConnected && node.contains(document.activeElement)), true,
      'a later source does not replace or blur an existing focused card');
    const expected = Array.from({ length: 8 }, (_, position) => sources.map(id => `Film ${id}-${position + 1}`)).flat();
    assert.deepEqual(await page.locator('#more-films-row .card-caption-title').allTextContents(), expected);
    const sourceRequests = requests.filter(url => url.pathname.endsWith('/discover/movie') && url.searchParams.has('with_genres'));
    assert.deepEqual(sourceRequests.map(url => Number(url.searchParams.get('with_genres'))).sort((a, b) => a - b),
      sources.slice().sort((a, b) => a - b), 'each prior source is fetched once, including the reused adventure request');
    assert.equal(await page.locator('#more-films-row .card-genre').first().isVisible(), true);
    assert.deepEqual(await page.locator('#more-films-row .movie-card').nth(1).locator('.card-genre').allTextContents(), ['Action', 'Comedy']);
    assert.equal(await page.locator('.hero-genres, .hero-genre-chip, .genre-chips, footer a[href*="genre="]').count(), 0);
    assert.equal(external.some(url => /fonts\.(?:googleapis|gstatic)\.com/.test(url)), false, 'no remote font requests');

    // Unknown metadata is omitted, detail-shaped names are escaped, and TV
    // genre IDs absent from the movie map still carry their factual label.
    const probe = await page.evaluate(() => {
      const item = { id: 999, title: 'Probe', poster_path: '/poster.jpg', release_date: '2022-01-01' };
      const unknown = createMovieCard({ ...item, genre_ids: [999999, '__proto__'] });
      const named = createMovieCard({ ...item, genre_ids: [], genres: [{ id: 16, name: '<img src=x onerror=alert(1)>' }] });
      const tv = createMovieCard({ id: 1000, name: 'Show', media_type: 'tv', genre_ids: [10765] });
      return { unknown: unknown.querySelectorAll('.card-genre').length,
        text: named.querySelector('.card-genre').textContent,
        injected: named.querySelectorAll('.card-genre img').length,
        tv: tv.querySelector('.card-genre').textContent };
    });
    assert.deepEqual(probe, { unknown: 0, text: '<img src=x onerror=alert(1)>', injected: 0, tv: 'Sci-Fi & Fantasy' });

    // Each badge has a compact size and WCAG-AA text contrast on its own
    // solid coloured surface, independent of the artwork behind it.
    const styles = await page.locator('#more-films-row .card-genre').evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = color => rgb(color).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const [a, b] = [lum(style.color), lum(style.backgroundColor)];
      return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05),
        font: parseFloat(style.fontSize), opacity: Number(style.opacity), background: style.backgroundColor };
    }));
    assert.ok(styles.every(style => style.ratio >= 4.5 && style.font <= 12 && style.opacity === 1), JSON.stringify(styles.slice(0, 8)));
    assert.ok(new Set(styles.map(style => style.background)).size >= 3, 'badges use distinct restrained colours');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Overlap across former shelves does not repeat a movie in the new rail;
  // every distinct original result remains available.
  {
    const { context, page, errors } = await setup({ duplicates: true });
    await page.goto(base + '/');
    await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 63);
    const links = await page.locator('#more-films-row .card-link').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')));
    assert.equal(new Set(links).size, 63);
    assert.equal(links.filter(link => link === 'movie.html?id=3501').length, 1);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A failed source must not prevent the others from rendering; all-failed
  // and truly empty responses use the existing retry/empty states, not fake films.
  for (const scenario of [
    { failed: [27], expected: 56, status: null },
    { failed: sources, expected: 0, status: 'error' },
    { empty: true, expected: 0, status: 'empty' }
  ]) {
    const { context, page, errors } = await setup(scenario);
    await page.goto(base + '/');
    if (scenario.expected) await page.waitForFunction(count => document.querySelectorAll('#more-films-row .movie-card').length === count, scenario.expected);
    else await page.waitForSelector('#more-films-row .state-message');
    assert.equal(await page.locator('#more-films-row .movie-card').count(), scenario.expected);
    assert.equal(await page.locator('#more-films-row .btn-retry').count(), scenario.status === 'error' ? 1 : 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // The existing retry control can recover after all source requests fail.
  {
    const failed = sources.slice();
    const { context, page, requests, errors } = await setup({ failed });
    await page.goto(base + '/');
    await page.waitForSelector('#more-films-row .btn-retry');
    failed.splice(0);
    await page.locator('#more-films-row .btn-retry').click();
    await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 64);
    assert.equal(requests.filter(url => url.pathname.endsWith('/discover/movie') && url.searchParams.has('with_genres')).length, 16);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Direct legacy URLs still resolve; the numeric filter reaches TMDB and
  // /genre retains both category cards and the existing mixed movie grid.
  {
    const { context, page, requests, errors } = await setup();
    await page.goto(base + '/discover?genre=27');
    await page.waitForSelector('#browse-grid .movie-card');
    assert.equal(await page.locator('#browse-title-text').textContent(), 'Movies');
    assert.ok(requests.some(url => url.pathname.endsWith('/discover/movie') && url.searchParams.get('with_genres') === '27'));
    assert.equal(await page.locator('#browse-grid .movie-card').first().locator('.card-genre').first().textContent(), 'Horror');
    await page.goto(base + '/genre');
    await page.waitForSelector('#genre-page-grid .movie-card');
    assert.equal(await page.locator('h1').innerText(), 'Genres');
    assert.equal(await page.locator('#genre-cards-grid .genre-card').count(), 18);
    assert.equal(await page.locator('.genre-subsection, a[href="/genre"]').count(), 0);
    assert.ok(requests.some(url => url.pathname.endsWith('/movie/popular')));
    await page.goto(base + '/movie?id=1');
    await page.waitForSelector('.detail-title');
    assert.equal(await page.locator('.genre-chips, .genre-chip').count(), 0);
    assert.match(await page.locator('.detail-actions .btn-watchnow').getAttribute('href'), /^watch\.html\?id=/);
    await page.goto(base + '/tv?id=42');
    await page.waitForSelector('#season-select option[value="2"]', { state: 'attached' });
    assert.equal(await page.locator('.genre-chips, .genre-chip').count(), 0);
    const season = page.locator('#season-select');
    await season.focus();
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('#season-select').value === '2');
    assert.ok(requests.some(url => url.pathname.endsWith('/tv/42/season/2')), 'season selector still loads its episodes');
    const seasonStyle = await season.evaluate(node => ({ blur: getComputedStyle(node).backdropFilter,
      color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }));
    assert.match(seasonStyle.blur, /blur\(/);
    assert.notEqual(seasonStyle.color, seasonStyle.background);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Both settings surfaces and Party's existing native select keep their
  // keyboard semantics. OS-controlled popup menus retain solid option colours.
  {
    const { context, page, errors, violations } = await setup();
    await page.goto(base + '/settings');
    const settings = page.locator('#appearance-ambient');
    assert.match(await settings.evaluate(node => getComputedStyle(node).backdropFilter), /blur\(/);
    await settings.focus();
    await page.keyboard.press('Home');
    await page.waitForFunction(() => document.querySelector('#appearance-ambient').value === 'off');
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    assert.match(await page.locator('#zm-glass').evaluate(node => getComputedStyle(node).backdropFilter), /blur\(/);
    await page.keyboard.press('Escape');
    await page.locator('#zeus-settings-modal').waitFor({ state: 'hidden' });

    // Exercise the already-existing account dropdown on a fixture nav host.
    await page.evaluate(() => {
      localStorage.setItem('zeus_current_user', JSON.stringify({ id: 'fixture', email: 'test@example.com' }));
      const host = document.createElement('div');
      host.className = 'nav-actions';
      document.body.append(host);
      authRenderNavAccount();
    });
    const account = page.locator('.nav-account-btn');
    await account.focus();
    await page.keyboard.press('Space');
    assert.equal(await account.getAttribute('aria-expanded'), 'true');
    assert.match(await page.locator('.nav-account-menu').evaluate(node => getComputedStyle(node).backdropFilter), /blur\(/);
    await page.keyboard.press('Escape');
    assert.equal(await account.getAttribute('aria-expanded'), 'false');

    await page.goto(base + '/party');
    const type = page.locator('#media-type');
    assert.match(await type.evaluate(node => getComputedStyle(node).backdropFilter), /blur\(/);
    await type.focus();
    await page.keyboard.press('End');
    assert.equal(await type.inputValue(), 'tv');
    assert.equal(await page.locator('#episode-fields').isVisible(), true);
    assert.equal(await page.locator('#party-player').getAttribute('src'), 'about:blank');
    assert.deepEqual(errors, []);
    assert.deepEqual(violations, []);
    await context.close();
  }

  // First visit: mark appears before the wordmark, content is already visible,
  // applying settings or replacing logo markup later never replays it. A
  // same-tab reload and a second page do not play it a second time.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const first = await page.evaluate(() => window.__firstContent);
    assert.deepEqual(first, { intro: true, bodyOpacity: '1', mainOpacity: '1', loaderDisplay: 'none', logo: true,
      markDelay: '0s', wordDelay: '0.14s' });
    await page.waitForFunction(() => window.__brandEvents.length >= 2);
    const events = await page.evaluate(() => window.__brandEvents);
    const mark = events.find(event => event.name === 'zeusBrandMarkIn');
    const word = events.find(event => event.name === 'zeusBrandWordIn');
    // A busy main thread may deliver both animation events in one frame;
    // the CSS delay above, rather than callback time, defines the sequence.
    assert.ok(mark && word && mark.time <= word.time, JSON.stringify(events));
    assert.equal(mark.pseudo, '::before');
    await page.waitForFunction(() => !document.documentElement.classList.contains('zeus-brand-intro'));
    await page.evaluate(() => {
      window.ZeusTheme.apply(window.ZeusTheme.read());
      const logo = document.querySelector('.zeus-logo-btn .nav-logo');
      logo.innerHTML = logo.innerHTML;
    });
    await page.waitForTimeout(350);
    assert.equal((await page.evaluate(() => window.__brandEvents)).length, events.length, 'rerenders/settings do not replay the intro');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('zeus-brand-intro')), false);
    assert.deepEqual(await page.evaluate(() => window.__brandEvents), []);
    await page.goto(base + '/discover', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(350);
    assert.deepEqual(await page.evaluate(() => window.__brandEvents), []);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // System and in-app reduced motion, and blocked session storage, all fail
  // open: no logo motion or content hold, including on the Party entry page.
  for (const options of [
    { motion: 'reduce' }, { stored: JSON.stringify({ reduceMotion: true }) }, { blockedSession: true }
  ]) {
    const { context, page, errors, violations } = await setup(options);
    await page.goto(base + '/party', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(450);
    const state = await page.evaluate(() => ({ first: window.__firstContent, events: window.__brandEvents,
      word: getComputedStyle(document.querySelector('.brand-logo'), null).animationName,
      mark: getComputedStyle(document.querySelector('.brand-logo-wrap'), '::before').animationName }));
    assert.equal(state.first.intro, false);
    assert.equal(state.first.bodyOpacity, '1');
    assert.equal(state.first.mainOpacity, '1');
    assert.equal(state.word, 'none');
    assert.equal(state.mark, 'none');
    assert.deepEqual(state.events, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(violations, []);
    await context.close();
  }

  // Real same-origin navigation and browser history: clicks are never
  // prevented or timer-delayed; back/forward restores scroll and visible UI.
  for (const options of [{}, { motion: 'reduce' }, { stored: JSON.stringify({ reduceMotion: true }) }]) {
    const { context, page, errors } = await setup(options);
    await page.goto(base + '/');
    await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 64);
    await page.evaluate(() => {
      window.scrollTo({ top: 900, behavior: 'instant' });
      document.addEventListener('click', event => {
        if (event.target.closest('.zeus-navpill a[href="/discover"]')) {
          sessionStorage.setItem('nav-click-prevented', String(event.defaultPrevented));
          sessionStorage.setItem('nav-click-time', String(performance.now()));
        }
      });
      window.addEventListener('pagehide', () => {
        sessionStorage.setItem('nav-pagehide-delay', String(performance.now() - Number(sessionStorage.getItem('nav-click-time'))));
        sessionStorage.setItem('nav-exit-classes', document.body.className);
      }, { once: true });
    });
    await page.waitForFunction(() => Math.abs(window.scrollY - 900) <= 2);
    await Promise.all([page.waitForURL('**/discover'), page.locator('.zeus-navpill a[href="/discover"]').click()]);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('nav-click-prevented')), 'false');
    assert.doesNotMatch(await page.evaluate(() => sessionStorage.getItem('nav-exit-classes')), /\b(?:page-exit|nav-leaving)\b/);
    assert.ok(Number(await page.evaluate(() => sessionStorage.getItem('nav-pagehide-delay'))) < 140, 'no artificial 150ms navigation delay');
    assert.equal(await page.evaluate(() => history.scrollRestoration), 'auto');
    await page.waitForLoadState('domcontentloaded');
    const supportsCrossDocument = await page.evaluate(() => 'CSSViewTransitionRule' in window && 'onpagereveal' in window);
    if (supportsCrossDocument) {
      await page.waitForFunction(() => window.__pageReveal);
      assert.equal(await page.evaluate(() => window.__pageReveal.transition), true, 'same-origin navigation opts in to the native transition');
      await page.waitForFunction(() => window.__pageReveal.styles);
      const styles = await page.evaluate(() => window.__pageReveal.styles);
      if (options.motion === 'reduce' || options.stored) assert.deepEqual(styles, ['none', 'none', 'none']);
      else assert.deepEqual(styles.slice(1), ['zeusCrossOut', 'zeusCrossIn']);
    }
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Math.abs(window.scrollY - 900) <= 3, null, { timeout: 8000 });
    assert.equal(await page.locator('main').evaluate(node => getComputedStyle(node).opacity), '1');
    assert.equal(await page.evaluate(() => document.body.classList.contains('page-exit') || document.body.classList.contains('nav-leaving')), false);
    await page.goForward({ waitUntil: 'domcontentloaded' });
    assert.equal(new URL(page.url()).pathname, '/discover');
    assert.equal(await page.locator('main').evaluate(node => getComputedStyle(node).opacity), '1');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Modified clicks create a real new tab. Primary Play links also navigate
  // normally, retaining the original Vidora embed URL (the iframe is mocked).
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('.hero-slide.active .btn-watchnow');
    const [other] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('.zeus-navpill a[href="/discover"]').click({ modifiers: ['Control'] })
    ]);
    await other.waitForLoadState('domcontentloaded');
    assert.equal(new URL(other.url()).pathname, '/discover');
    assert.equal(new URL(page.url()).pathname, '/');
    await other.close();
    await page.evaluate(() => document.addEventListener('click', event => {
      if (event.target.closest('.hero-slide.active .btn-watchnow')) {
        sessionStorage.setItem('play-click-prevented', String(event.defaultPrevented));
      }
    }));
    await Promise.all([page.waitForURL('**/watch.html?*'), page.locator('.hero-slide.active .btn-watchnow').click()]);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('play-click-prevented')), 'false');
    await page.waitForFunction(() => document.querySelector('#player-frame').src.includes('vidora.ac/movie/'));
    assert.match(await page.locator('#player-frame').getAttribute('src'), /^https:\/\/vidora\.ac\/movie\/\d+/);
    await page.waitForSelector('#watch-info:not([hidden])');
    assert.doesNotMatch(await page.locator('#watch-info-meta').innerText(), /Action|Comedy|Drama|Horror/);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A narrow touch viewport retains reachable navigation, genre cards and
  // visibly attached badges without horizontal document overflow.
  for (const width of [320, 375]) {
    const { context, page, errors } = await setup({ width, touch: true });
    await page.goto(base + '/');
    await page.waitForSelector('#more-films-row .movie-card');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('.zeus-navpill .zeus-nav-item').count(), 7);
    assert.equal(await page.locator('.zeus-navpill').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true,
      width + ': every navigation item fits without clipping');
    assert.equal(await page.locator('#genre-row .genre-card').count(), 18);
    assert.equal(await page.locator('#genre-jump, .genre-subsection').count(), 0);
    const badge = page.locator('#more-films-row .card-genre').first();
    await badge.scrollIntoViewIfNeeded();
    assert.equal(await badge.isVisible(), true);
    assert.ok((await badge.boundingBox()).height <= 24, 'badge remains compact');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('PASS: mixed catalogue, genre badge semantics, native selects, one-shot logo, navigation/history and mobile (mocked services).');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
