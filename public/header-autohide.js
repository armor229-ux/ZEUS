/* ============================================================
   ZEUS — Header auto-hide (header-autohide.js)  —  DISABLED
   ------------------------------------------------------------
   v5.2 (board request: "the header must stay visible while
   scrolling — never hide, slide away, or fade out"): the
   auto-hide behaviour is fully disabled. This file is kept as
   a deliberate no-op so the 13 pages' existing <script> tags
   keep loading cleanly (no 404s, no HTML edits). It no longer
   listens to scroll or mousemove and never sets the
   data-header-hidden attribute, so the logo, the nav pill and
   the settings gear are ALWAYS visible.

   Belt-and-suspenders: style.css section 35 also pins all
   three header pieces visible/translated-0 even if
   data-header-hidden were set by anything else.

   To re-enable auto-hide, restore the previous version of this
   file (pre-v5.2 backup: upload/extracted/ZEUS-main zip).

   ------------------------------------------------------------
   GOLD UPDATE (v1.3) — two tiny shared behaviours were APPENDED
   below (the no-op stub above is untouched; nothing here ever
   sets data-header-hidden):
   SEARCH-PILL FIX (v1.4) — the gold Search item (back inside the
   pill, CSS section 38) never takes the active state or the
   white thumb: it navigates to search.html instead. Prevents a
   gold-on-white flash right before the page change.
   BACKGROUND FIX (v1.5) — the scroll-state module below now
   toggles body[data-scrolled] past ~12px of scroll (board
   threshold) and no longer creates the old .zeus-gold-veil
   element: CSS section 39 replaces the veil with a much
   stronger design — the .zeus-bg-blur layer itself transforms
   into the gold gradient plus a screen-blend glow layer
   (body::before). The veil is retired (display:none in CSS 39E)
   so the two mechanisms never stack. Threshold keeps a small
   12/4 hysteresis so sub-pixel scroll jitter at the line can
   never flicker the attribute.
     1. NAV PILL GLIDE — creates .zeus-navpill-thumb inside the
        pill and makes the active state GLIDE between buttons
        (transform/width only, 200ms — CSS 37C). Cross-page
        glides via sessionStorage; in-page switching (index
        anchors) moves the active state live. Skipped entirely
        under prefers-reduced-motion.
     2. SCROLL STATE (data-scrolled) — rAF-throttled, change-
        guarded writes (only touches the attribute when the
        state actually flips — the board's verbatim observer
        variant would loop: setAttribute fires mutation records
        even for identical values). CSS 39 fades the golden
        layers in/out off this attribute.

   Cross-page transitions are CSS-only; normal browser navigation,
   history, and scroll restoration are never intercepted here.
   ============================================================ */
(function () {
  /* intentionally empty — the ZEUS header is always visible */
})();

/* ============================================================
   1. NAV INDICATOR — immediate, measured only on input/resize.
   ============================================================ */
