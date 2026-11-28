// Run with: node --test tests/website-motion.test.mjs
// Exercises the shared observer and image fallback without a browser dependency.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const api = fs.readFileSync(path.join(root, 'api.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const observerSource = api.slice(
  api.indexOf('// Observe only existing card surfaces'),
  api.indexOf('\nfunction initCommonUI()')
);
const imageSource = api.slice(
  api.indexOf('/** A small image fade'),
  api.indexOf('/** Escape user/API text')
);

function classList(...initial) {
  const names = new Set(initial);
  return {
    add(...values) { values.forEach(value => names.add(value)); },
    remove(...values) { values.forEach(value => names.delete(value)); },
    contains(value) { return names.has(value); },
    toggle(value, force) {
      const enabled = force === undefined ? !names.has(value) : force;
      if (enabled) names.add(value); else names.delete(value);
      return enabled;
    }
  };
}

function card() {
  return {
    nodeType: 1, isConnected: true, classList: classList('movie-card'),
    contains(node) { return node === this.focusedChild; }
  };
}

function boot({ withIntersection = true, withMutations = true, reduced = false } = {}) {
  const first = card();
  const surface = {
    children: [first],
    querySelectorAll(selector) {
      if (selector === ':scope > .movie-card.zeus-card-enter') {
        return this.children.filter(child => child.classList.contains('zeus-card-enter'));
      }
      assert.equal(selector, ':scope > .movie-card');
      return this.children;
    }
  };
  const listeners = new Map();
  const document = {
    activeElement: null,
    querySelectorAll(selector) {
      assert.equal(selector, '.movies-row, .movies-grid');
      return [surface];
    },
    addEventListener(name, callback) { listeners.set(name, callback); }
  };
  const motion = {
    matches: reduced,
    addEventListener(name, callback) { assert.equal(name, 'change'); this.changed = callback; }
  };
  let intersection;
  let mutations;
  class IntersectionObserver {
    constructor(callback, options) {
      intersection = {
        callback, options, targets: new Set(),
        observe(target) { this.targets.add(target); },
        unobserve(target) { this.targets.delete(target); }
      };
      return intersection;
    }
  }
  class MutationObserver {
    constructor(callback) {
      mutations = {
        callback, observations: [],
        observe(target, options) { this.observations.push({ target, options }); }
      };
      return mutations;
    }
  }
  const window = {
    IntersectionObserver: withIntersection ? IntersectionObserver : undefined,
    MutationObserver: withMutations ? MutationObserver : undefined,
    matchMedia: () => motion
  };
  const sandbox = { document, window, IntersectionObserver, MutationObserver };
  vm.runInNewContext(observerSource + '\nglobalThis.init = initCardEntrances;', sandbox);
  sandbox.init();
  return { first, surface, document, listeners, motion, intersection, mutations, init: sandbox.init };
}

function entry(target, { intersecting = true, top = 100, time = 1000 } = {}) {
  return { target, isIntersecting: intersecting, boundingClientRect: { top }, time };
}

test('card entrances fail open without either observer API', () => {
  for (const options of [{ withIntersection: false }, { withMutations: false }]) {
    const env = boot(options);
    assert.equal(env.intersection, undefined);
    assert.equal(env.mutations, undefined);
    assert.equal(env.first.classList.contains('zeus-card-enter'), false);
    assert.equal(env.listeners.size, 0);
  }
});

test('the observer is scoped, registers dynamic cards, and releases removed cards', () => {
  const env = boot();
  assert.equal(env.intersection.options.rootMargin, '0px');
  assert.equal(env.intersection.targets.has(env.first), true);
  assert.equal(env.mutations.observations.length, 1);
  assert.equal(env.mutations.observations[0].target, env.surface);
  assert.equal(env.mutations.observations[0].options.childList, true);
  assert.equal(env.mutations.observations[0].options.subtree, undefined);
  env.init();
  assert.equal(env.mutations.observations.length, 1, 'initialization is idempotent');

  const added = card();
  const skeleton = { nodeType: 1, classList: classList('skeleton-card') };
  env.first.classList.add('zeus-card-enter', 'zeus-card-from-top');
  env.mutations.callback([{ removedNodes: [env.first], addedNodes: [added, skeleton, { nodeType: 3 }] }]);
  assert.equal(env.intersection.targets.has(env.first), false);
  assert.equal(env.first.classList.contains('zeus-card-enter'), false, 'detached cards release animation state');
  assert.equal(env.intersection.targets.has(added), true);
  assert.equal(env.intersection.targets.has(skeleton), false);
});

