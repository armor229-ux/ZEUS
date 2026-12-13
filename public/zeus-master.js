/* ZEUS MASTER — product enhancement layer.
   Presentation + discovery only. Playback, ads, auth, data untouched. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* Solid nav on scroll (no colored blur bleed) */
  function onScroll() { document.body.classList.toggle('zm-scrolled', window.scrollY > 24); }
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

  /* ---------- Editorial rhythm: kickers, variants, stamp removal ---------- */
  var KICKERS = {
    'cw-title': 'Continue', 'wl-title': 'Your Library', 'top10-title': 'Trending',
    'trending-title': 'Spotlight', 'popular-title': 'Movies', 'latest-tv-title': 'Series',
    'genres-title': 'Categories', 'recent-4k-title': 'New', 'collections-title': 'Collection',
    'studios-title': 'Studios', 'tonight-picks-title': 'Tonight', 'worth-watch-title': 'Curated',
    'keep-exploring-title': 'Discover', 'tv-upcoming-title': 'Series', 'top-rated-title': 'Acclaimed',
    'catalogue-explorer-title': 'Catalogue', 'more-films-title': 'More',
    'cast-title': 'Cast', 'related-title': 'Related'
  };
  function editorialize(root) {
    $$('.content-section', root).forEach(function (sec) {
      var title = $('.section-title', sec);
      if (!title) return;
      var heading = title.closest('.section-heading');
      if (!heading) {
        heading = document.createElement('div');
        heading.className = 'section-heading';
        title.parentNode.insertBefore(heading, title);
        heading.appendChild(title);
        var sub = heading.nextElementSibling;
        if (sub && sub.classList.contains('section-subtitle')) heading.appendChild(sub);
      }
      var kickerText = KICKERS[title.id];
      if (kickerText && heading && !$('.zm-kicker', heading)) {
        var k = document.createElement('span');
        k.className = 'zm-kicker'; k.textContent = kickerText;
        heading.insertBefore(k, heading.firstChild);
      }
      if (title.id === 'top10-title') sec.classList.add('zm-trending');
      if (title.id === 'trending-title') sec.classList.add('zm-spotlight');
      if (title.id === 'collections-title') sec.classList.add('zm-band');
      if (title.id === 'recent-4k-title') sec.classList.add('zm-spotlight');
    });
    /* Remove stale "Updated …" stamps; keep real subtitles */
    $$('.section-subtitle', root).forEach(function (p) {
      var t = p.textContent.trim();
      if (/^Updated\b/i.test(t)) { p.classList.add('zm-stamp'); p.remove(); }
      else if (/\s·\s*Updated\b/i.test(t)) p.textContent = t.replace(/\s·\s*Updated.*$/i, '');
    });
  }

  /* ---------- Hero: artwork guaranteed, trailer only when truly playing ---------- */
  function gateTrailer(layer) {
    if (!layer) return;
    var video = layer.querySelector('video');
    var live = !!(video && !video.paused && video.readyState >= 3 && video.currentTime > 0.4 && video.videoWidth > 0);
    layer.classList.toggle('zm-live', live);
  }
  function watchHero() {
    var hero = $('#hero'); if (!hero) return;
    var tick = function () { $$('.hero-trailer', hero).forEach(gateTrailer); };
    setInterval(tick, 700); tick();
    new MutationObserver(function () { tick(); enrichHeroMeta(); })
      .observe(hero, { childList: true, subtree: false });
  }
  /* Hero meta: add genre + duration from existing TMDB detail APIs */
  var metaCache = {};
  function enrichHeroMeta() {
    $$('.hero-slide').forEach(function (slide) {
      if (slide.dataset.zmMeta) return;
      var link = $('.btn-watchnow', slide); if (!link) return;
      var m = /[?&]id=(\d+)[^#]*[?&]type=(movie|tv)/.exec(link.getAttribute('href') || '') ||
              /[?&]type=(movie|tv)[^#]*[?&]id=(\d+)/.exec(link.getAttribute('href') || '');
      if (!m) return;
      var id = m[1].length > 3 ? m[1] : m[2];
      var type = (m[1] === 'movie' || m[1] === 'tv') ? m[1] : m[2];
      slide.dataset.zmMeta = '1';
      var key = type + ':' + id;
      var apply = function (d) {
        if (!d) return;
        var meta = $('.hero-meta', slide); if (!meta || $('.zm-meta-genre', meta)) return;
        var genre = d.genres && d.genres[0] && d.genres[0].name;
        var dur = '';
        if (type === 'movie' && d.runtime) dur = Math.floor(d.runtime / 60) + 'h ' + (d.runtime % 60) + 'm';
        if (type === 'tv' && d.number_of_seasons) dur = d.number_of_seasons + (d.number_of_seasons > 1 ? ' Seasons' : ' Season');
        [genre, dur].forEach(function (txt, i) {
          if (!txt) return;
          var dot = document.createElement('span'); dot.className = 'zm-meta-dot'; dot.setAttribute('aria-hidden', 'true');
          var s = document.createElement('span'); s.className = i === 0 ? 'zm-meta-genre' : 'zm-meta-dur'; s.textContent = txt;
          meta.appendChild(dot); meta.appendChild(s);
        });
      };
      if (metaCache[key]) { apply(metaCache[key]); return; }
      var fn = type === 'tv' ? window.getTVDetails : window.getMovieDetails;
      if (typeof fn !== 'function') return;
      fn(id).then(function (d) { metaCache[key] = d; apply(d); }).catch(function () {});
    });
  }

  /* ---------- Details: trailer button when a trailer exists ---------- */
  function addTrailerButton() {
    var actions = $('.detail-actions'); if (!actions || $('.zm-trailer-btn', actions)) return;
    var params = new URLSearchParams(location.search);
    var id = params.get('id'); if (!id || typeof window.getTrailerKey !== 'function') return;
    var type = /tv\.html/.test(location.pathname) ? 'tv' : 'movie';
    window.getTrailerKey(id, type).then(function (key) {
      if (!key || $('.zm-trailer-btn', actions)) return;
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn btn-glass zm-trailer-btn';
      btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>Trailer';
      btn.addEventListener('click', function () { openTrailer(key); });
      var play = $('.btn-watchnow', actions);
      if (play && play.nextSibling) actions.insertBefore(btn, play.nextSibling); else actions.appendChild(btn);
    }).catch(function () {});
  }
  function openTrailer(key) {
    var overlay = document.createElement('div');
    overlay.className = 'zm-trailer-overlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Trailer');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(4,5,7,.92);display:grid;place-items:center;padding:20px';
    overlay.innerHTML =
      '<div style="width:min(1100px,100%);aspect-ratio:16/9;background:#000;border:1px solid rgba(245,245,247,.14);border-radius:18px;overflow:hidden;box-shadow:0 50px 130px rgba(0,0,0,.7)">' +
      '<iframe title="Trailer" src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(key) + '?autoplay=1&rel=0" ' +
      'style="width:100%;height:100%;border:0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe></div>' +
      '<button type="button" aria-label="Close trailer" style="position:absolute;top:20px;right:20px;width:44px;height:44px;border-radius:50%;' +
      'background:rgba(245,245,247,.1);border:1px solid rgba(245,245,247,.2);color:#F5F5F7;font-size:18px;cursor:pointer">✕</button>';
    var close = function () { overlay.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    overlay.addEventListener('click', function (e) { if (e.target === overlay || e.target.tagName === 'BUTTON') close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    overlay.querySelector('button').focus();
  }

  /* ---------- Page kickers + search heading ---------- */
  function pageKickers() {
    var map = [
      ['.search-hero h1', 'Discover', 'Search ZEUS'],
      ['#browse-title', 'Browse', null],
      ['#watchlist-title', 'Your Library', null],
      ['#collections-page-title', 'Categories', null],
      ['#login-title', 'Account', null],
      ['#account-page-title', 'Account', null]
    ];
    map.forEach(function (row) {
      var h = $(row[0]); if (!h || h.dataset.zmKicker) return;
      h.dataset.zmKicker = '1';
      if (row[2]) h.textContent = row[2];
      var k = document.createElement('span');
      k.className = 'zm-page-kicker'; k.textContent = row[1];
      h.parentNode.insertBefore(k, h);
    });
    var settingsH1 = $('.settings-page h1, main h1');
    if (settingsH1 && /settings/i.test(settingsH1.textContent) && !settingsH1.dataset.zmKicker) {
      settingsH1.dataset.zmKicker = '1';
      var k2 = document.createElement('span');
      k2.className = 'zm-page-kicker'; k2.textContent = 'Preferences';
      settingsH1.parentNode.insertBefore(k2, settingsH1);
    }
  }

  /* ---------- Browse: client-side sort + genre filter over rendered cards ---------- */
  function browseTools() {
    var grid = $('#browse-grid'); if (!grid || $('.zm-toolbar')) return;
    var bar = document.createElement('div');
    bar.className = 'zm-toolbar';
    bar.innerHTML =
      '<label for="zm-sort">Sort</label>' +
      '<select class="zm-select" id="zm-sort">' +
      '<option value="featured">Featured</option><option value="rating">Top rated</option>' +
      '<option value="year">Newest</option><option value="title">Title A–Z</option></select>' +
      '<label for="zm-genre">Genre</label>' +
      '<select class="zm-select" id="zm-genre"><option value="">All genres</option></select>';
    grid.parentNode.insertBefore(bar, grid);
    var sortSel = $('#zm-sort', bar), genreSel = $('#zm-genre', bar);
    var originalOrder = new WeakMap(); var counter = 0;
    function cardData(card) {
      if (!originalOrder.has(card)) originalOrder.set(card, counter++);
      var meta = $('.card-caption-meta', card);
      var txt = meta ? meta.textContent : '';
      var year = parseInt((txt.match(/\b(19|20)\d{2}\b/) || [0])[0], 10) || 0;
      var rating = parseFloat((txt.match(/\b\d\.\d\b/) || [0])[0]) || 0;
      var genreEl = $('.card-genre', card);
      return { order: originalOrder.get(card), year: year, rating: rating,
               genre: genreEl ? genreEl.textContent.trim() : '',
               title: ($('.card-caption-title', card) || {}).textContent || '' };
    }
    function refreshGenres() {
      var seen = {};
      $$('.movie-card', grid).forEach(function (c) { var g = cardData(c).genre; if (g) seen[g] = 1; });
      var current = genreSel.value;
      genreSel.innerHTML = '<option value="">All genres</option>' +
        Object.keys(seen).sort().map(function (g) { return '<option>' + g + '</option>'; }).join('');
      genreSel.value = current;
    }
    function apply() {
      var cards = $$('.movie-card', grid);
      var mode = sortSel.value, genre = genreSel.value;
      cards.sort(function (a, b) {
        var da = cardData(a), db = cardData(b);
        if (mode === 'rating') return db.rating - da.rating;
        if (mode === 'year') return db.year - da.year;
        if (mode === 'title') return da.title.localeCompare(db.title);
        return da.order - db.order;
      });
      cards.forEach(function (c) {
        c.style.display = (!genre || cardData(c).genre === genre) ? '' : 'none';
        grid.appendChild(c);
      });
    }
    sortSel.addEventListener('change', apply);
    genreSel.addEventListener('change', apply);
    var pending = false;
    new MutationObserver(function () {
      if (pending) return; pending = true;
      setTimeout(function () { pending = false; refreshGenres(); if (sortSel.value !== 'featured' || genreSel.value) apply(); }, 350);
    }).observe(grid, { childList: true });
    refreshGenres();
  }

  function init() {
    editorialize(document);
    pageKickers();
    watchHero(); enrichHeroMeta();
    browseTools();
    /* Details actions render async — retry briefly */
    var tries = 0;
    var iv = setInterval(function () {
      addTrailerButton(); editorialize(document);
      if (++tries > 14 || $('.zm-trailer-btn')) clearInterval(iv);
    }, 600);
    /* Rows render async: re-apply editorial variants/stamps as content lands */
    var main = $('main') || document.body;
    var deb = null;
    new MutationObserver(function () {
      clearTimeout(deb); deb = setTimeout(function () { editorialize(document); }, 400);
    }).observe(main, { childList: true, subtree: false });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