(function () {
  'use strict';
  var pill = document.querySelector('.zeus-navpill');
  if (!pill) return;
  var items = Array.prototype.slice.call(pill.querySelectorAll('.zeus-nav-item'));
  if (!items.length) return;
  var thumb = document.createElement('span');
  thumb.className = 'zeus-navpill-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  pill.appendChild(thumb);
  pill.classList.add('zeus-navpill--glide');

  function active() { return items.find(function (item) { return item.classList.contains('active'); }); }
  function reduced() {
    return document.documentElement.hasAttribute('data-reduce-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function place(item, instant) {
    if (!item) { thumb.style.opacity = '0'; return; }
    if (instant || reduced()) thumb.style.transition = 'none';
    thumb.style.width = item.offsetWidth + 'px';
    thumb.style.transform = 'translate3d(' + item.offsetLeft + 'px, 0, 0)';
    thumb.style.opacity = '1';
    if (instant || reduced()) {
      void thumb.offsetWidth;
      thumb.style.transition = '';
    }
  }
  function activate(item, instant) {
    if (!item || items.indexOf(item) === -1) return;
    items.forEach(function (other) {
      other.classList.toggle('active', other === item);
      if (other.tagName === 'A') {
        if (other === item) other.setAttribute('aria-current',
          other.hash === '#section-genres' || other.hash === '#section-collections' ? 'location' : 'page');
        else other.removeAttribute('aria-current');
      }
    });
    place(item, !!instant);
  }
  var initiallyActive = active();
  if (initiallyActive && initiallyActive.tagName === 'A') initiallyActive.setAttribute('aria-current', 'page');
  place(initiallyActive, true);
  // Same-page fragments are locations, not separate pages. One observer owns
  // both home targets so their callbacks cannot race and overpaint each other.
  var homeLocations = Array.prototype.slice.call(pill.querySelectorAll('a[href="#section-genres"], a[href="#section-collections"]'));
  var homeTargets = homeLocations.map(function (item) {
    return { item: item, section: document.getElementById(item.hash.slice(1)) };
  }).filter(function (target) { return !!target.section; });
  homeTargets.sort(function (a, b) {
    return a.section.compareDocumentPosition(b.section) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
  var pendingHomeLocation = null;
  var pendingHomeTimer = 0;
  var pendingHomeUntilInput = false;
  var homeObserver = null;
  var homeSyncFrame = 0;
  var homeObserverTimer = 0;

  function clearPendingHomeLocation() {
    if (pendingHomeTimer) window.clearTimeout(pendingHomeTimer);
    pendingHomeTimer = 0;
    pendingHomeLocation = null;
    pendingHomeUntilInput = false;
  }
  function holdHomeLocation(item, timeoutMs) {
    clearPendingHomeLocation();
    pendingHomeLocation = item;
    pendingHomeUntilInput = timeoutMs === 0;
    if (pendingHomeUntilInput) return;
    pendingHomeTimer = window.setTimeout(function () {
      if (!pendingHomeLocation) return;
      clearPendingHomeLocation();
      syncHomeLocationFromScroll();
    }, typeof timeoutMs === 'number' ? timeoutMs : 3000);
  }
  function syncHomeLocationFromScroll() {
    if (!homeTargets.length || pendingHomeLocation) return;
    var line = parseFloat(getComputedStyle(homeTargets[0].section).scrollMarginTop) || 0;
    // Scroll alignment can land a fractional pixel below its margin on narrow
    // viewports; keep the active item stable across that rounding difference.
    var tolerance = 4;
    var selected = null;
    homeTargets.forEach(function (target) {
      if (target.section.getBoundingClientRect().top <= line + tolerance) selected = target.item;
    });
    selected = selected || initiallyActive;
    if (selected && active() !== selected) activate(selected);
  }
  function scheduleHomeScrollSync() {
    if (pendingHomeLocation || homeSyncFrame) return;
    homeSyncFrame = window.requestAnimationFrame(function () {
      homeSyncFrame = 0;
      syncHomeLocationFromScroll();
    });
  }
  function setupHomeObserver() {
    if (!homeTargets.length) return;
    if (homeObserver) homeObserver.disconnect();
    if (window.IntersectionObserver) {
      var line = parseFloat(getComputedStyle(homeTargets[0].section).scrollMarginTop) || 0;
      var top = Math.min(Math.max(0, line), Math.max(0, window.innerHeight - 1));
      var bottom = Math.max(0, window.innerHeight - top - 1);
      homeObserver = new IntersectionObserver(syncHomeLocationFromScroll, {
        root: null,
        rootMargin: '-' + top + 'px 0px -' + bottom + 'px 0px',
        threshold: 0
      });
      homeTargets.forEach(function (target) { homeObserver.observe(target.section); });
    } else {
      window.addEventListener('scroll', scheduleHomeScrollSync, { passive: true });
    }
    syncHomeLocationFromScroll();
  }
  function scheduleHomeObserverSetup() {
    if (!homeLocations.length) return;
    if (homeObserverTimer) window.clearTimeout(homeObserverTimer);
    homeObserverTimer = window.setTimeout(function () {
      homeObserverTimer = 0;
      setupHomeObserver();
    }, 100);
  }
  function syncHomeLocation() {
    if (!homeLocations.length) return;
    var selected = homeLocations.find(function (item) { return item.hash === window.location.hash; });
    if (selected) {
      activate(selected, true);
      holdHomeLocation(selected);
    } else {
      clearPendingHomeLocation();
      if (initiallyActive && active() !== initiallyActive) activate(initiallyActive, true);
      syncHomeLocationFromScroll();
    }
  }
  function restoreHomeLocation() {
    var selected = homeLocations.find(function (item) { return item.hash === window.location.hash; });
    if (selected) {
      activate(selected, true);
      // A persisted page may restore its scroll position independently of its
      // fragment. Keep the history location active until the user scrolls.
      holdHomeLocation(selected, 0);
    } else {
      clearPendingHomeLocation();
      syncHomeLocationFromScroll();
    }
  }
  function finishHomeJump(event) {
    if (event && event.target !== document) return;
    if (pendingHomeUntilInput) return;
    if (pendingHomeLocation) clearPendingHomeLocation();
    syncHomeLocationFromScroll();
  }
  function interruptHomeJump() {
    if (!pendingHomeLocation) return;
    clearPendingHomeLocation();
    if (homeSyncFrame) window.cancelAnimationFrame(homeSyncFrame);
    homeSyncFrame = window.requestAnimationFrame(function () {
      homeSyncFrame = 0;
      syncHomeLocationFromScroll();
    });
  }

  if (homeLocations.length) {
    syncHomeLocation();
    setupHomeObserver();
    window.addEventListener('hashchange', syncHomeLocation);
    window.addEventListener('resize', scheduleHomeObserverSetup, { passive: true });
    document.addEventListener('scrollend', finishHomeJump, { passive: true });
    ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(function (type) {
      window.addEventListener(type, interruptHomeJump, { passive: true });
    });
  }
  pill.addEventListener('click', function (event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var item = event.target.closest && event.target.closest('.zeus-nav-item');
    if (!item || item.tagName === 'SELECT') return;
    activate(item);
    if (homeLocations.indexOf(item) !== -1) holdHomeLocation(item);
    else clearPendingHomeLocation();
  });
  // A narrow pill scrolls internally. Keep the entire keyboard-focused
  // target (including its outline) visible without scrolling the page.
  pill.addEventListener('focusin', function (event) {
    var item = event.target.closest && event.target.closest('.zeus-nav-item');
    if (!item || items.indexOf(item) === -1) return;
    var padding = 6;
    var left = item.offsetLeft;
    var right = left + item.offsetWidth;
    if (left < pill.scrollLeft + padding) pill.scrollLeft = Math.max(0, left - padding);
    else if (right > pill.scrollLeft + pill.clientWidth - padding) {
      pill.scrollLeft = right - pill.clientWidth + padding;
    }
  });

  var pending = false;
  function schedulePlace() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { pending = false; place(active(), true); });
  }
  window.addEventListener('resize', schedulePlace, { passive: true });
  window.addEventListener('pageshow', function () {
    if (homeLocations.length) restoreHomeLocation();
    else syncHomeLocation();
    schedulePlace();
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedulePlace);
  if (window.ResizeObserver) {
    var observer = new ResizeObserver(schedulePlace);
    observer.observe(pill);
    items.forEach(function (item) { observer.observe(item); });
  }
})();

/* ============================================================
   2. SCROLL STATE — data-scrolled (BACKGROUND FIX, CSS 39)
   ------------------------------------------------------------
   Toggles body[data-scrolled="1"] past ~12px of scroll.
   The veil element from v1.3/v1.4 is GONE — CSS section 39
   turns .zeus-bg-blur itself golden on scroll plus a glow
   layer on body::before; both fade off this attribute.
   ============================================================ */
(function () {
  'use strict';

  var ticking = false;
  var scrolled = false;

  function update() {
    ticking = false;
    var y = window.scrollY || document.documentElement.scrollTop || 0;
    var on = scrolled ? y > 4 : y > 12; // board threshold 12 + anti-flicker hysteresis
    if (on !== scrolled) {
      scrolled = on;
      if (on) document.body.setAttribute('data-scrolled', '1');
      else document.body.removeAttribute('data-scrolled');
    }
  }

  window.addEventListener('scroll', function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }, { passive: true });

  /* mobile URL-bar collapse resizes the viewport and can shift
     scrollY — re-evaluate on resize too (board's script does) */
  window.addEventListener('resize', function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }, { passive: true });

  update();
})();

