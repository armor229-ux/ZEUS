// Design, palette and shelf regressions with local TMDB/player fixtures.
// This does not establish live playback, external authentication or room sync.
// ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-palette-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const makeFilms = (label, base, count, genre = 28) => Array.from({ length: count }, (_, i) => ({
  id: base + i, title: `${label} ${i + 1}`, media_type: 'movie',
  poster_path: `/${label.toLowerCase().replaceAll(' ', '-')}-${i + 1}.jpg`,
  backdrop_path: `/backdrop-${i + 1}.jpg`, release_date: '2023-07-01',
  vote_average: i % 2 ? 0 : 7.2, genre_ids: [genre], overview: 'A fixture description.'
}));
const popular = makeFilms('Popular', 1001, 12);
const topRated = makeFilms('Top Rated', 2001, 10);
const adventure = makeFilms('Adventure', 3001, 9, 12);
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750"><rect width="500" height="750" fill="#3a3150"/><circle cx="300" cy="250" r="180" fill="#896881"/></svg>';
const selected = { primary: '#a3e1cd', secondary: '#f1bcde', ambient: '#3268cb', surface: '#292139',
  text: '#fef6da', muted: '#d1cbdd', border: '#b4e2db', button: '#d3b6f4', logo: '#ffc998' };
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ');
let server, browser;

