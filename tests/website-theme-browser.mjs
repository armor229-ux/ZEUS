// Browser regressions for the visual update. TMDB, art, players, ads,
// Supabase and other external services are mocked or blocked. This does not
// establish live playback, authentication against a service, or room sync.
// ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-theme-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const films = Array.from({ length: 12 }, (_, index) => ({
  id: index + 1, media_type: 'movie', title: `Fixture Film ${index + 1}`,
  poster_path: `/poster-${index + 1}.jpg`, backdrop_path: `/backdrop-${index + 1}.jpg`,
  overview: 'A film from the test fixture.', release_date: '2024-02-03', vote_average: 7.5,
  genre_ids: [28, 35], original_language: 'en',
  ...(index === 1 ? { production_companies: [{ name: 'Existing Studio' }] } : {})
}));
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#4a314f"/><circle cx="350" cy="120" r="90" fill="#b77f68"/></svg>';
let server, browser;

try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/') pathname = '/index.html';
    const clean = { '/genre': '/genre.html', '/discover': '/browse.html', '/watch': '/watch.html',
      '/party': '/party.html', '/login': '/login.html', '/settings': '/settings.html' };
    pathname = clean[pathname] || pathname;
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
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function setup({ width = 1280, motion = 'no-preference', javascript = true, stored, blocked = false, tmdb = {} } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: motion,
      javaScriptEnabled: javascript, serviceWorkers: 'block' });
    const originalImages = [], external = [], errors = [], violations = [], tmdbRequests = [];
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url);
        tmdbRequests.push(parsed);
        const trending = parsed.pathname.endsWith('/trending/all/week');
        const genreRequest = parsed.pathname.endsWith('/discover/movie') && parsed.searchParams.has('with_genres');
        if ((trending && tmdb.trending === 'error') || (genreRequest && tmdb.genres === 'error')) {
          return route.fulfill({ status: 503, contentType: 'application/json', body: '{"status_message":"Fixture unavailable"}' });
        }
        let data = { page: 1, total_pages: 1, results: films };
        if (trending && tmdb.trending === 'empty') data = { results: [] };
        else if (/\/videos$/.test(parsed.pathname)) data = { results: [] };
        else if (/\/genre\/.*\/list$/.test(parsed.pathname)) data = { genres: [] };
        else if (/\/(movie|tv)\/\d+$/.test(parsed.pathname)) {
          data = { ...films[0], production_companies: [{ name: 'Fixture Pictures' }],
            credits: { cast: [] }, similar: { results: [] } };
        } else if (genreRequest) {
          const genre = parsed.searchParams.get('with_genres');
          data = { results: tmdb.genres === 'empty' ? [] : genre === '28' || genre === '35' ? films : [] };
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      }
      if (url.startsWith('https://image.tmdb.org/')) {
        if (url.includes('/t/p/original/')) originalImages.push(url);
        return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      }
      external.push(url);
      return route.abort();
    });
    if (javascript) await context.addInitScript(({ stored, blocked }) => {
      if (window.top !== window) return;
      if (blocked) {
        Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('storage blocked'); } });
      } else {
        localStorage.setItem('zeus_intro_seen_v1', '1');
        if (stored !== undefined) localStorage.setItem('zeus_settings', stored);
      }
    }, { stored, blocked });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.text().includes('Content Security Policy')) violations.push(message.text()); });
    return { context, page, originalImages, external, errors, violations, tmdbRequests };
  }

  // The homepage has an actual no-JavaScript navigation/fallback, not a covering loader.
  {
    const { context, page } = await setup({ javascript: false, width: 375 });
    await page.goto(base + '/');
    assert.equal(await page.locator('noscript').count(), 1);
    assert.equal(await page.locator('noscript .hero-title').isVisible(), true);
    assert.equal(await page.locator('#hero-skeleton').isVisible(), false);
    assert.equal(await page.locator('#genre-jump').isHidden(), true);
    assert.equal(await page.locator('nav a[href="/genre"]').count(), 1);
    await page.goto(base + '/party.html');
    assert.equal(await page.locator('.party-action[href="login.html"]').count(), 1);
    assert.equal(await page.locator('.party-action[href="settings.html"]').count(), 1);
    await context.close();
  }

  // The default, available metadata, bounded preloading, real genre targets,
  // smooth indicator, artwork light, accessible dialogs and cross-page persistence.
  {
    const { context, page, originalImages, errors, violations, tmdbRequests } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('.hero-slide.active .hero-title');
    await page.waitForFunction(() => document.querySelectorAll('#genre-jump option').length === 3);
    await page.waitForSelector('#genre-row .genre-card');
    const genreRequests = tmdbRequests.filter(url => url.pathname.endsWith('/discover/movie') && url.searchParams.has('with_genres'));
    assert.equal(genreRequests.length, 8, 'each genre result is shared by the mood card and the on-page rail');
    assert.equal(new Set(genreRequests.map(url => url.searchParams.get('with_genres'))).size, 8);
    await page.evaluate(() => stopAutoSlide());
    assert.deepEqual(await page.locator('#genre-jump option').allTextContents(), ['Genres ▾', 'Comedy', 'Action']);
    assert.deepEqual(await page.locator('#genre-sections .genre-subsection:not([hidden]) .section-header > h3').allTextContents(), ['Comedy', 'Action']);
    assert.equal(await page.locator('#section-arabic, #section-turkish, #hero-prev, #hero-next, #hero-dots, .hero-media-type').count(), 0);
    assert.equal(await page.locator('.hero-slide.active .hero-title').textContent(), 'Fixture Film 1');
    assert.equal(await page.locator('.hero-slide.active .rating-badge').innerText(), '7.5');
    await page.waitForFunction(() => document.querySelector('.hero-slide.active .hero-studio')?.textContent === 'Fixture Pictures');
    await page.waitForSelector('#top10-row .caption-studio');
    assert.equal(await page.locator('#top10-row .caption-studio').first().textContent(), 'Existing Studio');
    assert.equal(await page.locator('#recent-4k-row .card-flag').count(), 0, 'no unsupported 4K badges');
    assert.equal(await page.locator('.hero-slide:not(.active):not([inert])').count(), 0);
    await page.waitForTimeout(200);
    assert.equal(new Set(originalImages).size, 2, 'only active and next original artworks are requested');
    assert.ok(originalImages.every(url => /\/t\/p\/original\//.test(url)));
    const defaultTheme = await page.evaluate(() => ({ accent: document.documentElement.dataset.accent,
      ambient: document.documentElement.dataset.ambient, tint: document.documentElement.dataset.ambientTint,
      thumb: getComputedStyle(document.querySelector('.zeus-navpill-thumb')).backgroundColor,
      logo: document.querySelector('.zeus-logo-img').getAttribute('src'),
      noOverflow: document.documentElement.scrollWidth <= innerWidth }));
    assert.deepEqual(defaultTheme, { accent: 'violet', ambient: 'subtle', tint: 'accent',
      thumb: 'rgb(190, 170, 255)', logo: 'logo.svg?v=2', noOverflow: true });
    assert.equal(await page.locator('.zeus-navpill .active').getAttribute('aria-current'), 'page');
    await page.evaluate(() => { document.body.dataset.scrollFast = '1'; });
    assert.equal(await page.locator('.zeus-navpill').evaluate(element => getComputedStyle(element).backdropFilter), 'none',
      'fast-scroll guard still disables expensive glass blur');
    await page.evaluate(() => { delete document.body.dataset.scrollFast; });

    // Inspect the thumb in the same task as the click: no debounce or wait.
    const immediate = await page.evaluate(() => {
      document.addEventListener('click', event => event.preventDefault(), { capture: true, once: true });
      const target = document.querySelector('.zeus-navpill a[href="/discover"]');
      const thumb = document.querySelector('.zeus-navpill-thumb');
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      return { active: target.classList.contains('active'), x: thumb.style.transform,
        expected: `translate3d(${target.offsetLeft}px, 0px, 0px)`, width: thumb.style.width, expectedWidth: `${target.offsetWidth}px` };
    });
    assert.equal(immediate.active, true);
    assert.equal(immediate.x, immediate.expected);
    assert.equal(immediate.width, immediate.expectedWidth);
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.waitForFunction(() => {
      const item = document.querySelector('.zeus-navpill .active'), thumb = document.querySelector('.zeus-navpill-thumb');
      return thumb.style.width === item.offsetWidth + 'px' && thumb.style.transform === `translate3d(${item.offsetLeft}px, 0px, 0px)`;
    });

    // Offscreen rails use estimated heights. A jump must still land correctly
    // after they render, not merely pass through the target during animation.
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.home-main .movies-row'))
      .every(row => !row.querySelector('.skeleton-card')));
    await page.evaluate(() => {
      window.__genreScrollEnded = false;
      document.addEventListener('scrollend', event => {
        if (event.target === document) window.__genreScrollEnded = true;
      });
    });
    await page.locator('#genre-jump').selectOption('genre-on-page-28');
    await page.waitForFunction(() => window.__genreScrollEnded, null, { timeout: 6000 });
    await page.waitForTimeout(200);
    const jump = await page.evaluate(() => {
      const target = document.querySelector('#genre-on-page-28');
      return { top: target.getBoundingClientRect().top,
        header: document.querySelector('.zeus-navpill').getBoundingClientRect().bottom,
        margin: parseFloat(getComputedStyle(target).scrollMarginTop),
        measuring: document.querySelector('.home-main').classList.contains('zeus-measure-rails'),
        visibility: getComputedStyle(document.querySelector('#popular-row')).contentVisibility };
    });
    assert.ok(jump.top >= jump.header + 4 && jump.top <= jump.header + 110, 'genre lands below the header: ' + JSON.stringify(jump));
    assert.ok(Math.abs(jump.top - jump.margin) <= 2, 'genre lands at its requested scroll margin: ' + JSON.stringify(jump));
    assert.equal(jump.measuring, false, 'temporary measurement is released');
    assert.equal(jump.visibility, 'auto', 'ordinary offscreen rail optimization is restored');
    assert.equal(await page.locator('#genre-films-28 .movie-card').count(), 8);
    const card = page.locator('#genre-films-28 .movie-card').first();
    await card.locator('.card-link').focus();
    await page.waitForFunction(() => document.querySelector('.zeus-art-wash.is-active'));
    const light = await page.evaluate(() => ({
      active: document.querySelector('.zeus-art-wash.is-active')?.style.backgroundImage,
      art: document.querySelector('#genre-films-28 .poster-img').currentSrc,
      count: document.querySelectorAll('.zeus-art-wash').length,
      outline: getComputedStyle(document.activeElement).outlineStyle
    }));
    assert.ok(light.active.includes(light.art), 'ambient wash reuses the card artwork');
    assert.equal(light.count, 2);
    assert.notEqual(light.outline, 'none');
    await page.evaluate(() => window.ZeusTheme.apply({ ...window.ZeusTheme.read(), ambient: 'off' }));
    assert.equal(await page.locator('.zeus-art-wash.is-active').count(), 0, 'off clears art even while a card retains focus');
    await page.evaluate(() => window.ZeusTheme.apply({ ...window.ZeusTheme.read(), ambient: 'subtle' }));
    assert.equal(await page.locator('.zeus-art-wash.is-active').count(), 1, 'restoring light follows the focused card');
    await page.locator('.zeus-logo-btn').focus();
    await page.mouse.move(2, 2);
    await page.waitForFunction(() => !document.querySelector('.zeus-art-wash.is-active'));
    await card.locator('.card-link').dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
    assert.equal(await page.locator('.zeus-art-wash.is-active').count(), 1, 'touch provides temporary light');
    await card.locator('.card-link').dispatchEvent('pointercancel', { pointerType: 'touch', bubbles: true });
    await page.waitForFunction(() => !document.querySelector('.zeus-art-wash.is-active'));
    assert.equal(await card.locator('.card-trailer').count(), 0, 'touch never starts a trailer');

    const settingsLink = page.locator('.zeus-header-actions a[href="settings.html"]');
    await settingsLink.click();
    const dialog = page.locator('#zeus-settings-modal');
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.activeElement.className), 'zeus-modal-close');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#zeus-settings-modal')), true, 'focus stays in dialog');
    await dialog.locator('label.zeus-swatch--emerald').click();
    await dialog.locator('#zm-ambient').selectOption('medium');
    await dialog.locator('#zm-tint').selectOption('blue');
    await dialog.locator('#zm-glass').selectOption('solid');
    await dialog.locator('#zm-logo').selectOption('monochrome');
    assert.deepEqual(await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return [d.accent, d.ambient, d.ambientTint, d.glass, d.logo];
    }), ['emerald', 'medium', 'blue', 'solid', 'monochrome']);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await settingsLink.evaluate(element => document.activeElement === element), true, 'focus returned to opener');
    assert.equal(await page.locator('.zeus-logo-img').getAttribute('src'), 'logo.svg?v=2');
    assert.equal(await page.locator('.zeus-logo-img').evaluate(element => getComputedStyle(element).filter.includes('grayscale')), true);

    const loginLink = page.locator('.zeus-header-actions a[href="login.html"]');
    await loginLink.click();
    const login = page.locator('#zeus-login-modal');
    await login.waitFor({ state: 'visible' });
    assert.equal(await login.locator('input[type="email"]').first().evaluate(element => document.activeElement === element), true);
    await page.keyboard.press('Escape');
    await login.waitFor({ state: 'hidden' });
    assert.equal(await loginLink.evaluate(element => document.activeElement === element), true);

    // Existing local-account flow still works; no external auth is contacted.
    await loginLink.click();
    await login.waitFor({ state: 'visible' });
    await login.locator('.zeus-signup-link').click();
    await login.locator('#zeus-login-signup input[type="email"]').fill('test@example.com');
    await login.locator('#zeus-login-signup input[type="password"]').fill('example-pass-123');
    await login.locator('#zeus-login-signup button[type="submit"]').click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('zeus_current_user') || 'null')?.email === 'test@example.com');
    await login.waitFor({ state: 'hidden' });
    await loginLink.click();
    await login.waitFor({ state: 'visible' });
    assert.equal(await login.locator('.zeus-login-signedin-email').textContent(), 'test@example.com');
    await login.locator('.zeus-login-signout').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('zeus_current_user')), null);
    await page.keyboard.press('Escape');
    await login.waitFor({ state: 'hidden' });

    // Modified clicks are never hijacked by the dialog or navigation handlers.
    const modifiedPrevented = await page.evaluate(() => {
      let beforeCleanup;
      document.addEventListener('click', event => { beforeCleanup = event.defaultPrevented; event.preventDefault(); }, { once: true });
      document.querySelector('.zeus-header-actions a[href="login.html"]').dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
      return beforeCleanup;
    });
    assert.equal(modifiedPrevented, false);

    for (const route of ['/browse.html', '/movie.html?id=1', '/watch.html?id=1&type=movie', '/login.html?return=%2Fwatch', '/settings.html', '/party.html']) {
      await page.goto(base + route);
      if (route.startsWith('/login.html?')) assert.equal(new URL(page.url()).searchParams.get('return'), '/watch');
      assert.deepEqual(await page.evaluate(() => {
        const d = document.documentElement.dataset;
        return [d.accent, d.ambient, d.ambientTint, d.glass, d.logo];
      }), ['emerald', 'medium', 'blue', 'solid', 'monochrome'], route + ': preferences persist');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, route + ': no overflow');
      if (route === '/settings.html') {
        await page.locator('.zeus-header-actions a[href="settings.html"]').click();
        await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
        await page.locator('#zm-logo').selectOption('original');
        await page.locator('#zeus-settings-modal .zeus-range[data-setting="subtitleSize"]').fill('125');
        assert.equal(await page.locator('main.settings-page .zeus-range[data-setting="subtitleSize"]').inputValue(), '125',
          'modal slider syncs the direct settings page');
        await page.keyboard.press('Escape');
        await page.locator('#zeus-settings-modal').waitFor({ state: 'hidden' });
        await page.locator('#appearance-ambient').selectOption('off');
        assert.equal(await page.evaluate(() => document.documentElement.dataset.logo), 'original',
          'direct-page changes do not overwrite a newer modal preference');
        await page.locator('#appearance-ambient').selectOption('medium');
        await page.locator('#appearance-logo').selectOption('monochrome');
      }
    }
    assert.equal(await page.locator('#party-player').getAttribute('src'), 'about:blank');
    await page.locator('.party-action[href="settings.html"]').click();
    await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#zm-tint').inputValue(), 'blue');
    await page.locator('#zm-logo').selectOption('original');
    await page.keyboard.press('Escape');
    await page.locator('#zeus-settings-modal').waitFor({ state: 'hidden' });
    await page.locator('.party-action[href="login.html"]').click();
    await page.locator('#zeus-login-modal').waitFor({ state: 'visible' });
    await page.locator('#zeus-login-modal .zeus-signup-link').click();
    await page.locator('#zeus-login-signup input[type="email"]').fill('party@example.com');
    await page.locator('#zeus-login-signup input[type="password"]').fill('party-pass-123');
    await page.locator('#zeus-login-signup button[type="submit"]').click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('zeus_current_user') || 'null')?.email === 'party@example.com');
    await page.locator('#zeus-login-modal').waitFor({ state: 'hidden' });
    await page.locator('.party-action[href="login.html"]').click();
    await page.locator('#zeus-login-modal .zeus-login-signout').click();
    await page.keyboard.press('Escape');
    await page.locator('#zeus-login-modal').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => localStorage.getItem('zeus_current_user')), null);
    await page.locator('#join-tab').focus();
    await page.keyboard.press('ArrowRight');
    // The join tab is already selected only when navigating from create, so verify normal tab selection directly.
    await page.locator('#create-tab').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#join-tab').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#join-form').isVisible(), true);
    assert.equal(await page.locator('#party-player').getAttribute('src'), 'about:blank');
    assert.deepEqual(errors, []);
    assert.deepEqual(violations, []);
    await context.close();
  }

  // Failed or empty TMDB data leaves a working genre fallback and a
  // retryable hero. A successful retry must remove the only skeleton.
  for (const mode of ['error', 'empty']) {
    const fixture = { trending: mode, genres: mode };
    const { context, page, errors, tmdbRequests } = await setup({ tmdb: fixture });
    await page.goto(base + '/');
    await page.locator('#hero-error').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelectorAll('#genre-row .genre-card').length === 8);
    assert.equal(await page.locator('#hero-skeleton[hidden]').count(), 1, mode + ': skeleton is hidden');
    assert.equal(await page.locator('#genre-jump').isHidden(), true, mode + ': no dead genre jumps');
    assert.equal(await page.locator('#genre-sections .genre-subsection:not([hidden])').count(), 0);
    assert.equal(await page.locator('.zeus-navpill a[href="/genre"]').count(), 1, mode + ': browse fallback remains');
    assert.equal(tmdbRequests.filter(url => url.pathname.endsWith('/discover/movie') && url.searchParams.has('with_genres')).length, 8);
    fixture.trending = 'ok';
    await page.locator('#hero-retry').click();
    await page.waitForSelector('.hero-slide.active .hero-title');
    assert.equal(await page.locator('#hero-skeleton').count(), 0, mode + ': retry releases the skeleton');
    assert.equal(await page.locator('#hero-error').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Cross-tab changes update both the direct settings page and an open
  // dialog without requiring a refresh or overwriting the other tab.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/settings.html');
    const other = await context.newPage();
    await other.goto(base + '/');
    await other.locator('.zeus-header-actions a[href="settings.html"]').click();
    await other.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    await other.locator('#zm-tint').selectOption('rose');
    await page.waitForFunction(() => document.documentElement.dataset.ambientTint === 'rose' &&
      document.querySelector('#appearance-tint').value === 'rose');
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    await other.locator('#zm-logo').selectOption('monochrome');
    await page.waitForFunction(() => document.documentElement.dataset.logo === 'monochrome' &&
      document.querySelector('#appearance-logo').value === 'monochrome' &&
      document.querySelector('#zm-logo').value === 'monochrome');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // All built-in accent/indicator combinations have readable contrast.
  {
    const { context, page } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('.zeus-navpill-thumb');
    const ratios = await page.evaluate(() => {
      const luminance = color => {
        const parts = color.match(/[\d.]+/g).slice(0, 3).map(value => Number(value) / 255);
        const linear = parts.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
        return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
      };
      return ['violet', 'gold', 'crimson', 'emerald'].map(accent => {
        window.ZeusTheme.apply({ accent });
        const foreground = luminance(getComputedStyle(document.querySelector('.zeus-navpill .active')).color);
        const background = luminance(getComputedStyle(document.querySelector('.zeus-navpill-thumb')).backgroundColor);
        return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
      });
    });
    assert.ok(ratios.every(ratio => ratio >= 4.5), 'active navigation meets text contrast');
    await context.close();
  }

  // Opening a selected title briefly tints from its existing detail artwork,
  // then returns to the theme without changing the detail route.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/movie.html?id=1');
    await page.waitForFunction(() => !!document.querySelector('.zeus-art-wash.is-active'));
    assert.ok((await page.locator('.zeus-art-wash.is-active').evaluate(element => element.style.backgroundImage)).includes('/t/p/w1280/backdrop-1.jpg'));
    await page.waitForFunction(() => !document.querySelector('.zeus-art-wash.is-active'), null, { timeout: 5000 });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Rotation is paused by pointer, keyboard focus, hidden tab, and motion settings.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('.hero-slide.active');
    await page.mouse.move(1200, 760); // below the hero
    await page.evaluate(() => { CONFIG.heroAutoPlayInterval = 350; startAutoSlide(); });
    await page.waitForFunction(() => document.querySelector('.hero-slide.active .hero-title')?.textContent !== 'Fixture Film 1');
    await page.locator('#hero').hover({ position: { x: 800, y: 200 } });
    const hovered = await page.locator('.hero-slide.active .hero-title').textContent();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.hero-slide.active .hero-title').textContent(), hovered, 'hover pauses');
    await page.locator('.hero-slide.active .btn-watchnow').focus();
    await page.mouse.move(1200, 760);
    const focused = await page.locator('.hero-slide.active .hero-title').textContent();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.hero-slide.active .hero-title').textContent(), focused, 'keyboard focus pauses');
    await page.locator('.zeus-logo-btn').focus();
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    const hidden = await page.locator('.hero-slide.active .hero-title').textContent();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.hero-slide.active .hero-title').textContent(), hidden, 'hidden document pauses');
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(previous => document.querySelector('.hero-slide.active .hero-title')?.textContent !== previous, hidden);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, originalImages, errors } = await setup({ motion: 'reduce' });
    await page.goto(base + '/');
    await page.waitForSelector('.hero-slide.active');
    await page.evaluate(() => { CONFIG.heroAutoPlayInterval = 250; startAutoSlide(); });
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.hero-slide.active .hero-title').textContent(), 'Fixture Film 1');
    assert.equal(new Set(originalImages).size, 1, 'no unused next preload in reduced motion');
    assert.ok(await page.locator('.hero-slide.active').evaluate(element => parseFloat(getComputedStyle(element).transitionDuration)) <= 0.001);
    assert.equal(await page.locator('.hero-trailer video').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Both motion preferences take effect after load: play links avoid the
  // lightning delay and ordinary navigation avoids the exit-fade delay.
  for (const mode of ['local', 'system']) {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('.hero-slide.active .btn-watchnow');
    if (mode === 'local') {
      await page.evaluate(() => {
        localStorage.setItem('zeus_settings', JSON.stringify({ reduceMotion: true }));
        window.ZeusTheme.apply(window.ZeusTheme.read());
      });
    } else await page.emulateMedia({ reducedMotion: 'reduce' });
    const intercepted = await page.evaluate(() => {
      let wasPrevented;
      document.addEventListener('click', event => { wasPrevented = event.defaultPrevented; event.preventDefault(); }, { once: true });
      document.querySelector('.hero-slide.active .btn-watchnow').dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      return wasPrevented;
    });
    assert.equal(intercepted, false, mode + ': watch click is not held for a flash');
    assert.equal(await page.locator('.lightning-overlay').count(), 0);
    await page.evaluate(() => window.addEventListener('beforeunload', () => {
      sessionStorage.setItem('theme-test-exit-classes', document.body.className);
    }));
    await Promise.all([
      page.waitForURL('**/discover'),
      page.locator('.zeus-navpill a[href="/discover"]').click()
    ]);
    const exitClasses = await page.evaluate(() => sessionStorage.getItem('theme-test-exit-classes'));
    assert.ok(exitClasses !== null && !/\b(?:page-exit|nav-leaving)\b/.test(exitClasses), mode + ': no navigation fade');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Exercise the hero's asynchronous trailer lifecycle without a real player:
  // stale lookups/events cannot revive a hidden, reduced-motion or old slide.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('.hero-slide.active');
    await page.evaluate(() => {
      heroHovered = true;
      stopAutoSlide();
      trailerSourceCache.clear();
      window.previewFixture = { pending: [], players: [], destroyed: 0 };
      getTrailerKey = id => new Promise(resolve => window.previewFixture.pending.push({ id, resolve }));
      orderedTrailerSources = () => ['https://fixture.invalid/trailer.mp4'];
      trailerChainEnabled = () => true;
      mountTrailerVideo = (layer, sources, callbacks) => {
        const video = document.createElement('video');
        layer.appendChild(video);
        window.previewFixture.players.push({ layer, video, callbacks });
        return { video, destroy() { video.remove(); window.previewFixture.destroyed++; } };
      };
      syncHeroTrailer();
    });
    await page.evaluate(() => window.previewFixture.pending[0].resolve('fixture'));
    await page.waitForFunction(() => window.previewFixture.players.length === 1);
    await page.evaluate(() => window.previewFixture.players[0].callbacks.onPlaying());
    await page.waitForSelector('.hero-trailer.playing');
    await page.evaluate(() => window.ZeusTheme.apply({ ...window.ZeusTheme.read(), ambient: 'medium' }));
    assert.equal(await page.evaluate(() => window.previewFixture.players.length), 1, 'unrelated appearance changes do not restart the trailer');
    await page.evaluate(() => {
      window.ZeusTheme.apply({ ...window.ZeusTheme.read(), reduceMotion: true });
      window.previewFixture.players[0].callbacks.onPlaying(); // a late event from the stopped player
    });
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.hero-trailer video').count(), 0);
    assert.equal(await page.locator('.hero-trailer.playing').count(), 0);
    assert.equal(await page.locator('#hero-mute-btn').isHidden(), true);
    await page.evaluate(() => {
      window.ZeusTheme.apply({ ...window.ZeusTheme.read(), reduceMotion: false });
      goToSlide(1);
      window.previewFixture.pending[1].resolve('stale');
    });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.previewFixture.players.length), 1, 'the previous slide lookup is ignored');
    await page.evaluate(() => window.previewFixture.pending[2].resolve('current'));
    await page.waitForFunction(() => window.previewFixture.players.length === 2);
    await page.evaluate(() => {
      window.previewFixture.players[0].callbacks.onPlaying();
      window.previewFixture.players[1].callbacks.onPlaying();
    });
    await page.waitForSelector('.hero-slide.active .hero-trailer.playing');
    assert.equal(await page.locator('.hero-trailer video').count(), 1, 'a stale event cannot destroy the new player');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => window.previewFixture.destroyed === 2);
    assert.equal(await page.locator('.hero-trailer video').count(), 0, 'system motion changes stop previews');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => window.previewFixture.pending.length === 4);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.previewFixture.pending[3].resolve('hidden');
    });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.previewFixture.players.length), 2, 'hidden tabs ignore pending previews');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
      window.previewFixture.pending[4].resolve('visible');
    });
    await page.waitForFunction(() => window.previewFixture.players.length === 3);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A card lookup already in flight cannot start after system motion changes.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('#top10-row .movie-card');
    await page.evaluate(() => {
      stopAutoSlide();
      getTrailerKey = () => new Promise(resolve => { window.resolveCardPreview = resolve; });
    });
    await page.locator('#top10-row .movie-card').first().hover();
    await page.waitForFunction(() => typeof window.resolveCardPreview === 'function');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.resolveCardPreview('fixture'));
    await page.waitForTimeout(700);
    assert.equal(await page.locator('.card-trailer').count(), 0);
    assert.equal(await page.locator('#top10-row .movie-card .trailer-fallback').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Small screens retain reachable controls and do not overflow the document.
  for (const width of [320, 375, 640, 768]) {
    const { context, page, errors } = await setup({ width });
    await page.goto(base + '/');
    await page.waitForFunction(() => document.querySelectorAll('#genre-jump option').length === 3);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + ': homepage fits');
    const items = await page.locator('.zeus-navpill .zeus-nav-item:visible').all();
    assert.equal(items.length, 7);
    await items[0].focus();
    for (let index = 0; index < items.length; index++) {
      if (index) await page.keyboard.press('Tab');
      const node = await items[index].elementHandle();
      try {
        await page.waitForFunction(element => {
          const item = element.getBoundingClientRect();
          const pill = element.closest('.zeus-navpill').getBoundingClientRect();
          return document.activeElement === element && item.left >= pill.left - 1 && item.right <= pill.right + 1;
        }, node, { timeout: 3000 });
      } catch (error) {
        const state = await items[index].evaluate(element => {
          const nav = element.closest('.zeus-navpill');
          const item = element.getBoundingClientRect(), pill = nav.getBoundingClientRect();
          return { text: element.textContent, focused: document.activeElement === element,
            item: [item.left, item.right], pill: [pill.left, pill.right], scroll: nav.scrollLeft };
        });
        throw new Error(`${width}px navigation item ${index} was not reachable: ${JSON.stringify(state)}`, { cause: error });
      }
      assert.equal(await items[index].evaluate(element => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit === element || element.contains(hit);
      }), true, width + ': focused navigation item is not covered');
    }
    await page.locator('#genre-jump').selectOption('genre-on-page-35');
    await page.waitForFunction(() => document.querySelector('#genre-on-page-35').getBoundingClientRect().top < innerHeight);
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + ': settings fits');
    await page.keyboard.press('Escape');
    await page.locator('#zeus-settings-modal').waitFor({ state: 'hidden' });
    await page.goto(base + '/party.html');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + ': party fits');
    await page.locator('.party-action[href="settings.html"]').click();
    await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + ': party dialog fits');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Invalid values are bounded without silently rewriting or migrating saved settings.
  {
    const raw = JSON.stringify({ accent: 'url(bad)', theme: 'other', ambient: 'invalid', ambientTint: 'invalid',
      glass: 'other', logo: 'other', reduceMotion: 'true' });
    const { context, page, errors } = await setup({ stored: raw });
    await page.goto(base + '/browse.html');
    assert.deepEqual(await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return [d.accent, d.theme, d.ambient, d.ambientTint, d.glass, d.logo, d.reduceMotion || ''];
    }), ['violet', 'dark', 'subtle', 'accent', 'soft', 'original', '']);
    assert.equal(await page.evaluate(() => localStorage.getItem('zeus_settings')), raw);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, errors } = await setup({ blocked: true });
    await page.goto(base + '/browse.html');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), 'violet');
    assert.deepEqual(errors, []);
    await context.close();
  }

  console.log('PASS: mocked responsive theme, dialogs, hero, genres, artwork lighting, keyboard and reduced-motion checks.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