/* ============================================================
   3. SCROLL VELOCITY — body[data-scroll-fast] (60FPS BOARD)
   ------------------------------------------------------------
   PART 2/3 plumbing for the permanent scroll-lag fix:

   • ONE window listener, { passive: true } — wheel/touch/
     scrollbar-drag input is never blocked by JavaScript.
   • All work is rAF-gated: attribute writes happen at most
     once per screen refresh (60Hz/120Hz), never per event.
   • The handler NEVER reads layout — window.scrollY is a
     compositor-cached value (no offsetHeight /
     getBoundingClientRect → no forced synchronous reflow).
   • Per-frame velocity (normalized to ~16ms frames) enables
     body[data-scroll-fast] during fast flings and scrollbar
     drags. CSS §46E/§46F temporarily reduces expensive glass
     and card effects. Once enabled, keep that state until the
     gesture settles: switching it at every velocity threshold
     crossing causes costly restyles across long card grids.
   • Native scrollend keeps the guard active throughout a thumb
     drag or touch fling, even when frames stall. Frosted blur and
     hovers return ~140ms after scrolling ends. Older browsers use
     the previous idle-timer fallback. Input remains native.
   ============================================================ */
(function () {
  'use strict';

  var FAST_PX_PER_FRAME = 22;  // ≈1300 px/s — fast fling / drag
  var SETTLE_MS = 140;         // grace after native scroll completion
  var hasScrollEnd = 'onscrollend' in document;

  var ticking = false;
  var fast = false;
  var ended = false;
  var lastY = window.scrollY || 0;
  var lastTs = 0;
  var settleTimer;

  function scheduleRelease() {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(function () {
      settleTimer = null;
      // scrollend can arrive before the rAF that enables fast mode.
      if (ticking) {
        scheduleRelease();
        return;
      }
      if (fast) {
        fast = false;
        document.body.removeAttribute('data-scroll-fast');
      }
    }, SETTLE_MS);
  }

  function frame(ts) {
    ticking = false;

    var y = window.scrollY || 0;
    var dy = y - lastY;
    lastY = y;

    // Normalize to 16ms frames; clamp the gap so tab switches
    // (huge ts deltas) can never false-trigger fast mode.
    var dt = lastTs ? (ts - lastTs) : 16;
    lastTs = ts;
    var velocity = Math.abs(dy) * (16 / Math.min(Math.max(dt, 8), 64));

    // Stay in fast mode until the gesture settles, rather than
    // restyling every card when velocity oscillates around the threshold.
    if (!fast && velocity > FAST_PX_PER_FRAME) {
      fast = true;
      document.body.setAttribute('data-scroll-fast', '1');
    }

    // With native scrollend, a quiet interval during a held scrollbar
    // is not the end of the gesture. Avoid toggling every card's styles
    // while the browser is still processing the drag.
    if (!hasScrollEnd || ended) scheduleRelease();
  }

  function onScroll() {
    ended = false;
    // Cancel the pending idle release immediately: a delayed rAF
    // must not let it flip the fast state between scroll events.
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    // Passive + rAF: leave the actual scrolling to the browser.
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(frame);
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  if (hasScrollEnd) {
    document.addEventListener('scrollend', function (event) {
      if (event.target !== document) return; // ignore nested carousels
      ended = true;
      scheduleRelease();
    }, { passive: true });
  }

  // Initial state (e.g. page restored mid-scroll by the browser)
  frame(performance.now ? performance.now() : Date.now());
})();

/* ============================================================
   3b. BANNER SAFE TOP
   ------------------------------------------------------------
   Measure the banner only when it or something affecting it
   changes. The old body-wide observer measured on every poster,
   card and hover mutation, forcing style/layout during scroll.
   ============================================================ */
(function () {
  'use strict';

  var selector = '.disclaimer-banner, .notice-bar, .site-banner, .disclaimer-bar, ' +
    '[data-site-banner], #top-banner, #notice, #banner';
  var candidates = [];
  var pending = false;
  var resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(scheduleUpdate) : null;

  function updateSafeTop() {
    pending = false;
    var next = Array.prototype.slice.call(document.querySelectorAll(selector));
    if (resizeObserver) {
      candidates.forEach(function (el) {
        if (next.indexOf(el) === -1) resizeObserver.unobserve(el);
      });
      next.forEach(function (el) {
        if (candidates.indexOf(el) === -1) resizeObserver.observe(el);
      });
    }
    candidates = next;

    var height = 0;
    candidates.forEach(function (el) {
      var rect = el.getBoundingClientRect();
      if (rect.top <= 0 && rect.height > height) height = rect.height;
    });
    var value = height + 'px';
    var style = document.documentElement.style;
    if (style.getPropertyValue('--zeus-safe-top') !== value) {
      style.setProperty('--zeus-safe-top', value);
    }
  }

  function scheduleUpdate() {
    if (pending) return;
    pending = true;
    window.requestAnimationFrame(updateSafeTop);
  }

  function containsCandidate(node) {
    if (node.nodeType !== 1) return false;
    return node.matches(selector) || !!node.querySelector(selector) ||
      candidates.some(function (el) { return node.contains(el); });
  }

  function affectsBanner(record) {
    var target = record.target;
    if (record.type === 'attributes') {
      // These two scroll states affect cards/background, not the banner.
      if (target === document.body) {
        return record.attributeName !== 'data-scrolled' &&
          record.attributeName !== 'data-scroll-fast';
      }
      if (target.matches(selector)) return true;
      return candidates.some(function (el) {
        return target.contains(el) || el.contains(target);
      });
    }
    if (candidates.some(function (el) { return el.contains(target); })) return true;
    return Array.prototype.some.call(record.addedNodes, containsCandidate) ||
      Array.prototype.some.call(record.removedNodes, containsCandidate);
  }

  var observer = new MutationObserver(function (records) {
    if (records.some(affectsBanner)) scheduleUpdate();
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  window.addEventListener('resize', scheduleUpdate, { passive: true });
  // Without ResizeObserver, a late-loading font can reflow the banner
  // without causing a DOM mutation or window resize.
  if (!resizeObserver && document.fonts) {
    if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', scheduleUpdate);
    if (document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(scheduleUpdate);
  }
  updateSafeTop();
})();