try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const routes = { '/settings': '/settings.html', '/login': '/login.html', '/party': '/party.html',
      '/discover': '/browse.html', '/watch': '/watch.html' };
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

  async function setup({ width = 1280, touch = false, blocked = false, writeBlocked = false, seed, service = {} } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
    const requests = [], errors = [], violations = [];
    await context.addInitScript(({ blocked, writeBlocked, seed }) => {
      if (window.top !== window) return;
      if (blocked) {
        Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('storage blocked'); } });
      } else {
        localStorage.setItem('zeus_intro_seen_v1', '1');
        if (seed && !localStorage.getItem('zeus_settings')) localStorage.setItem('zeus_settings', seed);
        if (writeBlocked) {
          const original = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key === 'zeus_settings') throw new Error('quota exceeded');
            return original.call(this, key, value);
          };
        }
      }
    }, { blocked, writeBlocked, seed });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url);
        requests.push(parsed);
        if (parsed.pathname.endsWith('/movie/popular') && service.failPopular) {
          return route.fulfill({ status: 503, contentType: 'application/json', body: '{"status_message":"Fixture unavailable"}' });
        }
        let data = { page: 1, total_pages: 1, results: popular };
        if (parsed.pathname.endsWith('/movie/top_rated')) data = { results: topRated };
        else if (parsed.pathname.endsWith('/discover/movie') && parsed.searchParams.has('with_genres')) {
          data = { results: parsed.searchParams.get('with_genres') === '12' && !service.emptyAdventure ? adventure : [] };
        } else if (parsed.pathname.endsWith('/videos')) data = { results: [] };
        else if (parsed.pathname.includes('/genre/') && parsed.pathname.endsWith('/list')) data = { genres: [] };
        else if (/\/(movie|tv)\/\d+$/.test(parsed.pathname)) {
          data = { ...popular[0], credits: { cast: [] }, similar: { results: [] } };
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.text().includes('Content Security Policy')) violations.push(message.text()); });
    return { context, page, requests, errors, violations };
  }
  async function setColor(page, selector, value) {
    await page.locator(selector).evaluate((input, color) => {
      input.value = color;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  }
  const tokens = page => page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    const names = ['accent', 'secondary', 'ambient-rgb', 'surface', 'text', 'muted', 'border-rgb', 'button', 'logo-mark'];
    return Object.fromEntries(names.map(name => [name, s.getPropertyValue('--zeus-' + name).trim()]));
  });

  // Each replacement shelf gets actual film ids, titles, rating (when provided),
  // posters and links from its own existing endpoint, with no duplicate requests.
  {
    const { context, page, requests, errors } = await setup();
    await page.goto(base + '/');
    const shelfData = [
      ['#tonight-picks-row', [...popular.slice(8), ...popular.slice(0, 4)]],
      ['#worth-watch-row', [...topRated.slice(6), ...topRated.slice(0, 4)]],
      ['#keep-exploring-row', adventure.slice(0, 8)]
    ];
    for (const [selector, films] of shelfData) {
      await page.waitForFunction(sel => document.querySelectorAll(sel + ' .movie-card').length === 8, selector);
      const cards = page.locator(selector + ' .movie-card');
      assert.deepEqual(await cards.locator('.card-caption-title').allTextContents(), films.map(film => film.title));
      assert.equal(await cards.first().locator('.card-caption-title').evaluate(element => getComputedStyle(element).opacity), '1',
        'shelf titles are visible without hover');
      assert.deepEqual(await cards.locator('.card-link').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))),
        films.map(film => `movie.html?id=${film.id}`));
      assert.deepEqual(await cards.locator('.poster-img').evaluateAll(nodes => nodes.map(node => new URL(node.src).pathname.split('/').at(-1))),
        films.map(film => film.poster_path.slice(1)));
      for (let i = 0; i < films.length; i++) {
        assert.equal(await cards.nth(i).locator('.caption-star').count(), films[i].vote_average ? 1 : 0, 'no invented rating');
        assert.equal(await cards.nth(i).locator('.caption-studio').count(), 0, 'no invented studio');
      }
      assert.equal(new Set(films.map(film => film.id)).size, 8);
    }
    assert.equal(requests.filter(u => u.pathname.endsWith('/movie/popular')).length, 1);
    assert.equal(requests.filter(u => u.pathname.endsWith('/movie/top_rated')).length, 1);
    assert.equal(requests.filter(u => u.pathname.endsWith('/discover/movie') && u.searchParams.get('with_genres') === '12').length, 1);
    assert.equal(await page.locator('#provider-section, #provider-tabs, #provider-row').count(), 0);
    const card = page.locator('#tonight-picks-row .card-link').first();
    await card.focus();
    await page.waitForFunction(() => document.querySelector('.zeus-art-wash.is-active')?.style.backgroundImage.includes('popular-9.jpg'));
    assert.equal(await page.locator('.zeus-art-wash.is-active').count(), 1, 'new film shelves use the existing focus lighting');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Failures stay honest and retryable; an empty endpoint never produces made-up films.
  {
    const service = { failPopular: true, emptyAdventure: true };
    const { context, page, errors } = await setup({ service });
    await page.goto(base + '/');
    await page.locator('#tonight-picks-row .btn-retry').waitFor();
    await page.locator('#keep-exploring-row .state-message').waitFor();
    assert.equal(await page.locator('#keep-exploring-row .movie-card').count(), 0);
    service.failPopular = false;
    await page.locator('#tonight-picks-row .btn-retry').click();
    await page.waitForFunction(() => document.querySelectorAll('#tonight-picks-row .movie-card').length === 8);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Modal controls update both Settings surfaces, persist across routes, and
  // share safe tokens with Watch Party without touching its player iframe.
  {
    const seed = JSON.stringify({ quality: '720p', autoplayNext: true, reduceMotion: true });
    const { context, page, errors, violations } = await setup({ seed });
    await page.goto(base + '/settings');
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    const dialog = page.locator('#zeus-settings-modal');
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('[data-theme-color]').count(), 9);
    assert.equal(await page.locator('main.settings-page [data-theme-color]').count(), 9);
    for (const [name, value] of Object.entries(selected)) {
      await setColor(page, '#zm-color-' + name, value);
      const stored = await page.evaluate(name => JSON.parse(localStorage.getItem('zeus_settings')).colors[name], name);
      assert.equal(stored, value, name + ': live selection is saved');
      assert.equal(await dialog.locator('#zm-color-' + name).inputValue(), stored);
      assert.equal(await page.locator('#appearance-color-' + name).inputValue(), stored, name + ': direct page stays in sync');
    }
    assert.equal(await dialog.locator('[data-theme-status]').textContent(), 'Appearance saved in this browser.');
    assert.equal(await dialog.locator('#zm-tint').inputValue(), 'custom');
    const expected = { accent: selected.primary, secondary: selected.secondary, 'ambient-rgb': rgb(selected.ambient),
      surface: selected.surface, text: selected.text, muted: selected.muted, 'border-rgb': rgb(selected.border),
      button: selected.button, 'logo-mark': selected.logo };
    assert.deepEqual(await tokens(page), expected);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await setColor(page, '#appearance-color-secondary', '#cfd3fe');
    expected.secondary = '#cfd3fe';
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('#zm-color-secondary').inputValue(), '#cfd3fe', 'direct edit is reflected when the modal opens');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });

    for (const route of ['/', '/discover', '/login', '/watch?id=1&type=movie', '/settings', '/party']) {
      await page.goto(base + route);
      assert.deepEqual(await tokens(page), expected, route + ': all colours persist');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, route + ': page fits');
      if (route === '/login') {
        assert.match(await page.locator('#auth-card').evaluate(element => getComputedStyle(element).backdropFilter), /blur\(/);
        assert.equal(await page.locator('#signin-email').evaluate(element => getComputedStyle(element).color), `rgb(${rgb(selected.text)})`);
      }
      if (route === '/party') {
        assert.equal(await page.locator('#party-player').getAttribute('src'), 'about:blank');
        assert.equal(await page.locator('.button-primary').first().evaluate(element => getComputedStyle(element).backgroundColor), `rgb(${rgb(selected.button)})`);
        assert.equal(await page.locator('.eyebrow').first().evaluate(element => getComputedStyle(element).color), `rgb(${rgb(selected.primary)})`);
        const ratio = await page.locator('.brand-logo').evaluate(element => element.getBoundingClientRect().width / element.getBoundingClientRect().height);
        assert.ok(Math.abs(ratio - 360 / 84) < .02, 'party logo keeps its original aspect ratio');
        await page.locator('.party-action[href="settings.html"]').click();
        await dialog.waitFor({ state: 'visible' });
        assert.equal(await dialog.locator('#zm-color-logo').inputValue(), selected.logo);
        assert.equal(await page.locator('#party-player').getAttribute('src'), 'about:blank');
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(violations, []);
    await context.close();
  }

  // The themed login details and Watch Party launcher follow the selected
  // accents too, rather than reverting to the former gold on hover or sign-in.
  {
    const { context, page, errors } = await setup({ seed: JSON.stringify({ accent: 'custom', colors: selected }) });
    await page.goto(base + '/');
    await page.locator('.zeus-header-actions a[href="login.html"]').click();
    const dialog = page.locator('#zeus-login-modal');
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('.zeus-forgot-link').evaluate(el => getComputedStyle(el).color), `rgb(${rgb(selected.secondary)})`);
    assert.equal(await dialog.locator('.zeus-login-local svg').evaluate(el => getComputedStyle(el).fill), `rgb(${rgb(selected.primary)})`);
    assert.equal(await dialog.locator('.zeus-login-avatar').evaluate(el => getComputedStyle(el).backgroundColor), `rgb(${rgb(selected.primary)})`);
    await dialog.locator('.zeus-login-credentials').evaluate(el => { el.innerHTML = '<code>fixture</code>'; });
    assert.equal(await dialog.locator('.zeus-login-credentials code').evaluate(el => getComputedStyle(el).color), `rgb(${rgb(selected.secondary)})`);
    await page.keyboard.press('Escape');
    await page.goto(base + '/watch?id=1&type=movie');
    const partyButton = page.locator('#watch-party-btn');
    await partyButton.waitFor();
    assert.equal(await partyButton.evaluate(el => getComputedStyle(el).borderTopColor), `rgba(${rgb(selected.primary)}, 0.35)`);
    await partyButton.hover();
    await page.waitForTimeout(350);
    assert.equal(await partyButton.evaluate(el => getComputedStyle(el).borderTopColor), `rgba(${rgb(selected.primary)}, 0.55)`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Another tab reflects edits immediately. Reset affects appearance only,
  // preserving motion, playback and other existing preferences.
  {
    const seed = JSON.stringify({ quality: '720p', autoplayNext: true, reduceMotion: true });
    const { context, page, errors } = await setup({ seed });
    await page.goto(base + '/settings');
    const other = await context.newPage();
    await other.goto(base + '/');
    await other.locator('.zeus-header-actions a[href="settings.html"]').click();
    await other.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    await setColor(other, '#zm-color-logo', selected.logo);
    await page.waitForFunction(color => document.querySelector('#appearance-color-logo').value === color, selected.logo);
    await setColor(page, '#appearance-color-ambient', selected.ambient);
    await other.waitForFunction(color => document.querySelector('#zm-color-ambient').value === color, selected.ambient);
    assert.equal(await other.locator('#zm-tint').inputValue(), 'custom');
    await other.locator('#zeus-settings-modal [data-theme-reset]').click();
    await page.waitForFunction(() => document.querySelector('#appearance-color-logo').value === '#b59af4');
    assert.equal(await other.locator('#zm-color-primary').inputValue(), '#beaaff');
    const stored = await other.evaluate(() => JSON.parse(localStorage.getItem('zeus_settings')));
    assert.equal(stored.reduceMotion, true);
    assert.equal(stored.autoplayNext, true);
    assert.equal(stored.quality, '720p');
    assert.equal(stored.ambientTint, 'accent');
    assert.equal(stored.colors.logo, '#b59af4');
    assert.equal(await other.locator('#zeus-settings-modal [data-theme-status]').textContent(), 'Appearance reset to defaults.');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Both unavailable storage and a readable-but-unwritable quota support a
  // coherent local preview, with a clear status and no false persistence claim.
  for (const mode of ['blocked', 'writeBlocked']) {
    const { context, page, errors } = await setup({ [mode]: true });
    await page.goto(base + '/settings');
    await setColor(page, '#appearance-color-primary', selected.primary);
    await setColor(page, '#appearance-color-ambient', selected.ambient);
    assert.equal(await page.locator('main.settings-page [data-theme-status]').textContent(), 'Preview only: browser storage is unavailable.');
    assert.equal((await tokens(page)).accent, selected.primary);
    assert.equal((await tokens(page))['ambient-rgb'], rgb(selected.ambient));
    assert.equal(await page.evaluate(() => window.ZeusTheme.read().colors.primary), selected.primary);
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    const dialog = page.locator('#zeus-settings-modal');
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('#zm-color-primary').inputValue(), selected.primary);
    assert.equal(await dialog.locator('#zm-color-ambient').inputValue(), selected.ambient);
    await setColor(page, '#zm-color-logo', selected.logo);
    assert.equal(await page.locator('#appearance-color-logo').inputValue(), selected.logo);
    assert.equal(await dialog.locator('[data-theme-status]').textContent(), 'Preview only: browser storage is unavailable.');
    await dialog.locator('[data-theme-reset]').click();
    assert.equal(await dialog.locator('[data-theme-status]').textContent(), 'Defaults previewed; browser storage is unavailable.');
    assert.equal((await tokens(page)).accent, '#beaaff');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // The native pickers are labelled, keyboard reachable, visible in the modal,
  // and focus-indicated at phone and desktop widths on both main and party.
  for (const width of [320, 375, 1280]) {
    const { context, page, errors, violations } = await setup({ width, touch: width < 600 });
    for (const route of ['/', '/party']) {
      await page.goto(base + route);
      const opener = route === '/party' ? '.party-action[href="settings.html"]' : '.zeus-header-actions a[href="settings.html"]';
      await page.locator(opener).click();
      const dialog = page.locator('#zeus-settings-modal');
      await dialog.waitFor({ state: 'visible' });
      const inputs = dialog.locator('[data-theme-color]');
      assert.equal(await inputs.count(), 9);
      await dialog.locator('#zm-logo').focus();
      for (let i = 0; i < 9; i++) {
        await page.keyboard.press('Tab');
        const state = await inputs.nth(i).evaluate(element => {
          const box = element.getBoundingClientRect(), modal = element.closest('.zeus-modal').getBoundingClientRect();
          return { focused: document.activeElement === element, label: element.labels[0]?.textContent.trim(),
            outline: getComputedStyle(element).outlineStyle,
            visible: box.left >= 0 && box.right <= innerWidth && box.top >= modal.top - 1 && box.bottom <= modal.bottom + 1 };
        });
        assert.equal(state.focused, true, `${width}px ${route}: keyboard picker ${i}`);
        assert.ok(state.label && state.label.length > 4, `${width}px ${route}: labelled picker ${i}`);
        assert.notEqual(state.outline, 'none', `${width}px ${route}: visible focus ${i}`);
        assert.equal(state.visible, true, `${width}px ${route}: picker ${i} remains in view`);
      }
      await page.keyboard.press('Tab');
      assert.equal(await dialog.locator('[data-theme-reset]').evaluate(element => document.activeElement === element), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px ${route}: no overflow`);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.locator(opener).evaluate(element => document.activeElement === element), true, 'focus returns to opener');
    }
    await page.goto(base + '/login');
    assert.match(await page.locator('#auth-card').evaluate(element => getComputedStyle(element).backdropFilter), /blur\(/);
    await page.locator('#tab-signup').click();
    assert.equal(await page.locator('#signup-form').isVisible(), true);
    assert.equal(await page.locator('#signin-form').isHidden(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: login fits`);
    await page.locator('.zeus-header-actions a[href="login.html"]').click();
    await page.locator('#zeus-login-modal').waitFor({ state: 'visible' });
    assert.match(await page.locator('#zeus-login-modal .zeus-modal').evaluate(element => getComputedStyle(element).backdropFilter), /blur\(/);
    assert.equal(await page.locator('.zeus-login-brand-name').evaluate(element => getComputedStyle(element).color), 'rgb(255, 255, 255)');
    assert.deepEqual(errors, []);
    assert.deepEqual(violations, []);
    await context.close();
  }

  // Compare actual composited logo pixels on a stable backdrop: recolouring the
  // exact mark changes its pixels but leaves the wordmark region untouched.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    const logo = page.locator('.zeus-logo-btn .nav-logo');
    await logo.evaluate(element => { element.style.background = '#000'; });
    const imageBox = await logo.locator('img').boundingBox();
    assert.ok(Math.abs(imageBox.width / imageBox.height - 360 / 84) < .02, 'main logo keeps its original aspect ratio');
    const before = await logo.screenshot({ animations: 'disabled' });
    await page.evaluate(color => {
      const current = window.ZeusTheme.read();
      window.ZeusTheme.apply(window.ZeusTheme.setColor(current, 'logo', color));
    }, selected.logo);
    const after = await logo.screenshot({ animations: 'disabled' });
    const a = await sharp(before).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const b = await sharp(after).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual(a.info, b.info);
    let changedMark = 0, changedWord = 0, whiteWord = 0;
    const boundary = Math.ceil(a.info.width * .19) + 2;
    for (let y = 0; y < a.info.height; y++) for (let x = 0; x < a.info.width; x++) {
      const offset = (y * a.info.width + x) * a.info.channels;
      const changed = [0, 1, 2].some(i => Math.abs(a.data[offset + i] - b.data[offset + i]) > 3);
      if (x < boundary && changed) changedMark++;
      if (x >= boundary && changed) changedWord++;
      if (x >= boundary && a.data[offset] > 180 && a.data[offset + 1] > 180 && a.data[offset + 2] > 180) whiteWord++;
    }
    assert.ok(changedMark > 30, 'colour control changes the logo mark');
    assert.equal(changedWord, 0, 'the ZEUS wordmark pixels do not change');
    assert.ok(whiteWord > 30, 'the wordmark remains white');
    assert.deepEqual(errors, []);
    await context.close();
  }

  console.log('PASS: fixture film shelves, palette persistence, contrast states, glass, logo pixels, party, keyboard and mobile.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
