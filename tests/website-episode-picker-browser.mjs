// Episode picker tests use the real watch.js UI with mocked TMDB and Vidora.
// They verify controls and URL changes, not live playback or party sync.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const episodes = (count, prefix) => Array.from({ length: count }, (_, i) => ({
  id: i + 1, episode_number: i + 1, name: `${prefix} episode ${i + 1}`,
  overview: 'Fixture episode', still_path: `/still-${i + 1}.jpg`
}));
const show = { id: 42, name: 'Fixture Show', first_air_date: '2020-01-01', poster_path: '/show.jpg',
  backdrop_path: '/show-backdrop.jpg', vote_average: 7.5, overview: 'A show from the fixture.',
  seasons: [{ season_number: 1, name: 'Season 1', episode_count: 50 },
    { season_number: 2, name: 'Season 2', episode_count: 2 }], credits: { cast: [] }, similar: { results: [] } };
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#45314f"/></svg>';
let server, browser;
try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || pathname.startsWith('/media/')) return response.writeHead(404).end();
    fs.readFile(file, (error, data) => {
      if (error) return response.writeHead(404).end();
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  // Optional audit uses an existing local axe-core installation, not a runtime dependency.
  async function audit(page, selector) {
    if (!process.env.ZEUS_AXE_PATH) return;
    if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({ path: process.env.ZEUS_AXE_PATH });
    const violations = await page.evaluate(async target => {
      const result = await window.axe.run(target, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
      return result.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) }));
    }, selector);
    assert.deepEqual(violations, [], `accessibility audit: ${selector}`);
  }

  async function setup({ width = 1280, touch = false, theme = 'dark', noEnhancement = false, appearance = {} } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 750 }, isMobile: touch, hasTouch: touch,
      reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [], playerRequests = [];
    await context.addInitScript(({ theme, appearance }) => {
      localStorage.setItem('zeus_intro_seen_v1', '1');
      localStorage.setItem('streamverse_disclaimer_dismissed', '1');
      localStorage.setItem('zeus_auto_mode_v1', '0');
      localStorage.setItem('zeus_settings', JSON.stringify({ ...appearance, theme }));
    }, { theme, appearance });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(base + '/') && noEnhancement && url.includes('/episode-picker.js')) return route.abort();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const endpoint = new URL(url).pathname.replace(/^\/3/, '');
        let data = { results: [] };
        if (endpoint === '/tv/42') data = show;
        else if (endpoint === '/tv/42/season/1') data = { episodes: episodes(50, 'First season') };
        else if (endpoint === '/tv/42/season/2') data = { episodes: episodes(2, 'Second season') };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      if (url.startsWith('https://vidora.ac/')) {
        playerRequests.push(url);
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Mock player</title>' });
      }
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/watch.html?id=42&type=tv&season=1&episode=3');
    await page.waitForFunction(() => document.querySelector('#watch-episode-select')?.options.length === 50);
    return { context, page, errors, playerRequests };
  }

  // Arrow, Home/End, Enter, Escape, scrolling, native change and Next all
  // use the existing select and player state rather than a second controller.
  {
    const { context, page, errors, playerRequests } = await setup();
    const trigger = page.locator('#episode-trigger');
    const native = page.locator('#watch-episode-select');
    const list = page.locator('#episode-listbox');
    await page.waitForFunction(() => document.querySelector('#episode-trigger-label')?.textContent.startsWith('E03'));
    assert.equal(await native.isHidden(), true);
    assert.equal(await trigger.getAttribute('role'), 'combobox');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await native.inputValue(), '3');
    await trigger.focus();
    assert.notEqual(await trigger.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
    await page.keyboard.press('ArrowDown');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await trigger.getAttribute('aria-activedescendant'), 'episode-option-2');
    assert.equal(await list.locator('[role="option"]').count(), 50);
    await audit(page, '#episode-picker');
    const metrics = await list.evaluate(node => ({ height: node.getBoundingClientRect().height,
      scroll: node.scrollHeight, client: node.clientHeight, background: getComputedStyle(node).backgroundColor,
      blur: getComputedStyle(node).backdropFilter }));
    assert.ok(metrics.height <= 289 && metrics.scroll > metrics.client, JSON.stringify(metrics));
    assert.match(metrics.background, /0\.7\)/);
    assert.equal(metrics.blur, 'none', 'the existing clean-player performance safeguard is respected');
    await page.keyboard.press('ArrowDown');
    assert.equal(await trigger.getAttribute('aria-activedescendant'), 'episode-option-3');
    await page.keyboard.press('Escape');
    assert.equal(await native.inputValue(), '3', 'Escape does not commit the highlighted option');
    assert.equal(await list.isHidden(), true);
    assert.equal(await trigger.evaluate(node => document.activeElement === node), true);

    await trigger.click();
    await list.locator('[role="option"]').nth(4).click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get('episode') === '5');
    assert.equal(await native.inputValue(), '5', 'mouse selection uses the existing player change handler');
    assert.equal(await trigger.evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    assert.equal(await list.isHidden(), true, 'Tab closes without trapping focus');
    assert.equal(await native.inputValue(), '5');
    await trigger.focus();
    await page.keyboard.type('e10');
    assert.equal(await trigger.getAttribute('aria-activedescendant'), 'episode-option-9', 'typeahead moves the active option');
    await page.keyboard.press('Escape');
    assert.equal(await native.inputValue(), '5', 'typeahead does not commit until selected');
    assert.match(await page.locator('#next-episode').evaluate(node => getComputedStyle(node).backgroundColor), /0\.7\)/);
    assert.equal(await page.locator('#next-episode').evaluate(node => getComputedStyle(node).backdropFilter), 'none',
      'glass buttons retain the clean-player safeguard');
    await page.keyboard.press('End');
    assert.equal(await trigger.getAttribute('aria-activedescendant'), 'episode-option-49');
    assert.ok(await list.evaluate(node => node.scrollTop > 0), 'active item scrolls inside the bounded list');
    if (process.env.ZEUS_GLASS_SHOTS) await page.locator('#episode-controls').screenshot({ path: '/tmp/zeus-glass-episode-desktop.png' });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('episode') === '50');
    assert.equal(await native.inputValue(), '50');
    assert.match(await trigger.innerText(), /^E50/);
    assert.equal(await list.isHidden(), true);
    await page.locator('#next-episode').click();
    await page.waitForFunction(() => {
      const params = new URLSearchParams(location.search);
      return params.get('season') === '2' && params.get('episode') === '1' &&
        document.querySelector('#episode-trigger-label').textContent.startsWith('E01');
    });
    assert.equal(await native.inputValue(), '1', 'rollover keeps the current selection');
    await page.locator('#next-episode').click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get('episode') === '2' &&
      document.querySelector('#episode-trigger-label').textContent.startsWith('E02'));
    assert.equal(await native.inputValue(), '2', 'same-season Next updates the displayed selection');
    await page.waitForFunction(() => document.querySelector('#player-frame').src.includes('/tv/42/2/2'));
    assert.ok(playerRequests.some(url => url.includes('/tv/42/2/2')), 'the unchanged player receives the next episode');
    await page.locator('#prev-episode').click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get('episode') === '1' &&
      document.querySelector('#episode-trigger-label').textContent.startsWith('E01'));

    // Existing bridge disables the original select. The replacement follows it
    // without modifying the room logic or the player implementation.
    await page.evaluate(() => window.ZeusWatchPartyBridge.enter('vidora'));
    await page.waitForFunction(() => document.querySelector('#episode-trigger').disabled);
    assert.equal(await native.isDisabled(), true);
    await page.evaluate(() => window.ZeusWatchPartyBridge.exit());
    await page.waitForFunction(() => !document.querySelector('#episode-trigger').disabled);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - keyboard, bounded scroll, selection, Next, Prev and disabled bridge');

  // A touch user can open and tap a long list, with no page overflow. Repeat
  // under Bright so both themes are checked on the actual watch control.
  for (const [width, theme] of [[320, 'dark'], [375, 'bright']]) {
    const { context, page, errors } = await setup({ width, theme, touch: true });
    const trigger = page.locator('#episode-trigger'), list = page.locator('#episode-listbox');
    await page.waitForFunction(() => document.querySelector('#episode-trigger-label')?.textContent.startsWith('E03'));
    await trigger.tap();
    assert.equal(await list.isVisible(), true);
    await audit(page, '#episode-picker');
    const box = await list.boundingBox();
    assert.ok(box.x >= -1 && box.x + box.width <= width + 1 && box.y >= -1 && box.y + box.height <= 751,
      `${width}: ${JSON.stringify(box)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await list.evaluate(node => getComputedStyle(node).opacity), '1');
    assert.equal(await list.locator('[role="option"]').nth(3).evaluate(node => getComputedStyle(node).opacity), '1');
    await list.locator('[role="option"]').nth(3).tap();
    await page.waitForFunction(() => new URLSearchParams(location.search).get('episode') === '4');
    assert.match(await trigger.innerText(), /^E04/);
    assert.equal(await list.isHidden(), true);
    await trigger.tap();
    if (process.env.ZEUS_GLASS_SHOTS) await page.screenshot({ path: `/tmp/zeus-glass-episode-viewport-${width}.png` });
    await page.keyboard.press('Escape');
    assert.equal(await list.isHidden(), true);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - touch, viewport fit and both themes');

  // A programmatically opened dialog must still cover the menu even if a
  // menu was already open; pointer-driven outside clicks normally close it.
  {
    const { context, page, errors } = await setup({ width: 375, touch: true });
    await page.waitForFunction(() => document.documentElement.classList.contains('zeus-clean') &&
      document.querySelector('#episode-trigger-label')?.textContent.startsWith('E03'));
    await page.locator('#episode-trigger').tap();
    await page.evaluate(() => document.querySelector('#servers-btn').click());
    await page.waitForSelector('#server-modal.open');
    const onTop = selector => page.locator('#episode-listbox').evaluate((node, modalSelector) => {
      const rect = node.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return Boolean(top && top.closest(modalSelector));
    }, selector);
    assert.equal(await onTop('#server-modal'), true, 'server dialog covers the open menu');
    await page.evaluate(() => document.querySelector('#server-modal-close').click());
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#server-modal')).visibility === 'hidden');
    await page.evaluate(() => document.querySelector('.zeus-header-actions a[href="settings.html"]').click());
    await page.locator('#zeus-settings-modal').waitFor({ state: 'visible' });
    assert.equal(await onTop('#zeus-settings-modal'), true, 'settings dialog covers the open menu');
    await page.keyboard.press('Escape');
    await page.locator('#zeus-settings-modal').waitFor({ state: 'hidden' });
    await page.locator('#episode-trigger').focus();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#episode-listbox').isHidden(), true);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok - server and settings dialogs stack above the mobile episode menu');
  }

  // The selected/highlighted row stays legible when translucent glass sits
  // above white video or artwork, including the lightest custom palette.
  // Compute the actual browser colours, compositing both the list and its
  // active row rather than checking the glass alone.
  {
    const components = value => {
      const values = value.match(/[\d.]+/g).map(Number);
      return [values.slice(0, 3), values.length > 3 ? values[3] : 1];
    };
    const composite = ([rgb, alpha], backdrop) => rgb.map((value, index) => value * alpha + backdrop[index] * (1 - alpha));
    const luminance = rgb => rgb.map(value => value / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const ratio = (a, b) => {
      const x = luminance(a), y = luminance(b);
      return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
    };
    for (const theme of ['dark', 'bright']) for (const appearance of [
      {}, { glass: 'clear', colors: { surface: '#ffffff', text: '#000000', muted: '#000000', border: '#ffffff' } }
    ]) {
      const { context, page, errors } = await setup({ theme, appearance });
      await page.waitForFunction(() => document.querySelector('#episode-trigger-label')?.textContent.startsWith('E03'));
      await page.locator('#episode-trigger').click();
      const styles = await page.locator('#episode-listbox .episode-option.is-active').evaluate(node => ({
        text: getComputedStyle(node.firstElementChild).color,
        active: getComputedStyle(node).backgroundColor,
        outline: getComputedStyle(node).boxShadow,
        list: getComputedStyle(node.parentElement).backgroundColor,
        opacity: getComputedStyle(node.firstElementChild).opacity
      }));
      const surface = composite(components(styles.list), [255, 255, 255]);
      const highlighted = composite(components(styles.active), surface);
      assert.equal(styles.opacity, '1');
      assert.notEqual(styles.outline, 'none', `${theme}: active row has a visible outline on dark video`);
      assert.ok(ratio(components(styles.text)[0], surface) >= 4.5, `${theme}: ordinary row over white video`);
      assert.ok(ratio(components(styles.text)[0], highlighted) >= 4.5,
        `${theme}: active row over white video (${ratio(components(styles.text)[0], highlighted).toFixed(2)}; ${JSON.stringify(styles)})`);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('ok - both themes keep active episode text readable over white video');
  }

  // If enhancement cannot initialize, the original native select stays usable.
  {
    const { context, page, errors } = await setup({ noEnhancement: true });
    const native = page.locator('#watch-episode-select');
    assert.equal(await native.isVisible(), true);
    assert.equal(await page.locator('#episode-trigger').isHidden(), true);
    await native.selectOption('4');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('episode') === '4');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - native select fallback without enhancement script');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