test('entries animate on the way down and up, with cooldown and proper cleanup', () => {
  const env = boot();
  const animate = env.intersection.callback;
  animate([entry(env.first, { intersecting: false })]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), false);
  animate([entry(env.first, { top: 720 })]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), true);
  assert.equal(env.first.classList.contains('zeus-card-from-top'), false);
  env.listeners.get('animationend')({ target: env.first, animationName: 'other' });
  assert.equal(env.first.classList.contains('zeus-card-enter'), true);
  env.listeners.get('animationend')({ target: env.first, animationName: 'zeusCardEnter' });
  assert.equal(env.first.classList.contains('zeus-card-enter'), false);

  animate([entry(env.first, { top: -120, time: 1200 })]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), false, 'edge jitter is throttled');
  animate([entry(env.first, { top: -120, time: 1800 })]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), true);
  assert.equal(env.first.classList.contains('zeus-card-from-top'), true);
  env.listeners.get('animationcancel')({ target: env.first, animationName: 'zeusCardEnter' });
  assert.equal(env.first.classList.contains('zeus-card-enter'), false);
  assert.equal(env.first.classList.contains('zeus-card-from-top'), false);
});

test('reduced motion, focused cards, and disconnected cards never animate', () => {
  const env = boot({ reduced: true });
  const animate = env.intersection.callback;
  animate([entry(env.first)]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), false);
  env.motion.matches = false; // preference changes are read at the next entry
  env.first.focusedChild = {};
  env.document.activeElement = env.first.focusedChild;
  animate([entry(env.first)]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), false);
  env.document.activeElement = null;
  env.first.isConnected = false;
  animate([entry(env.first)]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), false);
  env.first.isConnected = true;
  animate([entry(env.first)]);
  assert.equal(env.first.classList.contains('zeus-card-enter'), true);
  env.listeners.get('focusin')({ target: { closest: () => env.first } });
  assert.equal(env.first.classList.contains('zeus-card-enter'), false, 'focus cancels an entrance immediately');
  env.first.classList.add('zeus-card-enter');
  env.motion.matches = true;
  env.motion.changed({ matches: true });
  assert.equal(env.first.classList.contains('zeus-card-enter'), false, 'a preference change clears active entrances');
});

test('posters stay visible by default and loading/error classes fail open', () => {
  assert.match(css, /\.poster-img\s*\{[^}]*opacity:\s*1\s*;/s);
  const sandbox = {};
  vm.runInNewContext(imageSource + '\nglobalThis.silkyImage = silkyImage;', sandbox);
  const handlers = new Map();
  const image = {
    complete: false, naturalWidth: 0, classList: classList(),
    addEventListener(name, handler) { handlers.set(name, handler); }
  };
  sandbox.silkyImage(image);
  assert.equal(image.classList.contains('is-loading'), true);
  handlers.get('error')();
  assert.equal(image.classList.contains('is-loading'), false);
  handlers.get('load')(); // fallback can still load
  assert.equal(image.classList.contains('is-loaded'), true);

  const cached = { complete: true, naturalWidth: 200, classList: classList() };
  sandbox.silkyImage(cached);
  assert.equal(cached.classList.contains('is-loaded'), true);
  assert.equal(cached.classList.contains('is-loading'), false);
});

test('loading feedback is bounded, and legacy full-screen entrances are hidden without JS', () => {
  assert.match(css, /\.page-loader,\s*\.cine-overlay\s*\{\s*display:\s*none\s*!important/);
  assert.match(css, /animation:\s*shimmerSweep\s+1\.4s\s+ease-in-out\s+2/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.shimmer::after,\s*\.hero-skeleton::after\s*\{\s*animation:\s*none/);
  const entrance = css.slice(css.indexOf('47. FILM-CARD VIEWPORT ENTRANCE'), css.indexOf('48. ROOT OVERSCROLL'));
  assert.match(entrance, /\.movie-card\.zeus-card-enter/);
  assert.doesNotMatch(entrance, /animation-delay|infinite|will-change/);
  assert.match(entrance, /:focus-within/);
});
