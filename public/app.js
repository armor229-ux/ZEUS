'use strict';
document.addEventListener('visibilitychange',()=>document.documentElement.classList.toggle('tab-hidden',document.hidden));
/* LUMORA clean — TMDB data, third-party playback, local accounts.
   Logic reused from production; UI rebuilt from zero. */
const API_KEY = '713e5af0bbfe1f11c6dca936987279ad';
const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const titleOf = m => m.title || m.name || 'Untitled';
/* Normalize ALL-CAPS TMDB titles to Title Case so cards don't shout
   beside Title Case neighbours (Chrome audit P1). Acronyms/roman numerals kept. */
const displayTitle = m => {
  const t = titleOf(m), letters = t.replace(/[^A-Za-z]/g, '');
  if (letters.length < 4 || letters.replace(/[^A-Z]/g, '').length / letters.length < 0.8) return t;
  const keep = new Set(['II','III','IV','VI','VII','VIII','IX','XI','XII','USA','UK','TV','AI','FBI','CIA','NYC','LA']);
  return t.toLowerCase().replace(/[a-z][a-z']*/g, w => keep.has(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));
};
/* Synopsis: complete sentence when one fits, else whole-word ending —
   never mid-word and never dangling mid-phrase ("a letter of…").
   fitHeroTag then trims word-by-word to the real 2-line box at the
   current width/font, so CSS line-clamp never cuts a word either
   (root cause: 140 chars > 2 lines at several widths, Mohamed's Chrome). */
const SYN_DANGLING = new Set(['a','an','the','of','to','and','or','but','with','in','on','at','for','from','by','his','her','their','its','is','are','was','were','be','as','into','after','before','when','while','who','that','this','it','he','she','they']);
const trimDangling = words => {
  const w = [...words];
  while (w.length > 8 && SYN_DANGLING.has(w[w.length - 1].toLowerCase().replace(/[^a-z']/g, ''))) w.pop();
  return w;
};
const cleanSynopsis = s => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= 140) return t;
  const sentence = t.slice(0, 141).match(/^.{70,140}?[.!?](?=\s|$)/);
  if (sentence) return sentence[0];
  const cut = t.slice(0, 140), at = cut.lastIndexOf(' ');
  let words = trimDangling((at > 90 ? cut.slice(0, at) : cut).replace(/[\s,;:—-]+$/, '').split(' '));
  /* End on a complete clause, not a dangling purpose phrase
     ("…secret casino to buy a $1M classic…" -> "…secret casino…"). */
  const toAt = words.map(w => w.toLowerCase()).lastIndexOf('to');
  if (toAt > 10 && words.length - toAt <= 7) words = trimDangling(words.slice(0, toAt));
  return words.join(' ').replace(/[\s,;:—-]+$/, '') + '…';
};
function fitHeroTag(tag) {
  if (!tag) return;
  const full = (tag.dataset.synopsis || tag.textContent || '').trim();
  if (!full) return;
  let words = full.replace(/…$/, '').split(/\s+/).filter(Boolean);
  let ellipsis = full.endsWith('…');
  /* Measure unclamped (same frame, no flash): clamp scrollHeight lies
     at some widths, which is how "classic ca…" reached Mohamed. */
  tag.style.display = 'block';
  tag.style.webkitLineClamp = 'unset';
  const maxH = parseFloat(getComputedStyle(tag).lineHeight) * 2 + 1;
  for (;;) {
    words = ellipsis ? trimDangling(words) : words;
    tag.textContent = words.join(' ').replace(/[\s,;:—-]+$/, '') + (ellipsis ? '…' : '');
    if (tag.scrollHeight <= maxH || words.length <= 8) break;
    words.pop(); ellipsis = true;
  }
  tag.style.display = '';
  tag.style.webkitLineClamp = '';
}
let heroTagRefitWired = false;
function wireHeroTagRefit() {
  if (heroTagRefitWired) return;
  heroTagRefitWired = true;
  let t = 0;
  addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => fitHeroTag(document.querySelector('.hero-tag')), 120); }, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitHeroTag(document.querySelector('.hero-tag')));
}
const yearOf = m => (m.release_date || m.first_air_date || '').slice(0, 4);
const typeOf = m => m.media_type || (m.first_air_date ? 'tv' : 'movie');
const prefs = () => { try { return JSON.parse(localStorage.getItem('lumora_prefs') || '{}'); } catch (e) { return {}; } };
const setPref = (k, v) => { const p = prefs(); p[k] = v; try { localStorage.setItem('lumora_prefs', JSON.stringify(p)); } catch (e) {} };
/* Lumora sound identity (Mohamed approved subtle premium): generated
   WebAudio only — no audio files, no autoplay, low master level.
   Light / aurora / cinema: silk whoosh + sparkle for navigation,
   glass notes for Studio Network, a deep pulse for Watch Now, warm
   bells for Watch Party, eclipse shimmer for theme. The context is
   created/resumed only from a real pointer/key interaction; hover
   sounds stay silent until that unlock. Settings owns on/off +
   volume, saved in lumora_prefs (default on, 35%). */
const LumoraSound = (() => {
  let ctx = null, master = null, unlocked = false;
  const last = Object.create(null), counts = Object.create(null);
  const enabled = () => prefs().soundEnabled !== false;
  const volume = () => {
    const v = Number(prefs().soundVolume);
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 35;
  };
  const applyVolume = () => {
    if (master && ctx) master.gain.setTargetAtTime((volume() / 100) * 0.22, ctx.currentTime, 0.015);
  };
  function ensure(fromGesture = false) {
    if (!enabled()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      if (!fromGesture) return null; /* never create on hover/scroll/load */
      try {
        ctx = new AC();
        master = ctx.createGain();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -24; comp.knee.value = 18;
        comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.18;
        master.connect(comp); comp.connect(ctx.destination);
        applyVolume();
      } catch (e) { ctx = null; master = null; return null; }
    }
    if (ctx.state === 'suspended' && fromGesture) ctx.resume().catch(() => {});
    if (ctx.state === 'running') unlocked = true;
    return ctx.state === 'running' ? ctx : null;
  }
  const unlock = () => { if (ensure(true)) unlocked = true; };
  addEventListener('pointerdown', unlock, { capture: true, passive: true });
  addEventListener('keydown', unlock, { capture: true });
  addEventListener('touchstart', unlock, { capture: true, passive: true });
  function tone(freq, { type = 'sine', dur = 0.3, gain = 0.03, delay = 0, glide = 0, pan = 0 } = {}) {
    const ac = ensure(false); if (!ac || !master) return false;
    const t = ac.currentTime + delay;
    const osc = ac.createOscillator(), g = ac.createGain();
    const filter = ac.createBiquadFilter();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (glide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, glide), t + dur);
    filter.type = 'lowpass'; filter.frequency.value = 5200; filter.Q.value = 0.4;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + Math.min(0.025, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (pan && ac.createStereoPanner) {
      const p = ac.createStereoPanner(); p.pan.value = Math.max(-0.6, Math.min(0.6, pan));
      g.connect(p); out = p;
    }
    osc.connect(filter); filter.connect(g); out.connect(master);
    osc.start(t); osc.stop(t + dur + 0.03);
    return true;
  }
  function whoosh() {
    const ac = ensure(false); if (!ac || !master) return false;
    const dur = 0.34, t = ac.currentTime;
    const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = ac.createBufferSource(); src.buffer = buffer;
    const filter = ac.createBiquadFilter(), g = ac.createGain();
    filter.type = 'bandpass'; filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(520, t);
    filter.frequency.exponentialRampToValueAtTime(2600, t + dur * 0.72);
    filter.frequency.exponentialRampToValueAtTime(900, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter); filter.connect(g); g.connect(master);
    src.start(t); src.stop(t + dur + 0.02);
    return true;
  }
  const STUDIO_NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98];
  function play(name, opts = {}) {
    if (!enabled() || !ensure(false)) return false;
    const now = performance.now();
    const wait = { tick: 190, studio: 420, nav: 260, select: 150, theme: 300, watch: 500, party: 450, message: 500 }[name] ?? 180;
    if (now - (last[name] || 0) < wait) return false;
    last[name] = now;
    let ok = false;
    if (name === 'nav') {
      ok = whoosh();
      tone(1318.51, { dur: 0.34, gain: 0.018, delay: 0.055, pan: -0.18 });
      tone(1760, { dur: 0.4, gain: 0.014, delay: 0.11, pan: 0.18 });
    } else if (name === 'studio') {
      const note = STUDIO_NOTES[Math.abs(opts.index || 0) % STUDIO_NOTES.length];
      ok = tone(note, { dur: 0.58, gain: 0.032 });
      tone(note * 2, { dur: 0.42, gain: 0.011, delay: 0.015 });
      tone(note * 1.5, { dur: 0.5, gain: 0.008, delay: 0.045 });
    } else if (name === 'watch') {
      ok = tone(82.41, { dur: 0.72, gain: 0.16, glide: 55 });
      tone(164.81, { type: 'triangle', dur: 0.58, gain: 0.055, glide: 110 });
      tone(659.25, { dur: 0.5, gain: 0.02, delay: 0.1 });
      tone(987.77, { dur: 0.62, gain: 0.016, delay: 0.18 });
    } else if (name === 'tick') {
      ok = tone(1567.98, { dur: 0.055, gain: 0.0075 });
    } else if (name === 'select') {
      ok = tone(880, { dur: 0.28, gain: 0.024 });
      tone(1174.66, { dur: 0.36, gain: 0.018, delay: 0.055 });
    } else if (name === 'theme') {
      const notes = opts.up ? [659.25, 987.77, 1318.51] : [1318.51, 987.77, 659.25];
      ok = tone(notes[0], { dur: 0.46, gain: 0.024, pan: -0.22 });
      tone(notes[1], { dur: 0.5, gain: 0.02, delay: 0.07 });
      tone(notes[2], { dur: 0.62, gain: 0.017, delay: 0.14, pan: 0.22 });
    } else if (name === 'party' || name === 'message') {
      const soft = name === 'message' ? 0.68 : 1;
      ok = tone(659.25, { dur: 0.62, gain: 0.034 * soft });
      tone(987.77, { dur: 0.72, gain: 0.027 * soft, delay: 0.09 });
      tone(1318.51, { dur: 0.82, gain: 0.02 * soft, delay: 0.18 });
    }
    if (ok) counts[name] = (counts[name] || 0) + 1;
    return ok;
  }
  function setEnabled(on, preview = true) {
    setPref('soundEnabled', !!on);
    if (on) { unlock(); if (preview) setTimeout(() => play('select'), 30); }
    return !!on;
  }
  function setVolume(v, preview = false) {
    const value = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    setPref('soundVolume', value); applyVolume();
    if (preview && value > 0) play('select');
    return value;
  }
  /* Delegated interaction sounds. Hover is intent-delayed and heavily
     throttled; scroll never plays anything. */
  const hoverable = () => matchMedia('(hover:hover) and (pointer:fine)').matches;
  const hoverTimers = new WeakMap();
  let lastTickEl = null, lastTickAt = 0, lastStudioEl = null;
  document.addEventListener('pointerover', e => {
    if (!hoverable() || e.pointerType === 'touch') return;
    const studio = e.target.closest && e.target.closest('.studio-tile');
    const el = studio || (e.target.closest && e.target.closest(
      '.card,.poster-card,.top-card,.studio-pop-movie,button,.btn,.chip-btn,.tab-btn,.mood-chip,.shelf-arrow'));
    if (!el || el.disabled || el.closest('[data-sound="off"]')) return;
    if (studio && el === lastStudioEl) return;
    if (!studio && el === lastTickEl && performance.now() - lastTickAt < 1100) return;
    if (hoverTimers.has(el)) return;
    const timer = setTimeout(() => {
      hoverTimers.delete(el);
      if (!el.isConnected || !el.matches(':hover')) return;
      if (studio) {
        lastStudioEl = el;
        const tiles = [...document.querySelectorAll('.studio-tile')];
        play('studio', { index: Math.max(0, tiles.indexOf(el)) });
      } else {
        lastTickEl = el; lastTickAt = performance.now();
        play('tick');
      }
    }, studio ? 150 : 95);
    hoverTimers.set(el, timer);
  }, { passive: true });
  document.addEventListener('pointerout', e => {
    const el = e.target.closest && e.target.closest(
      '.studio-tile,.card,.poster-card,.top-card,.studio-pop-movie,button,.btn,.chip-btn,.tab-btn,.mood-chip,.shelf-arrow');
    if (!el) return;
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;
    clearTimeout(hoverTimers.get(el)); hoverTimers.delete(el);
    if (el === lastStudioEl) lastStudioEl = null;
  }, { passive: true });
  document.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    const t = e.target;
    const closest = sel => t.closest && t.closest(sel);
    const watch = closest('a.btn-primary[href^="#/watch/"],button.btn-primary');
    if (watch && /watch now/i.test(watch.textContent || '')) { play('watch'); return; }
    if (closest('#theme-btn,#profile-menu-theme')) {
      play('theme', { up: document.documentElement.dataset.theme !== 'bright' }); return;
    }
    const themeSwitch = closest('[data-switch="theme"],#theme-switch');
    if (themeSwitch) {
      play('theme', { up: themeSwitch.getAttribute('aria-checked') !== 'true' }); return;
    }
    const studio = closest('.studio-tile');
    if (studio && !hoverable()) {
      const tiles = [...document.querySelectorAll('.studio-tile')];
      play('studio', { index: Math.max(0, tiles.indexOf(studio)) }); return;
    }
    if (closest('[data-server],[data-season-pill],[data-ep-row],.hsel-opt,.chip-btn,.tab-btn,.mood-chip,[data-section],[data-defserver],[data-switch]:not([data-switch="sound"])')) {
      play('select'); return;
    }
    const nav = closest('#nav a[href^="#/"],.dock a[href^="#/"],.footer nav a[href^="#/"],.brand[href^="#/"]');
    if (nav && nav.getAttribute('href') !== '#/settings') { play('nav'); return; }
  }, { capture: true, passive: true });
  document.addEventListener('submit', e => {
    if (e.target && e.target.id === 'wp-send-form') {
      const input = document.getElementById('wp-chat-input');
      if (input && input.value.trim()) play('message');
    }
  }, { capture: true });
  const api = { play, unlock, setEnabled, setVolume, enabled, volume,
    state: () => ({ enabled: enabled(), volume: volume(), unlocked,
      contextState: ctx ? ctx.state : 'none', masterGain: master ? master.gain.value : 0,
      counts: { ...counts } }) };
  window.LumoraSound = api;
  return api;
})();
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches || !!prefs().reduceMotion;
/* Curation: real streaming rows never show unrated / obscure filler.
   Require a meaningful vote count + a real rating, rank by popularity. */
const JUNK_GENRES = new Set([10762, 10763, 10764, 10766, 10767]); // Kids/News/Reality/Soap/Talk
const TODAY = new Date().toISOString().slice(0, 10);
const released = m => { const d = m.release_date || m.first_air_date || ''; return !d || d <= TODAY; };
/* Home rails = established titles only: a film released days ago in cinemas
   as "Popular" with a rating looks fake (Mohamed screenshot 2026-12-31). */
const ESTABLISHED = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
const established = m => { const d = m.release_date || m.first_air_date || ''; return !d || d <= ESTABLISHED; };
const ADULT_TITLE = /\b(x\.x\.x|xxx|uncensored|erotic|softcore)\b/i;
const curate = (items, minVotes = 50, homeRail = false, allowAnimFamily = false, byRating = false) => (items || [])
  .filter(m => m && !m.adult && !ADULT_TITLE.test(titleOf(m)) && (m.release_date || m.first_air_date) && released(m) && (!homeRail || established(m)) && (m.backdrop_path || m.poster_path) && (m.vote_average || 0) > 0
    && (m.vote_count == null || m.vote_count >= minVotes)
    && !(m.genre_ids || []).some(g => JUNK_GENRES.has(g))
    && (allowAnimFamily || !((m.genre_ids || []).includes(16) && (m.genre_ids || []).includes(10751)))) // Animation+Family = kids leakage on general rails
  .sort((a, b) => byRating
    ? (b.vote_average || 0) - (a.vote_average || 0) || (b.vote_count || 0) - (a.vote_count || 0)
    : (b.popularity || 0) - (a.popularity || 0));
/* No title repeats across a page's rows (Mohamed-approved dedupe fix):
   each row CLAIMS its titles in display order — Top 10 first, then every
   shelf/tab gets different titles. Seeded with Continue/My List so personal
   titles don't reappear in discovery rows. Pools fetch extra TMDB pages so
   claiming never starves a row. */
const keyOf = m => typeOf(m) + ':' + m.id;
const railClaimer = (seed = []) => {
  const seen = new Set(seed.filter(Boolean).map(keyOf));
  return (items, limit = 14) => {
    const out = [];
    for (const m of items || []) {
      if (out.length >= limit) break;
      const k = keyOf(m);
      if (seen.has(k)) continue;
      seen.add(k); out.push(m);
    }
    return out;
  };
};
const setTitle = t => { document.title = t ? `${t} — Lumora` : 'Lumora — Watch Movies & Series'; };
/* Hide 0.0 — an unrated title shows no star, never a fake-looking zero. */
const rating = (m, suffix = '') => (m.vote_average > 0 && released(m) && (m.vote_count == null || m.vote_count >= 5))
  ? `<span><span class="star">★</span> ${m.vote_average.toFixed(1)}${suffix}</span>` : '';
const ratingText = m => (m.vote_average > 0 && released(m) && (m.vote_count == null || m.vote_count >= 5)) ? ` · ★ ${m.vote_average.toFixed(1)}` : '';
/* Meta line with each fact once — a year must never render twice
   ("2021 · 2021" seen in Mohamed's Chrome audit). */
const metaLine = (m, facts) => rating(m) + [...new Set(facts.map(f => String(f || '').trim()).filter(Boolean))]
  .map(f => `<span>${esc(f)}</span>`).join('');
/* Premium hover select (Mohamed 2027-01-01: the detail-page season
   selector was still a cheap native dropdown with the blue browser
   list — every button must hover-showcase its options like the
   approved navbar/profile/season panels). Replaces every native
   <select> in the app: detail season, browse Year/Rating/Sort,
   settings catalogue language. Hover opens a frosted panel fast
   (.18s), move away closes, move into the panel stays, tap toggles,
   keyboard focus opens / Escape closes. Panel is fixed-positioned
   from the button so overflow containers (browse bar, settings
   card) can never clip it. Picking fires 'hsel-change' + _onPick. */
const hoverSelect = ({ id = '', attrs = '', cls = '', btnCls = '', label = '', options, value }) => {
  const cur = options.find(o => String(o[0]) === String(value)) || options[0];
  return `<span class="hsel ${cls}"${id ? ` id="${id}"` : ''} ${attrs} data-hsel data-value="${esc(cur[0])}">`
    + `<button type="button" class="hsel-btn ${btnCls}" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}"><span class="hsel-label">${esc(cur[1])}</span></button>`
    + `<span class="hsel-panel" role="listbox" aria-label="${esc(label)}" hidden>`
    + options.map(([v, l]) => `<button type="button" role="option" aria-selected="${String(v) === String(cur[0])}" class="hsel-opt${String(v) === String(cur[0]) ? ' active' : ''}" data-hsel-opt="${esc(v)}"><span>${esc(l)}</span>${String(v) === String(cur[0]) ? '<span class="hsel-check" aria-hidden="true">✓</span>' : ''}</button>`).join('')
    + `</span></span>`;
};
const hselHoverable = () => matchMedia('(hover:hover) and (pointer:fine)').matches;
function hselPlace(el) {
  const btn = el.querySelector('.hsel-btn'), panel = el._hselPanel || el.querySelector('.hsel-panel');
  const r = btn.getBoundingClientRect();
  const margin = 12, gap = 10;
  /* Cap first, then place: panel can never exceed the space on the
     side it opens (detail Episodes season panel included) and
     scrolls inside with no visible line. */
  panel.style.maxHeight = Math.min(innerHeight * 0.7, 440) + 'px';
  const pw = panel.offsetWidth;
  let ph = panel.offsetHeight;
  const below = innerHeight - r.bottom - gap - margin;
  const above = r.top - gap - margin;
  const up = ph > below && above > below;
  const avail = Math.max(120, up ? above : below);
  if (ph > avail) { panel.style.maxHeight = avail + 'px'; ph = panel.offsetHeight; }
  const left = Math.max(margin, Math.min(r.left, innerWidth - pw - margin));
  panel.style.left = left + 'px';
  let top = up ? r.top - gap - ph : r.bottom + gap;
  top = Math.max(104, Math.min(top, innerHeight - margin - ph)); /* never clipped under navbar */
  panel.style.top = top + 'px';
  panel.classList.toggle('up', up);
  /* A transformed/backdrop-filtered ancestor (settings card) becomes
     the containing block for fixed descendants and offsets the
     panel — correct by the measured overflow delta. */
  const pr = panel.getBoundingClientRect();
  if (pr.right > innerWidth - margin) panel.style.left = (left - (pr.right - (innerWidth - margin))) + 'px';
  if (pr.left < margin) panel.style.left = (parseFloat(panel.style.left) + (margin - pr.left)) + 'px';
  /* Final guard, iterated: measured rect must end inside the
     viewport even if an ancestor containing block offset it. */
  for (let i = 0; i < 3; i++) {
    const pr2 = panel.getBoundingClientRect();
    let dy = 0;
    if (pr2.bottom > innerHeight - margin) dy = (innerHeight - margin) - pr2.bottom;
    if (pr2.top + dy < 104) dy = 104 - pr2.top;
    if (!dy) break;
    panel.style.top = (parseFloat(panel.style.top) + dy) + 'px';
  }
}
function hselOpen(el, by) {
  document.querySelectorAll('[data-hsel].open').forEach(o => { if (o !== el) hselClose(o, true); });
  clearTimeout(el._hselTimer);
  const panel = el._hselPanel || el.querySelector('.hsel-panel');
  el._hselPanel = panel; panel._hselHost = el;
  /* Portal: settings card backdrop-filter/transform makes it the
     containing block for fixed panels, offsetting/clipping the
     language picker outside the modal. Body-level = true fixed. */
  if (panel.parentElement !== document.body) document.body.appendChild(panel);
  if (!el.classList.contains('open')) {
    el.classList.add('open'); el.dataset.openBy = by; el._hselOpenedAt = Date.now();
    panel.hidden = false; hselPlace(el);
    requestAnimationFrame(() => panel.classList.add('show'));
    /* Keep anchored while open: late layout (episodes/cast/images)
       can move the button hundreds of px after placement, leaving a
       fixed panel stranded off-screen (detail season flaw). */
    cancelAnimationFrame(el._hselRaf);
    let lastTop = null, lastLeft = null;
    const anchor = () => {
      if (!el.isConnected) { panel.hidden = true; panel.classList.remove('show'); panel.remove(); return; }
      if (!el.classList.contains('open')) return;
      const r = el.querySelector('.hsel-btn').getBoundingClientRect();
      if (lastTop === null || Math.abs(r.top - lastTop) > 1 || Math.abs(r.left - lastLeft) > 1) {
        lastTop = r.top; lastLeft = r.left; hselPlace(el);
      }
      el._hselRaf = requestAnimationFrame(anchor);
    };
    el._hselRaf = requestAnimationFrame(anchor);
  }
  el.querySelector('.hsel-btn').setAttribute('aria-expanded', 'true');
}
function hselClose(el, instant = false) {
  clearTimeout(el._hselTimer); cancelAnimationFrame(el._hselRaf);
  const panel = el._hselPanel || el.querySelector('.hsel-panel');
  if (!panel) return;
  el.classList.remove('open'); delete el.dataset.openBy; delete el.dataset.hselPinned;
  el.querySelector('.hsel-btn').setAttribute('aria-expanded', 'false');
  panel.classList.remove('show');
  if (instant) { panel.hidden = true; panel.remove(); }
  else el._hselTimer = setTimeout(() => { if (!el.classList.contains('open')) panel.hidden = true; }, 190);
}
function hselPick(el, opt) {
  const value = opt.dataset.hselOpt;
  el.dataset.value = value;
  el.querySelector('.hsel-label').textContent = opt.querySelector('span').textContent;
  (el._hselPanel || el).querySelectorAll('.hsel-opt').forEach(o => {
    const on = o === opt;
    o.classList.toggle('active', on); o.setAttribute('aria-selected', String(on));
    const chk = o.querySelector('.hsel-check');
    if (on && !chk) o.insertAdjacentHTML('beforeend', '<span class="hsel-check" aria-hidden="true">✓</span>');
    if (!on && chk) chk.remove();
  });
  hselClose(el, true); /* instant: pick often re-renders host, portalled panel must not linger */
  el.dataset.hselSuppress = '1';
  el.querySelector('.hsel-btn').focus({ preventScroll: true });
  if (el._onPick) el._onPick(value);
  el.dispatchEvent(new CustomEvent('hsel-change', { bubbles: true, detail: { value } }));
}
document.addEventListener('pointerover', e => {
  if (!hselHoverable()) return;
  const el = e.target.closest && e.target.closest('[data-hsel]');
  if (el) { if (!el.dataset.hselSuppress) hselOpen(el, 'hover'); return; }
  /* Panel is portalled to body: hovering it cancels close. */
  if (e.target.closest && e.target.closest('.hsel-panel')) {
    const host = document.querySelector('[data-hsel].open');
    if (host) clearTimeout(host._hselTimer);
  }
});
document.addEventListener('pointerout', e => {
  if (!hselHoverable()) return;
  const el = (e.target.closest && e.target.closest('[data-hsel]'))
    || (e.target.closest && e.target.closest('.hsel-panel') ? document.querySelector('[data-hsel].open') : null);
  if (el && !(e.relatedTarget && (el.contains(e.relatedTarget) || (el._hselPanel && el._hselPanel.contains(e.relatedTarget))))) {
    delete el.dataset.hselSuppress;
    if (el.dataset.hselPinned) return; /* click-pinned: stays until pick/outside/2nd click */
    clearTimeout(el._hselTimer);
    const px = e.clientX, py = e.clientY;
    el._hselTimer = setTimeout(() => { const panel = el._hselPanel;
      const inside = r => px >= r.left - 14 && px <= r.right + 14 && py >= r.top - 14 && py <= r.bottom + 14;
      const pointerStillThere = inside(el.querySelector('.hsel-btn').getBoundingClientRect()) || (panel && !panel.hidden && inside(panel.getBoundingClientRect()));
      if (Date.now() > (el._hselScrollGrace || 0) && !pointerStillThere && !el.matches(':hover') && !(panel && panel.matches(':hover'))
        && !(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('hsel-opt')))
        hselClose(el); }, 180);
  }
});
document.addEventListener('click', e => {
  const opt = e.target.closest && e.target.closest('[data-hsel-opt]');
  if (opt) { const panel = opt.closest('.hsel-panel'); const host = (panel && panel._hselHost) || document.querySelector('[data-hsel].open'); if (host && host.isConnected) hselPick(host, opt); else if (panel) panel.remove(); return; }
  const btn = e.target.closest && e.target.closest('.hsel-btn');
  if (btn) {
    const el = btn.closest('[data-hsel]');
    /* First click after hover-open pins it (subtitles flaw: click used
       to toggle shut, so picking needed a second open). Second click,
       outside click, Escape or picking closes. */
    if (el.classList.contains('open') && el.dataset.openBy === 'hover' && !el.dataset.hselPinned) {
      el.dataset.hselPinned = '1'; el.dataset.openBy = 'click'; clearTimeout(el._hselTimer);
    }
    else if (el.classList.contains('open')) { el.dataset.hselSuppress = '1'; hselClose(el, true); }
    else { delete el.dataset.hselSuppress; el.dataset.hselPinned = '1'; hselOpen(el, 'click'); }
    return;
  }
  document.querySelectorAll('[data-hsel].open').forEach(o => hselClose(o));
});
document.addEventListener('focusin', e => {
  const el = e.target.closest && e.target.closest('[data-hsel]');
  if (el && !el.dataset.hselSuppress && e.target.matches && e.target.matches(':focus-visible')) hselOpen(el, 'focus');
});
document.addEventListener('focusout', e => {
  const el = (e.target.closest && e.target.closest('[data-hsel]')) || (e.target.closest && e.target.closest('.hsel-panel') ? document.querySelector('[data-hsel].open') : null);
  if (el && !(e.relatedTarget && (el.contains(e.relatedTarget) || (el._hselPanel && el._hselPanel.contains(e.relatedTarget))))) {
    delete el.dataset.hselSuppress;
    if (!el.dataset.hselPinned && !el.matches(':hover')) hselClose(el);
  }
});
document.addEventListener('keydown', e => {
  const el = (e.target.closest && e.target.closest('[data-hsel]'))
    || (e.target.closest && e.target.closest('.hsel-panel') ? document.querySelector('[data-hsel].open') : null);
  if (!el) return;
  if (e.key === 'Escape' && el.classList.contains('open')) {
    el.dataset.hselSuppress = '1'; hselClose(el);
    el.querySelector('.hsel-btn').focus();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!el.classList.contains('open')) { hselOpen(el, 'focus'); }
    const opts = [...(el._hselPanel || el).querySelectorAll('.hsel-opt')];
    const i = opts.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown'
      ? opts[Math.min(opts.length - 1, i + 1)] || opts[0]
      : opts[Math.max(0, (i < 0 ? opts.length : i) - 1)];
    if (next) next.focus();
  }
});
addEventListener('scroll', e => {
  if (e.target && e.target.closest && e.target.closest('.hsel-panel')) return;
  document.querySelectorAll('[data-hsel].open').forEach(o => {
    if (!o.isConnected) { hselClose(o, true); return; }
    const r = o.querySelector('.hsel-btn').getBoundingClientRect();
    /* Settings-card scroll must not kill the subtitles picker mid-select:
       re-anchor while the button is visible, close only once it leaves. */
    if (r.bottom < 0 || r.top > innerHeight - 8) hselClose(o, true); else { o._hselScrollGrace = Date.now() + 1500; hselPlace(o); }
  });
}, { passive: true, capture: true });
addEventListener('resize', () => {
  document.querySelectorAll('[data-hsel].open').forEach(o => hselPlace(o));
}, { passive: true });
/* Image fade-in: one capture-phase listener covers every card/poster/hero. */
document.addEventListener('load', e => {
  if (e.target && e.target.tagName === 'IMG') e.target.classList.add('loaded');
}, true);
const GENRES = {28:'Action',12:'Adventure',16:'Animation',35:'Comedy',80:'Crime',99:'Documentary',18:'Drama',10751:'Family',14:'Fantasy',36:'History',27:'Horror',9648:'Mystery',10749:'Romance',878:'Sci-Fi',53:'Thriller',37:'Western',10759:'Action & Adventure',10765:'Sci-Fi & Fantasy',10768:'War & Politics',10762:'Kids',10763:'News',10764:'Reality',10766:'Soap',10767:'Talk'};
const STUDIOS = [
  {kind:'network',id:213,name:'Netflix',logo:'/wwemzKWzjKYJFfCeiB57q3r4Bcm.png'},
  {kind:'network',id:2739,name:'Disney+',logo:'/1edZOYAfoyZyZ3rklNSiUpXX30Q.png'},
  {kind:'company',id:174,name:'Warner Bros.',logo:'/88GEmsC7FLTZ0761UOF0wWomozW.png'},
  {kind:'company',id:33,name:'Universal',logo:'/8lvHyhjr8oUKOOy2dKXoALWKdp0.png'},
  {kind:'company',id:4,name:'Paramount',logo:'/jay6WcMgagAklUt7i9Euwj1pzTF.png'},
  {kind:'company',id:34,name:'Sony Pictures',logo:'/xAb1o9HrSvKBo9mnXC8fJKDNu00.png'},
  {kind:'network',id:3186,name:'HBO Max',logo:'/nmU0UMDJB3dRRQSTUqawzF2Od1a.png'},
  {kind:'network',id:1024,name:'Prime Video',logo:'/w7HfLNm9CWwRmAMU58udl2L7We7.png'},
  {kind:'network',id:2552,name:'Apple TV+',logo:'/bngHRFi794mnMq34gfVcm9nDxN1.png'}
];

/* ---------- TMDB with session cache ---------- */
const cache = new Map();
async function tmdb(path, params = {}) {
  const url = new URL(API + path);
  url.searchParams.set('api_key', API_KEY);
  if (!params.language) url.searchParams.set('language', prefs().language || 'en-US');
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
  const key = url.toString();
  if (cache.has(key)) return cache.get(key);
  try {
    const hit = JSON.parse(sessionStorage.getItem('lumora_cache_v4') || '{}')[key];
    if (hit && Date.now() - hit.at < 3e5) { cache.set(key, hit.data); return hit.data; }
  } catch (e) {}
  const p = fetch(key, { signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined }).then(r => { if (!r.ok) throw new Error('TMDB ' + r.status); return r.json(); });
  cache.set(key, p);
  let data; try { data = await p; } catch (e) { cache.delete(key); throw e; }
  cache.set(key, data);
  try {
    const store = JSON.parse(sessionStorage.getItem('lumora_cache_v4') || '{}');
    store[key] = { at: Date.now(), data };
    const keys = Object.keys(store);
    if (keys.length > 40) keys.slice(0, 20).forEach(k => delete store[k]);
    sessionStorage.setItem('lumora_cache_v4', JSON.stringify(store));
  } catch (e) {}
  return data;
}
/* Deeper pools for row claiming: page 1 alone repeats the same hits in
   every row, so shelves draw from 2–3 pages and claim distinct titles. */
const tmdbPages = (path, params = {}, pages = 2) =>
  Promise.all(Array.from({ length: pages }, (_, i) => tmdb(path, { ...params, page: i + 1 }).catch(() => ({ results: [] }))))
    .then(rs => ({ results: rs.flatMap(r => r.results || []) }));

/* ---------- Local state: watchlist / continue / account / profile ---------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
/* Zeus -> Lumora storage migration: copy legacy keys once, never lose
   accounts/watchlist/continue; legacy keys removed only after copy. */
try {
  const MIGRATE = { zeus_users:'lumora_users', zeus_current_user:'lumora_current_user',
    zeus_continue_watching_v1:'lumora_continue_watching_v1', zeus_watch_server:'lumora_watch_server',
    streamverse_watchlist:'lumora_watchlist' };
  for (const [oldK, newK] of Object.entries(MIGRATE)) {
    const oldV = localStorage.getItem(oldK);
    if (oldV !== null && localStorage.getItem(newK) === null) localStorage.setItem(newK, oldV);
    if (oldV !== null && localStorage.getItem(newK) !== null) localStorage.removeItem(oldK);
  }
} catch (e) {}
/* Guest rule (Mohamed): no account = empty profile, Add account on
   hover, and NO My List/Library anywhere. Each created account owns
   ONLY its own My List + Continue Watching (per-profile keys);
   switching profiles switches the data, guest has none. */
function hasAccount() {
  try {
    const list = JSON.parse(localStorage.getItem('lumora_profiles') || 'null');
    if (Array.isArray(list)) return list.length > 0;
    if (JSON.parse(localStorage.getItem('lumora_current_user') || 'null')) return true;
    const prof = JSON.parse(localStorage.getItem('lumora_profile') || 'null');
    return !!(prof && String(prof.name || '').trim() && prof.name !== 'Guest');
  } catch (e) { return false; }
}
function profileKeyFor(prof) {
  if (!prof) return '';
  try {
    const list = JSON.parse(localStorage.getItem('lumora_profiles') || '[]');
    const hit = Array.isArray(list) && list.find(x => x.name === prof.name && x.avatar === prof.avatar);
    if (hit && hit.id) return String(hit.id);
  } catch (e) {}
  return 'name:' + String(prof.name || '').toLowerCase();
}
const currentProfileKey = () => hasAccount() ? profileKeyFor(store.get('lumora_profile', null)) : '';
const watchlistKeyFor = key => 'lumora_watchlist::' + key;
const continueKeyFor = key => 'lumora_continue::' + key;
function getWatchlist() { const k = currentProfileKey(); return k ? store.get(watchlistKeyFor(k), []) : []; }
function setWatchlist(v) { const k = currentProfileKey(); if (k) store.set(watchlistKeyFor(k), v); }
function getContinue() { const k = currentProfileKey(); return k ? store.get(continueKeyFor(k), []) : []; }
function setContinue(v) { const k = currentProfileKey(); if (k) store.set(continueKeyFor(k), v); }
/* One-time legacy migration: the old global list/history belongs to the
   account that was current when per-profile keys arrived — copy it to
   THAT profile only, then remove the globals so no other profile (or
   guest) can ever see it. */
try {
  if (hasAccount() && !localStorage.getItem('lumora_library_migrated')) {
    const k = currentProfileKey();
    if (k) {
      if (localStorage.getItem(watchlistKeyFor(k)) === null && localStorage.getItem('lumora_watchlist') !== null)
        localStorage.setItem(watchlistKeyFor(k), localStorage.getItem('lumora_watchlist'));
      if (localStorage.getItem(continueKeyFor(k)) === null && localStorage.getItem('lumora_continue_watching_v1') !== null)
        localStorage.setItem(continueKeyFor(k), localStorage.getItem('lumora_continue_watching_v1'));
      localStorage.removeItem('lumora_watchlist');
      localStorage.removeItem('lumora_continue_watching_v1');
      localStorage.setItem('lumora_library_migrated', k);
    }
  }
} catch (e) {}
const inWatchlist = id => getWatchlist().some(m => m.id === id);
function toggleWatchlist(m) {
  let list = getWatchlist();
  if (list.some(x => x.id === m.id)) list = list.filter(x => x.id !== m.id);
  else list.unshift({ id: m.id, title: titleOf(m), poster_path: m.poster_path, backdrop_path: m.backdrop_path, vote_average: m.vote_average, media_type: typeOf(m), release_date: m.release_date, first_air_date: m.first_air_date });
  setWatchlist(list);
  return inWatchlist(m.id);
}
function markContinue(m) {
  let list = getContinue();
  list = list.filter(x => x.id !== m.id);
  list.unshift({ id: m.id, title: titleOf(m), poster_path: m.poster_path, backdrop_path: m.backdrop_path, vote_average: m.vote_average, media_type: typeOf(m), genre_ids: m.genre_ids || (m.genres || []).map(g => g.id), original_language: m.original_language, release_date: m.release_date, first_air_date: m.first_air_date, runtime: m.runtime || m.episode_run_time?.[0] || null, at: Date.now() });
  setContinue(list.slice(0, 20));
}

/* ---------- Cards ---------- */
const playSvg = '<svg viewBox="0 0 24 24"><path d="M6 4l14 8-14 8z"/></svg>';
function landscapeCard(m, i = 0, badge = false) {
  const art = m.backdrop_path || m.poster_path;
  return `<a class="card" draggable="false" href="#/title/${typeOf(m)}/${m.id}" aria-label="${esc(displayTitle(m))}" title="${esc(displayTitle(m))}">
    <div class="card-art">${art ? `<img draggable="false" loading="lazy" decoding="async" width="500" height="313" src="${IMG}w500${art}" srcset="${IMG}w342${art} 342w, ${IMG}w500${art} 500w" sizes="(max-width:760px) 44vw, 290px" alt="">` : ''}${badge && i === 0 ? '<span class="card-badge">#1 TODAY</span>' : ''}<span class="card-play">${playSvg}</span></div>
    ${m.progressPct ? `<span class="card-progress" aria-hidden="true"><i style="width:${Math.min(96,Math.max(4,m.progressPct))}%"></i></span>` : ''}<div class="card-shade"><div class="card-title">${esc(displayTitle(m))}</div>
    <div class="card-sub"><span>${yearOf(m)}</span>${rating(m)}</div></div></a>`;
}
function top10Shelf(items, pool = [], seeAll = '#/trending', title = 'Top 10 Today') {
  const top = items.filter(m => m.poster_path).slice(0, 10);
  /* Rail dedupe can starve this row to 9 (Chrome audit P0): fill to a real
     10 from the trending pool, unique by type+id. */
  const seen = new Set(top.map(m => typeOf(m) + ':' + m.id));
  for (const m of pool) {
    if (top.length >= 10) break;
    const k = typeOf(m) + ':' + m.id;
    if (m.poster_path && !seen.has(k)) { seen.add(k); top.push(m); }
  }
  if (!top.length) return '';
  return `<section class="section top10"><div class="section-head"><div><h2>${esc(title)}</h2></div>
    <div class="section-actions">
      <a class="see-all" href="${seeAll}">${title==='Top 10 Today'?'See All →':'عرض الكل ←'}</a>
    </div></div>
    <div class="shelf-wrap"><button class="shelf-arrow prev" aria-label="Scroll back">‹</button><button class="shelf-arrow next" aria-label="Scroll forward">›</button><div class="shelf">${top.map((m, i) => `<a class="top-card" draggable="false" href="#/title/${typeOf(m)}/${m.id}" aria-label="#${i + 1} ${esc(displayTitle(m))}" title="${esc(displayTitle(m))}"><span class="top-num" aria-hidden="true">${i + 1}</span><span class="top-art"><img draggable="false" loading="lazy" decoding="async" width="342" height="513" src="${IMG}w342${m.poster_path}" alt=""><span class="card-play">${playSvg}</span></span><span class="top-meta"><b>${esc(displayTitle(m))}</b><small>${yearOf(m)}${ratingText(m)}</small></span></a>`).join('')}</div></div></section>`;
}
function posterCard(m) {
  return `<a class="poster-card" draggable="false" href="#/title/${typeOf(m)}/${m.id}" aria-label="${esc(displayTitle(m))}" title="${esc(displayTitle(m))}">
    <div class="art">${m.poster_path ? `<img draggable="false" loading="lazy" decoding="async" width="342" height="513" src="${IMG}w342${m.poster_path}" alt="">` : ''}</div>
    <div class="info"><div class="t">${esc(displayTitle(m))}</div>
    <div class="s">${yearOf(m)}${ratingText(m)}</div></div></a>`;
}
function shelf(title, sub, items, seeAll, badge = false) {
  if (!items.length) return '';
  return `<section class="section"><div class="section-head"><div><h2>${esc(title)}</h2></div>
    <div class="section-actions">
      ${seeAll ? `<a class="see-all" href="${seeAll}">${/[\u0600-\u06FF]/.test(title)?'عرض الكل ←':'See All →'}</a>` : ''}
    </div></div>
    <div class="shelf-wrap"><button class="shelf-arrow prev" aria-label="Scroll back">‹</button><button class="shelf-arrow next" aria-label="Scroll forward">›</button><div class="shelf">${items.map((m, i) => landscapeCard(m, i, badge)).join('')}</div></div></section>`;
}
function wireDrag(el) {
  if (!el || el.dataset.dragWired) return;
  el.dataset.dragWired = '1';
  let down = false, startX = 0, startL = 0, moved = false, lastX = 0, lastT = 0, vel = 0, raf = 0, pid = null, suppressClick = false;
  el.addEventListener('dragstart', e => e.preventDefault());
  el.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    cancelAnimationFrame(raf);
    down = true; moved = false; vel = 0; pid = e.pointerId;
    startX = lastX = e.clientX; startL = el.scrollLeft; lastT = performance.now();
    /* Do NOT capture here: pointer capture retargets the following click to
       this container, so studio buttons / cards never receive it. Capture
       only once a real drag starts (below). */
  });
  el.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== pid) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 6 && !moved) {
      moved = true; el.classList.add('dragging');
      try { el.setPointerCapture(pid); } catch (err) {}
    }
    if (!moved) return;
    e.preventDefault();
    el.scrollLeft = startL - dx;
    const now = performance.now(), dt = Math.max(1, now - lastT);
    vel = (lastX - e.clientX) / dt; lastX = e.clientX; lastT = now;
  });
  const up = e => {
    if (!down || (e && e.pointerId !== pid)) return;
    down = false; pid = null; el.classList.remove('dragging');
    if (moved) {
      suppressClick = true;                          // swallow only the click this drag produces
      setTimeout(() => { suppressClick = false; }, 350);
      if (!reducedMotion() && Math.abs(vel) > 0.05) {   // momentum glide
        let v = vel * 16;
        const glide = () => { el.scrollLeft += v; v *= 0.94; if (Math.abs(v) > 0.4) raf = requestAnimationFrame(glide); };
        raf = requestAnimationFrame(glide);
      }
    }
    moved = false;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; } }, true);
}
function wireShelves(root = document) {
  root.querySelectorAll('.section').forEach(sec => {
    const el = sec.querySelector('.shelf');
    if (!el) return;
    wireDrag(el);
    const step = () => el.clientWidth * 0.85;
    const prev = sec.querySelector('.shelf-arrow.prev'), next = sec.querySelector('.shelf-arrow.next');
    const rtl = getComputedStyle(el).direction === 'rtl';
    if (prev) prev.onclick = () => el.scrollBy({ left: rtl ? step() : -step(), behavior: 'auto' });
    if (next) next.onclick = () => el.scrollBy({ left: rtl ? -step() : step(), behavior: 'auto' });
    /* Shelf arrows centred on the poster/card IMAGE itself (Mohamed:
       arrows sat 3/4 down the posters, near the title text, every
       section). Measured from the first card's art so landscape,
       poster and Top 10 shelves all centre exactly; re-measured on
       resize because landscape art height follows viewport width. */
    if ((prev || next) && !el.dataset.arrowCentred) {
      el.dataset.arrowCentred = '1';
      const centreArrows = () => {
        const art = el.querySelector('.card-art,.poster-card .art,.top-art');
        const wrap = sec.querySelector('.shelf-wrap');
        if (!art || !wrap) return;
        const a = art.getBoundingClientRect(), w = wrap.getBoundingClientRect();
        if (!a.height) return;
        const top = (a.top + a.height / 2 - w.top) + 'px';
        if (prev) prev.style.top = top;
        if (next) next.style.top = top;
      };
      requestAnimationFrame(centreArrows);
      if ('ResizeObserver' in window) new ResizeObserver(centreArrows).observe(el);
    }
    /* Top 10 arrows disable at the ends (Mohamed): prev dead at the
       start, next dead once #10 is fully reached — no clicking into
       nothing, no stuck-at-the-end feeling. Scoped to Top 10 only. */
    if (sec.classList.contains('top10') && prev && next && !el.dataset.arrowWired) {
      el.dataset.arrowWired = '1';
      let ticking = false;
      const syncArrows = () => {
        ticking = false;
        const max = el.scrollWidth - el.clientWidth;
        prev.disabled = el.scrollLeft <= 2;
        next.disabled = max <= 2 || el.scrollLeft >= max - 2;
      };
      const queueSync = () => { if (!ticking) { ticking = true; requestAnimationFrame(syncArrows); } };
      el.addEventListener('scroll', queueSync, { passive: true });
      if ('ResizeObserver' in window) new ResizeObserver(queueSync).observe(el);
      requestAnimationFrame(syncArrows);
    }
  });
  root.querySelectorAll('.cast').forEach(wireDrag); /* studio row is a fixed grid, never scrolls/drags */
  /* Gentle reveal as sections enter — transform/opacity only, once. */
  const targets = root.querySelectorAll('.section,.studio');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
    }), { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
    targets.forEach(t => { if (reducedMotion()) { t.classList.add('in'); } else { t.classList.add('reveal'); io.observe(t); } });
  }
}
const skelCards = `<div class="skel-card" aria-hidden="true"><div class="skeleton skel-card-art"></div>
  <div class="skel-card-shade"><span class="skeleton skel-t"></span><span class="skeleton skel-t short"></span>
  <span class="skel-card-sub"><span class="skeleton skel-dot"></span><span class="skeleton skel-s"></span></span></div></div>`.repeat(6);
const skelPoster = `<div class="skel-poster" aria-hidden="true"><div class="skeleton skel-art"></div>
  <div class="skel-info"><span class="skeleton skel-t"></span><span class="skeleton skel-t short"></span>
  <span class="skeleton skel-s"></span></div></div>`;
const skelPosters = n => skelPoster.repeat(n);
const loading = `<section class="hero" aria-busy="true"><div class="hero-shade"></div><div class="hero-body">
  <span class="skeleton skel-pill"></span><span class="skeleton skel-title"></span>
  <span class="skeleton skel-line"></span><span class="skeleton skel-line short"></span>
  <span class="skeleton skel-actions"></span></div></section>
  <div class="studio" style="min-height:118px" aria-hidden="true"></div>
  <section class="section" aria-hidden="true"><div class="section-head"><div><span class="skeleton skel-head"></span></div></div>
  <div class="shelf">${skelCards}</div></section>`;
const fail = e => `<div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p><p style="margin-top:16px"><button class="btn btn-primary" onclick="location.reload()">Retry</button></p></div>`;

/* ---------- Hero (shared: Home / Anime / K-Drama) ---------- */
let heroTimer = null;
function wireHero(heroes, eyebrow, ar = false) {
  const heroEl = document.getElementById('hero');
  if (!heroEl || !heroes.length) return;
  let i = 0;
  const paint = () => {
    const m = heroes[i];
    const words = titleOf(m).split(/\s+/).filter(Boolean);
    const t = words.length > 1 ? `${esc(words[0])}<br><span class="accent">${esc(words.slice(1).join(' '))}</span>` : esc(titleOf(m));
    /* Long titles step down so every hero keeps the same height/bottom
       alignment (Anime 3-line title made its hero 790px vs Home 766px). */
    const longTitle = titleOf(m).length > 17 || words.slice(1).join(' ').length > 13;
    const GENRES_AR={28:'أكشن',12:'مغامرة',16:'رسوم متحركة',35:'كوميديا',80:'جريمة',99:'وثائقي',18:'دراما',10751:'عائلي',14:'خيال',36:'تاريخ',27:'رعب',9648:'غموض',10749:'رومانسية',878:'خيال علمي',53:'تشويق',37:'غربي'};
    const genres = (m.genre_ids || []).slice(0, 3).map(g => ar?GENRES_AR[g]:GENRES[g]).filter(Boolean).join(' • ');
    heroEl.innerHTML = `
      <div class="hero-art hero-fade"><img fetchpriority="high" decoding="async" src="${IMG}w1280${m.backdrop_path}" srcset="${IMG}w780${m.backdrop_path} 780w, ${IMG}w1280${m.backdrop_path} 1280w" sizes="100vw" alt="" onload="this.classList.add('loaded')" onerror="this.classList.add('loaded')"></div>
      <div class="hero-shade"></div>
      <div class="hero-body">
        <span class="pill eyebrow">✦ ${esc(eyebrow)}</span>
        <h1${longTitle ? ' class="long"' : ''}>${t}</h1>
        <p class="hero-tag" data-synopsis="${esc(cleanSynopsis(m.overview))}">${esc(cleanSynopsis(m.overview))}</p>
        <div class="meta">${metaLine(m, [yearOf(m), genres])}</div>
        <div class="hero-actions">
          <a class="btn btn-primary" href="#/watch/${typeOf(m)}/${m.id}">${playSvg} ${ar?'شاهد الآن':'Watch Now'}</a>
          <a class="btn btn-glass" href="#/title/${typeOf(m)}/${m.id}">${ar?'معلومات أكثر':'More Info'}</a>
          ${hasAccount() ? `<button class="btn btn-glass btn-round" id="hero-plus" aria-label="Add to My List">${inWatchlist(m.id) ? '✓' : '+'}</button>` : ''}
        </div>
      </div>
      <div class="hero-dots" role="group" aria-label="Featured titles">${heroes.map((h, d) => `<button type="button" class="hero-dot${d === i ? ' on' : ''}" data-hero-dot="${d}" aria-label="Show featured title ${d + 1}: ${esc(displayTitle(h))}"${d === i ? ' aria-current="true"' : ''}></button>`).join('')}</div>`;
    fitHeroTag(heroEl.querySelector('.hero-tag'));
    wireHeroTagRefit();
    heroEl.querySelectorAll('[data-hero-dot]').forEach(b => b.onclick = () => go(+b.dataset.heroDot, true));
    const hp = heroEl.querySelector('#hero-plus'); if (hp) hp.onclick = e => { e.currentTarget.textContent = toggleWatchlist(m) ? '✓' : '+'; };
  };
  /* Pause reasons are a SET: pointer leaving must not clear focus pause
     (and vice versa) — one shared boolean was why hover pause failed in
     Mohamed's Chrome. Dot click also holds rotation for 20s. */
  const pauseReasons = new Set();
  let manualHoldUntil = 0;
  const go = (n, manual = false) => {
    i = (n + heroes.length) % heroes.length;
    if (manual) manualHoldUntil = Date.now() + 20000;
    paint(); restart();
  };
  const restart = () => { clearInterval(heroTimer); if (reducedMotion() || prefs().heroRotate === false) return;
    heroTimer = setInterval(() => {
      if (pauseReasons.size || Date.now() < manualHoldUntil) return;
      if (window.scrollY > 80 || document.hidden) return;
      if (!['', '#/', '#/anime', '#/kdrama', '#/moroccan', '#/hindi'].includes(location.hash)) return;
      if (!heroEl.isConnected) { clearInterval(heroTimer); return; }
      go(i + 1);
    }, 6500); };
  heroEl.addEventListener('pointerenter', () => pauseReasons.add('pointer'));
  heroEl.addEventListener('pointerleave', () => pauseReasons.delete('pointer'));
  heroEl.addEventListener('focusin', () => pauseReasons.add('focus'));
  heroEl.addEventListener('focusout', e => {
    if (!heroEl.contains(e.relatedTarget)) pauseReasons.delete('focus');
  });
  paint(); restart();
  heroes.slice(1).forEach(m => { const im = new Image(); im.src = `${IMG}w1280${m.backdrop_path}`; });
}
const studioPanel = () => `
    <section class="studio" aria-label="Studio Network">
      <div class="studio-copy"><div><div class="studio-eyebrow">✦ Lumora Original Network</div><h2>Studio <em>Network</em></h2></div><span class="studio-badge">9 Studios</span></div>
      <div class="studio-panel"><div class="studio-logos">${STUDIOS.map(s => `<button class="studio-tile" data-studio="${s.kind}:${s.id}:${esc(s.name)}" data-name="${esc(s.name)}" title="${esc(s.name)}" aria-label="${esc(s.name)} — hover to preview" aria-haspopup="true" aria-expanded="false"><img draggable="false" loading="lazy" src="${s.name==='Warner Bros.'?'warner-bros.svg':`${IMG}original${s.logo}`}" alt="${esc(s.name)}"></button>`).join('')}</div></div>
    </section>`;
/* Studio hover peek (Mohamed chose A hover-only 2026-12-31): hover a tile
   ~300ms -> movies popup, no click/tap needed on desktop. Mobile tap opens
   the same popup as a bottom sheet. Popup movies link to title pages. */
let studioPop = null, studioPopTile = null, studioShowT = 0, studioHideT = 0, studioSeq = 0, studioOpenScrollY = 0, studioEscTile = null;
const studioCache = new Map();
function studioData(tile) {
  const key = tile.dataset.studio;
  if (!studioCache.has(key)) {
    const [kind, id] = key.split(':'); const isNetwork = kind === 'network';
    studioCache.set(key, (isNetwork
      ? tmdb('/discover/tv', { page: 1, with_networks: id, sort_by: 'popularity.desc', 'vote_count.gte': 100, without_genres: '10762,10763,10764,10766,10767' })
      : tmdb('/discover/movie', { page: 1, with_companies: id, sort_by: 'popularity.desc', 'vote_count.gte': 50 }))
      .then(data => curate(data.results, isNetwork ? 100 : 50).filter(m => m.poster_path).slice(0, 4))
      .catch(e => { studioCache.delete(key); throw e; }));
  }
  return studioCache.get(key);
}
function closeStudioPop(returnFocus = false) {
  clearTimeout(studioShowT); clearTimeout(studioHideT); studioSeq++;
  const tile = studioPopTile;
  if (studioPopTile) studioPopTile.setAttribute('aria-expanded', 'false');
  studioPopTile = null;
  if (studioPop) {
    const el = studioPop; studioPop = null;
    if (reducedMotion() || el.classList.contains('sheet')) el.remove();
    else { el.classList.add('closing'); el.style.pointerEvents = 'none';
      setTimeout(() => el.remove(), 95); }
  }
  document.querySelector('.studio-scrim')?.remove();
  if (returnFocus && tile) { studioEscTile = tile; tile.focus({ preventScroll: true }); }
}
function positionStudioPop(tile) {
  if (!studioPop || studioPop.classList.contains('sheet')) return;
  const r = tile.getBoundingClientRect(), w = studioPop.offsetWidth, h = studioPop.offsetHeight;
  const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 12));
  /* Anchored under the tile so it never covers the Studio heading;
     flips above only when below truly cannot fit in the viewport. */
  let top = r.bottom + 12, below = true;
  if (top + h > innerHeight - 12 && r.top - h - 12 >= 12) { top = r.top - h - 12; below = false; }
  top = Math.max(12, Math.min(top, innerHeight - h - 12));
  studioPop.style.left = left + 'px'; studioPop.style.top = top + 'px';
  studioPop.classList.toggle('below', below);
  studioPop.style.setProperty('--arrow-x', Math.max(28, Math.min(r.left + r.width / 2 - left, w - 28)) + 'px');
}
async function showStudioPop(tile, sheet) {
  const [kind, id, name] = tile.dataset.studio.split(':');
  const seq = ++studioSeq;
  const switching = !!(studioPop && !sheet && !studioPop.classList.contains('sheet'));
  if (studioPopTile && studioPopTile !== tile) studioPopTile.setAttribute('aria-expanded', 'false');
  if (!switching) closeStudioPop(), studioSeq = seq;
  studioPopTile = tile; tile.setAttribute('aria-expanded', 'true');
  studioOpenScrollY = scrollY;
  const isNetwork = kind === 'network';
  if (sheet && !document.querySelector('.studio-scrim')) {
    const scrim = document.createElement('div'); scrim.className = 'studio-scrim';
    scrim.onclick = () => closeStudioPop(); document.body.appendChild(scrim);
  }
  if (!studioPop) {
    studioPop = document.createElement('div');
    studioPop.id = 'studio-pop';
    document.body.appendChild(studioPop);
    studioPop.addEventListener('pointerenter', () => clearTimeout(studioHideT));
    studioPop.addEventListener('pointerleave', scheduleStudioHide);
    studioPop.addEventListener('focusin', () => clearTimeout(studioHideT));
    studioPop.addEventListener('focusout', e => {
      if (!studioPop.contains(e.relatedTarget) && e.relatedTarget !== studioPopTile) scheduleStudioHide();
    });
  }
  studioPop.className = 'studio-pop' + (sheet ? ' sheet' : '') + (switching ? ' switching' : '');
  studioPop.setAttribute('role', 'dialog');
  studioPop.setAttribute('aria-label', name + (isNetwork ? ' series' : ' movies'));
  tile.setAttribute('aria-controls', 'studio-pop');
  const head = `<div class="studio-pop-head"><b>${esc(name)}</b><span>${isNetwork ? 'Top series' : 'Biggest titles'}</span><button class="studio-pop-x" aria-label="Close">✕</button></div>`;
  if (switching) {
    /* Keep old titles visible while new ones load — no skeleton flash/flicker */
    const oldHead = studioPop.querySelector('.studio-pop-head');
    if (oldHead) oldHead.outerHTML = head; else studioPop.insertAdjacentHTML('afterbegin', head);
    studioPop.querySelector('.studio-pop-grid')?.classList.add('loading');
  } else {
    studioPop.innerHTML = head + `<div class="studio-pop-grid">${'<div class="studio-pop-skel"></div>'.repeat(4)}</div>`;
  }
  studioPop.querySelector('.studio-pop-x')?.addEventListener('click', () => closeStudioPop());
  if (!sheet) {
    positionStudioPop(tile);
    requestAnimationFrame(() => { if (studioPopTile === tile) positionStudioPop(tile); });
  }
  try {
    const items = await studioData(tile);
    if (seq !== studioSeq || !studioPop || studioPopTile !== tile) return;
    const grid = studioPop.querySelector('.studio-pop-grid');
    grid.classList.remove('loading');
    grid.innerHTML = items.length ? items.map(m => `
      <a class="studio-pop-movie" href="#/title/${isNetwork ? 'tv' : 'movie'}/${m.id}" aria-label="${esc(displayTitle(m))}">
        <span class="studio-pop-art"><img decoding="async" width="342" height="513" src="${IMG}w342${m.poster_path}" alt=""><span class="card-play">${playSvg}</span></span>
        <b>${esc(displayTitle(m))}</b><small>${rating(m)}<span>${yearOf(m)}</span></small></a>`).join('')
      : '<p class="studio-pop-empty">Nothing to show yet.</p>';
    grid.querySelectorAll('a').forEach(a => a.addEventListener('click', () => closeStudioPop()));
    if (!sheet) positionStudioPop(tile);
  } catch (e) {
    if (seq === studioSeq && studioPop) studioPop.querySelector('.studio-pop-grid').innerHTML = '<p class="studio-pop-empty">Could not load titles.</p>';
  }
}
function scheduleStudioHide() {
  clearTimeout(studioHideT);
  studioHideT = setTimeout(() => closeStudioPop(), 100); /* short grace to cross tile->popup gap */
}
function wireStudio() {
  const hoverable = matchMedia('(hover:hover) and (pointer:fine)').matches;
  document.querySelectorAll('[data-studio]').forEach(b => {
    if (hoverable) {
      b.addEventListener('pointerenter', () => {
        if (studioEscTile === b) return;
        clearTimeout(studioHideT); clearTimeout(studioShowT);
        studioData(b).catch(() => {}); /* prefetch during intent delay */
        if (studioPopTile === b && studioPop) return;
        /* Intent: 80ms first open (scroll pass-over never triggers),
           30ms when switching tiles with popup already open. */
        studioShowT = setTimeout(() => showStudioPop(b, false), studioPop ? 30 : 80);
      });
      b.addEventListener('pointerleave', () => { if (studioEscTile === b) studioEscTile = null; clearTimeout(studioShowT); scheduleStudioHide(); });
      b.addEventListener('focus', () => { if (studioEscTile === b) return; clearTimeout(studioHideT); clearTimeout(studioShowT);
        studioData(b).catch(() => {});
        studioShowT = setTimeout(() => showStudioPop(b, false), 80); });
      b.addEventListener('blur', e => {
        if (studioPop && studioPop.contains(e.relatedTarget)) return;
        scheduleStudioHide();
      });
      b.addEventListener('click', e => { e.preventDefault(); studioEscTile = null; clearTimeout(studioShowT);
        if (studioPopTile === b && studioPop) closeStudioPop(); else showStudioPop(b, false); });
    } else {
      b.addEventListener('click', () => showStudioPop(b, true));
    }
  });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && studioPop) closeStudioPop(true); });
let studioScrollRaf = 0;
addEventListener('scroll', () => {
  if (!studioPop || studioPop.classList.contains('sheet') || !studioPopTile) return;
  if (Math.abs(scrollY - studioOpenScrollY) > 8) { closeStudioPop(); return; }
  if (!studioScrollRaf) studioScrollRaf = requestAnimationFrame(() => {
    studioScrollRaf = 0;
    if (studioPop && studioPopTile) positionStudioPop(studioPopTile);
  });
}, { passive: true });
addEventListener('resize', () => { if (studioPop && studioPopTile) positionStudioPop(studioPopTile); }, { passive: true });
addEventListener('hashchange', () => closeStudioPop());
/* Anime & Animation tabbed shelf: Anime | Cartoon | Family (real TMDB) */
function animShelf(id, anime, cartoon, family) {
  const tabs = [['Anime', anime], ['Cartoon', cartoon], ['Family', family]].filter(([, v]) => v.length);
  if (!tabs.length) return '';
  return `<section class="section" id="${id}"><div class="section-head"><div><h2>Anime &amp; Animation</h2></div>
    <div class="section-actions"><div class="tabs" role="tablist" aria-label="Animation type">${tabs.map(([n], i) => `<button type="button" role="tab" class="tab-btn${i === 0 ? ' active' : ''}" data-anim-tab="${i}" aria-selected="${i === 0}">${n}</button>`).join('')}</div>
    <a class="see-all" href="#/anime">See All →</a></div></div>
    <div class="shelf-wrap"><button class="shelf-arrow prev" aria-label="Scroll back">‹</button><button class="shelf-arrow next" aria-label="Scroll forward">›</button><div class="shelf" data-anim-shelf>${tabs[0][1].map((m, i) => landscapeCard(m, i)).join('')}</div></div></section>`;
}
function wireAnimShelf(id, anime, cartoon, family) {
  const root = document.getElementById(id);
  if (!root) return;
  const sets = [anime, cartoon, family].filter(v => v.length);
  root.querySelectorAll('[data-anim-tab]').forEach(b => b.onclick = () => {
    root.querySelectorAll('[data-anim-tab]').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', String(x === b)); });
    const sh = root.querySelector('[data-anim-shelf]');
    sh.innerHTML = sets[+b.dataset.animTab].map((m, i) => landscapeCard(m, i)).join('');
    sh.scrollLeft = 0;
  });
}
const moodSection = () => `<section class="section mood"><div class="section-head"><div><h2>Browse by Mood</h2></div></div>
  <div class="mood-chips">${[['Feel-Good', 'comedy'], ['Adrenaline', 'action'], ['Cozy Night', 'romance'], ['Mind-Bending', 'sci-fi'], ['Dark &amp; Gritty', 'crime'], ['Family Time', 'family'], ['True Stories', 'documentary'], ['Scary', 'horror']].map(([n, slug]) => `<a class="mood-chip" href="#/categories/${slug}">${n}</a>`).join('')}</div></section>`;
const genreChips = pairs => `<section class="section mood"><div class="section-head"><div><h2>Browse by Genre</h2></div></div>
  <div class="mood-chips">${pairs.map(([n, slug]) => `<a class="mood-chip" href="#/categories/${slug}">${n}</a>`).join('')}</div></section>`;

/* ---------- Home ---------- */
async function viewHome() {
  setTitle('');
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  app.innerHTML = loading;
  const cont0 = getContinue();
  const watch0 = getWatchlist();
  const [trending, popular, series, top, anime, cartoon, family, newMovies, newSeries, kdrama, moroccanM, moroccanS, hindiM, hindiS, gems, because] = await Promise.all([
    tmdbPages('/trending/all/week', {}, 3),
    tmdbPages('/discover/movie', { sort_by: 'popularity.desc', 'vote_count.gte': 300, 'primary_release_date.gte': '2018-01-01', 'primary_release_date.lte': today, without_genres: '99' }),
    tmdb('/discover/tv', { sort_by: 'popularity.desc', 'vote_count.gte': 300, 'first_air_date.gte': '2015-01-01', 'first_air_date.lte': today, without_genres: '10762,10763,10764,10766,10767' }),
    tmdb('/discover/movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 5000, 'primary_release_date.lte': today }),
    tmdb('/discover/tv', { sort_by: 'popularity.desc', with_genres: 16, with_original_language: 'ja', 'vote_count.gte': 100 }),
    tmdb('/discover/tv', { sort_by: 'popularity.desc', with_genres: 16, without_genres: '10762', with_original_language: 'en', 'vote_count.gte': 100 }),
    tmdb('/discover/movie', { sort_by: 'popularity.desc', with_genres: '16,10751', 'vote_count.gte': 200 }),
    tmdb('/discover/movie', { sort_by: 'popularity.desc', 'primary_release_date.gte': weekAgo, 'primary_release_date.lte': today, 'vote_count.gte': 10 }),
    tmdb('/discover/tv', { sort_by: 'popularity.desc', 'air_date.gte': weekAgo, 'air_date.lte': today, 'vote_count.gte': 50, without_genres: '10762,10763,10764,10766,10767' }),
    tmdb('/discover/tv', { sort_by: 'popularity.desc', with_original_language: 'ko', with_origin_country: 'KR', 'vote_count.gte': 100, without_genres: '10762,10763,10764,10766,10767' }),
    regionPool('moroccan', 'movie', {}, 2),
    regionPool('moroccan', 'tv', {}, 2),
    regionPool('hindi', 'movie', {}, 2),
    regionPool('hindi', 'tv', {}, 2),
    tmdbPages('/discover/movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 800, 'vote_average.gte': 7.8, 'primary_release_date.lte': today }),
    cont0.length ? tmdb(`/${cont0[0].media_type === 'tv' ? 'tv' : 'movie'}/${cont0[0].id}/recommendations`).catch(() => ({ results: [] })) : Promise.resolve({ results: [] })
  ]);
  /* Claim in display order; personal rows seed the claimer so a Continue /
     My List title never repeats in a discovery row (Dune was in 4 rows). */
  const cont = cont0;
  const contKeys = new Set(cont.map(keyOf));
  const watch = watch0.filter(m => !contKeys.has(keyOf(m)));
  const claim = railClaimer([...cont, ...watch]);
  const trendPool = curate(trending.results, 20, true);
  const top10Rail = claim(trendPool.filter(m => m.poster_path), 10);
  const popRail = claim(curate(popular.results, 300, true));
  const animeRail = claim(curate(anime.results, 100, false, true));
  const cartoonRail = claim(curate(cartoon.results, 100, false, true));
  const familyRail = claim(curate(family.results, 200, false, true));
  const seriesRail = claim(curate(series.results, 300, true));
  const newRail = claim(curate([...newMovies.results, ...newSeries.results.map(m => ({ ...m, media_type: 'tv' }))], 10));
  const kdramaRail = claim(curate(kdrama.results, 100, true));
  const moroccanRail = claim(regionCurate([...moroccanM.results, ...moroccanS.results], 'moroccan'));
  const hindiRail = claim(regionCurate([...hindiM.results, ...hindiS.results], 'hindi'));
  const becauseRail = claim(curate((because.results || []).map(m => ({ ...m, media_type: cont0[0]?.media_type })), 20));
  const topRail = claim(curate(top.results, 5000, true, false, true));
  const gemsRail = claim(curate(gems.results, 800, true, false, true));
  const heroes = curate(trending.results.filter(m => m.backdrop_path), 20, true).slice(0, 4);
  /* Big-company order (Mohamed approved): personal first, then social
     proof, then worldwide-demand rails. Studio panel stays after hero. */
  app.innerHTML = `
    <section class="hero" id="hero"></section>
    ${studioPanel()}
    ${cont.length ? shelf('Continue Watching', 'Pick up where you left off', cont) : ''}
    ${top10Shelf(top10Rail)}
    ${shelf('Popular Movies', 'Most watched this week', popRail, '#/movies/popular', true)}
    ${animShelf('home-anim', animeRail, cartoonRail, familyRail)}
    ${shelf('Popular Series', 'Binge-worthy shows', seriesRail, '#/series/popular')}
    ${shelf('New This Week', 'Fresh releases and new episodes', newRail, '#/trending')}
    ${shelf('K-Drama & International', 'Korean dramas the world is watching', kdramaRail, '#/kdrama')}
    ${shelf('Moroccan Films & Series', '', moroccanRail, '#/moroccan')}
    ${shelf('Hindi Films & Series', '', hindiRail, '#/hindi')}
    ${becauseRail.length && cont.length ? shelf(`Because You Watched ${displayTitle(cont[0])}`, 'More like your last watch', becauseRail) : ''}
    ${moodSection()}
    ${watch.length ? shelf('My List', 'Saved by you', watch) : ''}
    ${shelf('Top Rated', 'The all-time greats', topRail, '#/movies/top-rated')}
    ${shelf('Hidden Gems', 'Loved by critics, missed by many', gemsRail, '#/movies/top-rated')}`;
  wireStudio();
  wireAnimShelf('home-anim', animeRail, cartoonRail, familyRail);
  wireShelves();
  wireHero(heroes, 'Trending Now');
}

/* ---------- Anime page (whole page, only anime/animation) ---------- */
async function viewAnime() {
  setTitle('Anime');
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  app.innerHTML = loading;
  const base = { with_genres: 16, with_original_language: 'ja' };
  const [trending, cartoon, family, newEps, shonen, movies, greats] = await Promise.all([
    tmdbPages('/discover/tv', { ...base, sort_by: 'popularity.desc', 'vote_count.gte': 200, 'first_air_date.gte': '2008-01-01', 'first_air_date.lte': today }, 3),
    tmdbPages('/discover/tv', { sort_by: 'popularity.desc', with_genres: 16, without_genres: '10762', with_original_language: 'en', 'vote_count.gte': 100 }),
    tmdbPages('/discover/movie', { sort_by: 'popularity.desc', with_genres: '16,10751', 'vote_count.gte': 200 }),
    tmdb('/discover/tv', { ...base, sort_by: 'popularity.desc', 'air_date.gte': weekAgo, 'air_date.lte': today, 'vote_count.gte': 20 }),
    tmdbPages('/discover/tv', { sort_by: 'popularity.desc', with_genres: '16,10759', with_original_language: 'ja', 'vote_count.gte': 100 }),
    tmdb('/discover/movie', { ...base, sort_by: 'popularity.desc', 'vote_count.gte': 100 }),
    tmdb('/discover/tv', { ...base, sort_by: 'vote_average.desc', 'vote_count.gte': 500 })
  ]);
  const cont = getContinue()
    .filter(m => (m.genre_ids || []).includes(16) || m.original_language === 'ja');
  const contKeys = new Set(cont.map(keyOf));
  const watch = getWatchlist()
    .filter(m => ((m.genre_ids || []).includes(16) || m.original_language === 'ja') && !contKeys.has(keyOf(m)));
  /* Top 10, Trending and the Anime tab were the identical 10 titles shown
     3 times — each now claims a different set from the deeper pool. */
  const contShown = cont.length >= 3 ? cont : []; /* 1-2 cards = vast empty row; hide honestly */
  const claim = railClaimer([...contShown, ...watch]);
  const trendPool = curate(trending.results, 100, false, true);
  const top10Rail = claim(trendPool.filter(m => m.poster_path), 10);
  const trendRail = claim(trendPool);
  const animeTabRail = claim(trendPool);
  const cartoonRail = claim(curate(cartoon.results, 100, false, true));
  const familyRail = claim(curate(family.results, 200, false, true));
  const newRail = claim(curate(newEps.results, 20, false, true).filter(m => (m.first_air_date || '') >= '2015-01-01'));
  const shonenRail = claim(curate(shonen.results, 100, false, true)
    .filter(m => (m.genre_ids || []).includes(16) && (m.genre_ids || []).includes(10759)));
  const movieRail = claim(curate(movies.results, 100, false, true));
  const greatRail = claim(curate(greats.results, 500, false, true, true));
  const heroes = curate(trending.results.filter(m => m.backdrop_path), 100, true, true).slice(0, 4);
  app.innerHTML = `
    <section class="hero" id="hero"></section>
    ${contShown.length ? shelf('Continue Watching', 'Pick up where you left off', contShown) : ''}
    ${top10Shelf(top10Rail, [], '#/anime/trending')}
    ${shelf('Trending Anime', 'What anime fans are watching now', trendRail, '#/anime/trending')}
    ${animShelf('anime-anim', animeTabRail, cartoonRail, familyRail)}
    ${shelf('New Episodes This Week', 'Fresh episodes, just aired', newRail, '#/anime/new')}
    ${shelf('Action & Shonen', 'Big battles, bigger heart', shonenRail, '#/anime/shonen')}
    ${shelf('Anime Movies', 'Feature-length anime cinema', movieRail, '#/anime/movies')}
    ${watch.length ? shelf('My List', 'Saved by you', watch) : ''}
    ${shelf('All-Time Greats', 'The highest-rated anime ever', greatRail, '#/anime/greats')}
    ${genreChips([['Animation', 'animation'], ['Action', 'action'], ['Adventure', 'adventure'], ['Fantasy', 'fantasy'], ['Sci-Fi', 'sci-fi'], ['Comedy', 'comedy'], ['Drama', 'drama'], ['Family', 'family']])}`;
  wireAnimShelf('anime-anim', animeTabRail, cartoonRail, familyRail);
  wireShelves();
  wireHero(heroes, 'Anime');
}
const viewAnimeGrid = (kind = 'trending') => {
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const conf = {
    trending: ['Trending Anime', 'What anime fans are watching now', p => tmdb('/discover/tv', { page: p, sort_by: 'popularity.desc', with_genres: 16, with_original_language: 'ja', 'vote_count.gte': 50 })],
    new: ['New Episodes This Week', 'Fresh anime episodes, just aired', p => tmdb('/discover/tv', { page: p, sort_by: 'popularity.desc', with_genres: 16, with_original_language: 'ja', 'air_date.gte': weekAgo, 'air_date.lte': today, 'vote_count.gte': 10 })],
    shonen: ['Action & Shonen', 'Big battles, bigger heart', p => tmdb('/discover/tv', { page: p, sort_by: 'popularity.desc', with_genres: '16,10759', with_original_language: 'ja', 'vote_count.gte': 50 })],
    movies: ['Anime Movies', 'Feature-length anime cinema', p => tmdb('/discover/movie', { page: p, sort_by: 'popularity.desc', with_genres: 16, with_original_language: 'ja', 'vote_count.gte': 50 })],
    greats: ['All-Time Great Anime', 'The highest-rated anime ever', p => tmdb('/discover/tv', { page: p, sort_by: 'vote_average.desc', with_genres: 16, with_original_language: 'ja', 'vote_count.gte': 300 })]
  }[kind] || null;
  if (!conf) return viewAnime();
  return gridPage({ heading: conf[0], lede: conf[1], minVotes: 0, fetcher: conf[2] });
};

/* ---------- K-Drama page (whole page, only Korean drama) ---------- */
async function viewKdrama() {
  setTitle('K-Drama');
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  app.innerHTML = loading;
  const base = { with_original_language: 'ko', with_origin_country: 'KR', without_genres: '10762,10763,10764,10766,10767' };
  /* TMDB TV has NO Romance genre — with_genres:18 is just Drama, which put
     Squid Game in "Romance". Romance = keyword 9840 + Drama, excluding
     Action & Adventure / Mystery / Crime so thrillers can't leak in. */
  const romanceQ = { ...base, sort_by: 'popularity.desc', with_genres: 18, with_keywords: 9840, without_genres: '10762,10763,10764,10766,10767,10759,9648,80', 'vote_count.gte': 50 };
  const [trending, romance, newWeek, thriller, comedy, greats] = await Promise.all([
    tmdbPages('/discover/tv', { ...base, sort_by: 'popularity.desc', 'vote_count.gte': 100 }, 3),
    tmdbPages('/discover/tv', romanceQ),
    tmdb('/discover/tv', { ...base, sort_by: 'popularity.desc', 'air_date.gte': new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10), 'air_date.lte': today, 'vote_count.gte': 5 }),
    tmdbPages('/discover/tv', { ...base, sort_by: 'popularity.desc', with_genres: '9648|80', 'vote_count.gte': 50 }),
    tmdbPages('/discover/tv', { ...base, sort_by: 'popularity.desc', with_genres: 35, 'vote_count.gte': 50 }),
    tmdb('/discover/tv', { ...base, sort_by: 'vote_average.desc', 'vote_count.gte': 300 })
  ]);
  const cont = getContinue().filter(m => m.original_language === 'ko');
  const contKeys = new Set(cont.map(keyOf));
  const watch = getWatchlist()
    .filter(m => m.original_language === 'ko' && !contKeys.has(keyOf(m)));
  const contShown = cont.length >= 3 ? cont : []; /* 1-2 cards = vast empty row; hide honestly */
  const claim = railClaimer([...contShown, ...watch]);
  const trendPool = curate(trending.results, 100, true);
  const top10Rail = claim(trendPool.filter(m => m.poster_path), 10);
  const trendRail = claim(trendPool);
  const romanceRail = claim(curate(romance.results, 50, true)
    .filter(m => (m.genre_ids || []).includes(18)
      && !(m.genre_ids || []).some(g => [10759, 9648, 80].includes(g))));
  const newRail = claim(curate(newWeek.results, 5));
  const thrillerRail = claim(curate(thriller.results, 50, true)
    .filter(m => (m.genre_ids || []).some(g => g === 9648 || g === 80)));
  const comedyRail = claim(curate(comedy.results, 50, true)
    .filter(m => (m.genre_ids || []).includes(35)));
  const greatRail = claim(curate(greats.results, 300, true, false, true));
  const heroes = curate(trending.results.filter(m => m.backdrop_path), 100, true).slice(0, 4);
  app.innerHTML = `
    <section class="hero" id="hero"></section>
    ${contShown.length ? shelf('Continue Watching', 'Pick up where you left off', contShown) : ''}
    ${top10Shelf(top10Rail, [], '#/kdrama/trending')}
    ${shelf('Trending K-Drama', 'Korean dramas the world is watching', trendRail, '#/kdrama/trending')}
    ${shelf('Romance & Melodrama', 'Love stories that stay with you', romanceRail, '#/kdrama/romance')}
    ${shelf('New This Week', 'Fresh episodes, just aired', newRail, '#/kdrama/new')}
    ${shelf('Thriller & Crime', 'Twists you will not see coming', thrillerRail, '#/kdrama/thriller')}
    ${shelf('Comedy & Feel-Good', 'Light, warm and funny', comedyRail, '#/kdrama/comedy')}
    ${watch.length ? shelf('My List', 'Saved by you', watch) : ''}
    ${shelf('All-Time Greats', 'The highest-rated K-dramas ever', greatRail, '#/kdrama/greats')}
    ${genreChips([['Drama', 'drama'], ['Romance', 'romance'], ['Comedy', 'comedy'], ['Crime', 'crime'], ['Mystery', 'mystery'], ['Action', 'action'], ['Family', 'family']])}`;
  wireShelves();
  wireHero(heroes, 'K-Drama');
}
const viewKdramaGrid = (kind = 'trending') => {
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const base = { with_original_language: 'ko', with_origin_country: 'KR', without_genres: '10762,10763,10764,10766,10767' };
  const conf = {
    trending: ['Trending K-Drama', 'Korean dramas the world is watching', p => tmdb('/discover/tv', { ...base, page: p, sort_by: 'popularity.desc', 'vote_count.gte': 50 })],
    romance: ['Romance & Melodrama', 'Love stories that stay with you', p => tmdb('/discover/tv', { ...base, page: p, sort_by: 'popularity.desc', with_genres: 18, with_keywords: 9840, without_genres: '10762,10763,10764,10766,10767,10759,9648,80', 'vote_count.gte': 50 })],
    new: ['New K-Drama This Week', 'Fresh episodes, just aired', p => tmdb('/discover/tv', { ...base, page: p, sort_by: 'popularity.desc', 'air_date.gte': weekAgo, 'air_date.lte': today, 'vote_count.gte': 10 })],
    thriller: ['Thriller & Crime K-Drama', 'Twists you will not see coming', p => tmdb('/discover/tv', { ...base, page: p, sort_by: 'popularity.desc', with_genres: '9648|80', 'vote_count.gte': 30 })],
    comedy: ['Comedy & Feel-Good K-Drama', 'Light, warm and funny', p => tmdb('/discover/tv', { ...base, page: p, sort_by: 'popularity.desc', with_genres: 35, 'vote_count.gte': 30 })],
    greats: ['All-Time Great K-Drama', 'The highest-rated K-dramas ever', p => tmdb('/discover/tv', { ...base, page: p, sort_by: 'vote_average.desc', 'vote_count.gte': 200 })]
  }[kind] || null;
  if (!conf) return viewKdrama();
  return gridPage({ heading: conf[0], lede: conf[1], minVotes: 0, fetcher: conf[2] });
};


/* ---------- Moroccan / Hindi pages (whole pages, like Anime/K-Drama) ----------
   Moroccan = origin MA in Arabic/French (origin alone leaks foreign
   shoots filmed in Morocco; vote counts are sparse, so curation keeps
   real posters + established titles without a vote floor).
   Hindi = original language hi + origin IN, with a vote floor so
   soap filler never leads. No descriptions, title-only headings. */
const REGIONS = {
  moroccan: { label: 'Moroccan', langs: ['ar', 'fr'], country: 'MA', movieVotes: 0, tvVotes: 0, greatVotes: 20, heroVotes: 35, heroAvg: 6.5 },
  hindi: { label: 'Hindi', langs: ['hi'], country: 'IN', movieVotes: 50, tvVotes: 20, greatVotes: 100, heroVotes: 100, heroAvg: 7.2 }
};
function regionCurate(items, kind, byRating = false) {
  const cfg = REGIONS[kind];
  const seen = new Set(), seenTitle = new Set();
  return (items || []).filter(m => {
    if (m && ADULT_TITLE.test(titleOf(m))) return false;
    /* Near-duplicate sequels (Dhurandhar / Dhurandhar: The Revenge)
       must not both occupy a rail. */
    const base = normSearch(titleOf(m)).replace(/\b(the revenge|the return|returns|part \d+|chapter \d+)\b/g, '').replace(/\s+/g, ' ').trim() || normSearch(m.original_title||m.original_name||'');
    if (base && seenTitle.has(base)) return false;
    if (base) seenTitle.add(base);
    /* French-language co-productions filmed in Morocco leaked into
       Moroccan rails (Survivre/C.R.A.Z.Y.); require real audience. */
    /* Strict Moroccan (retest): Egyptian/Lebanese/Syrian/French/Canadian
       contamination entered via Arabic language + person credits.
       Require MA origin when TMDB states origin; French co-productions
       need a real audience AND MA origin; known foreign titles out. */
    if (kind === 'moroccan') {
      const oc = m.origin_country || [];
      if (oc.length && !oc.includes('MA')) return false;
      if (m.original_language === 'fr' && ((m.vote_count || 0) < 40 || !oc.includes('MA'))) return false;
      if (!['ar','fr'].includes(m.original_language)) return false;
      if (/رامز|فيفي عبده|الهيبة|ملوك الطوائف|ربيع قرطبة|صقر قريش|des hommes et des dieux|c\.r\.a\.z\.y|solomon/i.test(titleOf(m)+' '+(m.original_title||m.original_name||''))) return false;
    }
    /* Dated + established only: a missing/future date must never lead
       a Moroccan/Hindi rail or hero (Survive 2026 in Mohamed's test). */
    const date = m && (m.release_date || m.first_air_date || '');
    if (!m || m.adult || !m.poster_path || !date || date > ESTABLISHED) return false;
    const k = keyOf(m); if (seen.has(k)) return false; seen.add(k);
    const min = typeOf(m) === 'tv' ? cfg.tvVotes : cfg.movieVotes;
    if ((m.vote_count || 0) < min) return false;
    if ((m.genre_ids || []).some(g => JUNK_GENRES.has(g))) return false;
    return true;
  }).sort((x, y) => byRating
    ? (y.vote_average || 0) - (x.vote_average || 0) || (y.vote_count || 0) - (x.vote_count || 0)
    /* TMDB popularity alone crowns 2-vote Moroccan series over real
       films — weight by audience size so known titles lead. */
    : (y.popularity || 0) * Math.log10((y.vote_count || 0) + 2)
      - (x.popularity || 0) * Math.log10((x.vote_count || 0) + 2));
}

/* ---------- Moroccan local catalogue: person search + Darija aliases ----------
   TMDB spells Farkous "Ferkous" and Bnat Lalla Mannana only in Arabic,
   so Latin/Darija queries found nothing. Aliases resolve to the real
   TMDB person/title; person filmography comes from combined credits. */
const normSearch = q => String(q||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\u064b-\u0652\u0640]/g,'').replace(/[إأآا]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/ؤ/g,'و').replace(/ئ/g,'ي').replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim();
const SEARCH_ALIASES = [
  [/farkous|ferkous|فركوس/, ['Abdellah Ferkous','عبد الله فركوس']],
  [/said naciri|saïd naciri|سعيد الناصري|الناصري/, ['Saïd Naciri']],
  [/bnat lalla|banat lalla|bnate lalla|lalla mannana|lalla manana|lalla mennana|بنات لال[ةه]|لال[ةه] منان[ةه]|بنات لاله/, ['بنات لالة منانة']],
  [/weld mo|ould mo|weld mou|ولد مو/, ["His Mother's Son",'ولد مو']],
  [/lalla fatima|لالة فاطمة/, ['Lalla Fatima']],
  [/kabour|كبور/, ['Kabour and Lahbib']],
  [/salamat abou|salamat abu|سلامات/, ['Salamat Abu Al Banat']],
  [/dar nsa|dar nssa|دار النساء|دار نسا/, ['دار النساء','Dar Nsa']],
  [/dangal|دنجل|دانغال/, ['Dangal']]
];
const searchAliases = q => { const n=normSearch(q); const out=[]; const raw=String(q||'');
  for (const [re,vals] of SEARCH_ALIASES) if (re.test(n)||re.test(String(q||''))) out.push(...vals);
  return [...new Set(out)]; };
function creditCurate(items, moroccanOnly=false) {
  const seen=new Set();
  return (items||[]).filter(m=>{
    const date=m&&(m.release_date||m.first_air_date||'');
    if(!m||m.adult||ADULT_TITLE.test(titleOf(m))||!m.poster_path||!date||date>ESTABLISHED) return false;
    if(moroccanOnly){ const oc=m.origin_country||[];
      if(oc.length && !oc.includes('MA')) return false;
      if(!['ar','fr'].includes(m.original_language)) return false;
      if(m.original_language==='fr' && !oc.includes('MA')) return false;
      if(/رامز|فيفي عبده|الهيبة|ملوك الطوائف|ربيع قرطبة|صقر قريش|des hommes et des dieux|c\.r\.a\.z\.y|solomon/i.test(titleOf(m)+' '+(m.original_title||m.original_name||''))) return false; }
    const k=keyOf(m); if(seen.has(k)) return false; seen.add(k);
    if((m.genre_ids||[]).some(g=>JUNK_GENRES.has(g))) return false;
    return true;
  }).sort((a,b)=>((b.popularity||0)*Math.log10((b.vote_count||0)+2))-((a.popularity||0)*Math.log10((a.vote_count||0)+2)));
}
/* Local Stars: Moroccan popular/comedy actors like Said Naciri and
   Farkous (Mohamed: not only those two — similar local actors too).
   Every id verified on TMDB with poster-dated credits 2027-01-02;
   Hanane El Fadili has no TMDB person, so she is not listed. */
const LOCAL_STARS = [
  {name:'Said Naciri', tmdb:'Saïd Naciri', id:1362852, ar:'سعيد الناصري', row:true},
  {name:'Abdellah Farkous', tmdb:'Abdellah Ferkous', id:1787470, ar:'عبد الله فركوس', row:true},
  {name:'Hassan El Fad', id:1587496, ar:'حسن الفد', row:true},
  {name:'Aziz Dadas', id:1389578, ar:'عزيز داداس', row:true},
  {name:'Rachid El Ouali', id:1050865, ar:'رشيد الوالي', row:true},
  {name:'Aziz Hattab', id:1469760, ar:'عزيز حطاب', row:true},
  {name:'Dounia Boutazout', id:3251585, ar:'دنيا بوطازوت', row:true},
  {name:'Mohamed El Jem', id:2088853, ar:'محمد الجم', row:true},
  {name:'Rafik Boubker', id:592849, ar:'رفيق بوبكر'},
  {name:'Omar Lotfi', id:568719, ar:'عمر لطفي'},
  {name:'Driss Roukhe', id:122306, ar:'إدريس الروخ'},
  {name:'Said Bey', id:583919, ar:'سعيد باي'},
  {name:'Fatima Zahra Bennacer', id:1922210, ar:'فاطمة الزهراء بناصر'},
  {name:'Saadia Ladib', id:1554472, ar:'سعدية لديب'},
  {name:'Mouna Fettou', id:28786, ar:'منى فتو'},
  {name:'Abdellah Didane', id:28785, ar:'عبد الله ديدان'},
  {name:'Nadia Niazi', id:1204268, ar:'نادية النيازي'},
  {name:'Mohamed Khouyi', id:1876104, ar:'محمد الخيي'},
  {name:'Tarik Boukhari', id:3249518, ar:'طارق البخاري'},
  {name:'Ibtissam Laaroussi', id:1918646, ar:'ابتسام العروسي'},
  {name:'Bouchra Ahrich', id:3996651, ar:'بشرى أهريش'},
  {name:'Yassine Ahjam', id:3633017, ar:'ياسين أحجام'},
  {name:'Amine Ennaji', id:1178745, ar:'أمين الناجي'},
  {name:'Abdelkader Moutaa', id:1310370, ar:'عبد القادر مطاع'}
];
for (const st of LOCAL_STARS) SEARCH_ALIASES.push([new RegExp(normSearch(st.name).replace(/ /g,'\\s+')+'|'+st.ar), [st.tmdb||st.name]]);
const localStarsShelf = () => `<section class="section"><div class="section-head"><div><h2>نجوم محليون</h2></div></div>
  <div class="mood-chips">${LOCAL_STARS.map(st=>`<a class="mood-chip" href="#/search/${encodeURIComponent(st.name)}">${esc(st.ar||st.name)}</a>`).join('')}</div></section>`;
async function personById(id, language) {
  const c=await tmdb(`/person/${id}/combined_credits`, language?{language}:{}).catch(()=>({cast:[],crew:[]}));
  return creditCurate([...(c.cast||[]),...(c.crew||[])].map(m=>({...m,media_type:m.media_type||(m.title?'movie':'tv')})), language==='ar');
}
async function personFilmography(queries, fallbackId, language) {
  let person=null;
  for (const q of queries) {
    const d=await tmdb('/search/person',{query:q}).catch(()=>({results:[]}));
    const hit=(d.results||[]).filter(x=>x.known_for_department==='Acting'||x.known_for_department==='Directing')
      .sort((a,b)=>(b.popularity||0)-(a.popularity||0))[0] || (d.results||[])[0];
    if (hit) { person=hit; break; }
  }
  const id=(person&&person.id)||fallbackId;
  if(!id) return {person:null,films:[]};
  const c=await tmdb(`/person/${id}/combined_credits`, language?{language}:{}).catch(()=>({cast:[],crew:[]}));
  const films=creditCurate([...(c.cast||[]),...(c.crew||[])].map(m=>({...m,media_type:m.media_type||(m.title?'movie':'tv')})), language==='ar');
  return {person:person||{id},films};
}
/* Official local TV sources only (verified ownership): Forja is SNRT's
   VOD for Al Aoula + 2M productions; 2MTV is 2M's official YouTube;
   Said Naciri posts his own full films free on his official channel.
   Links out only — no pirated uploads, no embedded copies. */
const LOCAL_TV_LINKS = [
  {name:'فرجة — SNRT', sub:'مسلسلات وأفلام الأولى و2M', url:'https://www.forja.ma/'},
  {name:'2M الرسمية', sub:'2MTV على يوتيوب', url:'https://www.youtube.com/@2mtv'},
  {name:'SNRT مباشر', sub:'الأولى مباشرة', url:'https://snrtlive.ma/'},
  {name:'سعيد الناصري الرسمية', sub:'أفلام كاملة مجاناً على يوتيوب', url:'https://www.youtube.com/@said_naciri'}
];
const localTvShelf = () => `<section class="section"><div class="section-head"><div><h2>تلفزة محلية — رسمية</h2></div></div>
  <div class="mood-chips">${LOCAL_TV_LINKS.map(l=>`<a class="mood-chip" href="${l.url}" target="_blank" rel="noopener">${esc(l.name)} · ${esc(l.sub)} ↗</a>`).join('')}</div></section>`;

async function regionPool(kind, type, params = {}, pages = 3) {
  const cfg = REGIONS[kind];
  const min = type === 'tv' ? cfg.tvVotes : cfg.movieVotes;
  const sets = await Promise.all(cfg.langs.map(lang =>
    tmdbPages(`/discover/${type}`, {
      ...(kind==='moroccan'?{language:'ar'}:{}),
      sort_by: 'popularity.desc', with_origin_country: cfg.country,
      with_original_language: lang,
      ...(min ? { 'vote_count.gte': min } : {}),
      ...(type === 'tv' ? { without_genres: '10762,10763,10764,10766,10767' } : {}),
      ...params
    }, pages).catch(() => ({ results: [] }))));
  return { results: sets.flatMap(s => (s.results || []).map(m => ({ ...m, media_type: type }))) };
}
async function regionPageFetch(kind, type, page, params = {}) {
  const cfg = REGIONS[kind];
  const min = type === 'tv' ? cfg.tvVotes : cfg.movieVotes;
  const sets = await Promise.all(cfg.langs.map(lang =>
    tmdb(`/discover/${type}`, {
      ...(kind==='moroccan'?{language:'ar'}:{}),
      page, sort_by: 'popularity.desc', with_origin_country: cfg.country,
      with_original_language: lang,
      ...(min ? { 'vote_count.gte': min } : {}),
      ...(type === 'tv' ? { without_genres: '10762,10763,10764,10766,10767' } : {}),
      ...params
    }).catch(() => ({ results: [], total_pages: 1 }))));
  return {
    results: regionCurate(sets.flatMap(s => (s.results || []).map(m => ({ ...m, media_type: type }))), kind),
    total_pages: Math.max(...sets.map(s => s.total_pages || 1))
  };
}
async function viewRegion(kind) {
  const cfg = REGIONS[kind];
  setTitle(cfg.label);
  app.innerHTML = loading;
  const isMA = kind === 'moroccan';
  const [movies, series, said, farkous, comedyM, comedyS, tv2m, tvAoula, starRows] = await Promise.all([
    regionPool(kind, 'movie', {}, 3),
    regionPool(kind, 'tv', {}, 3),
    isMA ? personFilmography(['Saïd Naciri','Said Naciri'], 1362852, 'ar').catch(()=>({films:[]})) : {films:[]},
    isMA ? personFilmography(['Abdellah Ferkous','عبد الله فركوس'], 1787470, 'ar').catch(()=>({films:[]})) : {films:[]},
    isMA ? regionPool(kind, 'movie', { with_genres: '35' }, 2) : {results:[]},
    isMA ? regionPool(kind, 'tv', { with_genres: '35' }, 2) : {results:[]},
    /* 2M (network 3215) + Al Aoula (network 5305): real local TV
       catalogue on TMDB — Bnat Lalla Mannana, Lalla Fatima, Kabour… */
    isMA ? tmdbPages('/discover/tv', { with_networks: '3215', language:'ar', sort_by: 'popularity.desc' }, 2).catch(()=>({results:[]})) : {results:[]},
    isMA ? tmdbPages('/discover/tv', { with_networks: '5305', language:'ar', sort_by: 'popularity.desc' }, 2).catch(()=>({results:[]})) : {results:[]},
    isMA ? Promise.all(LOCAL_STARS.filter(st=>st.row&&st.id!==1362852&&st.id!==1787470)
      .map(async st=>({name:st.ar||st.name, films:(await personById(st.id,'ar').catch(()=>[])).slice(0,14)}))) : []
  ]);
  const moviePool = regionCurate(movies.results, kind);
  const seriesPool = regionCurate(series.results, kind);
  const mixed = regionCurate([...movies.results, ...series.results], kind);
  const cont = getContinue().filter(m => cfg.langs.includes(m.original_language));
  const contKeys = new Set(cont.map(keyOf));
  const watch = getWatchlist()
    .filter(m => cfg.langs.includes(m.original_language) && !contKeys.has(keyOf(m)));
  const contShown = cont.length >= 3 ? cont : [];
  const claim = railClaimer([...contShown, ...watch]);
  const top10Rail = claim(mixed.filter(m => m.poster_path), 10);
  const filmRail = claim(moviePool);
  const seriesRail = claim(seriesPool);
  const dramaRail = claim(mixed.filter(m => (m.genre_ids || []).includes(18) && !(m.genre_ids || []).includes(35)));
  const comedyRail = claim(mixed.filter(m => (m.genre_ids || []).includes(35) && !(m.genre_ids || []).some(g => [53, 80, 27].includes(g))));
  const localRail = isMA ? claim(regionCurate([...comedyM.results, ...comedyS.results], kind)) : [];
  const tv2mRail = isMA ? creditCurate(tv2m.results.map(m=>({...m,media_type:'tv'})),true).slice(0,14) : [];
  const tvAoulaRail = isMA ? creditCurate(tvAoula.results.map(m=>({...m,media_type:'tv'})),true).slice(0,14) : [];
  const saidRail = isMA ? (said.films||[]).slice(0,14) : [];
  const farkousRail = isMA ? (farkous.films||[]).slice(0,14) : [];
  const greatRail = claim(regionCurate(mixed, kind, true)
    .filter(m => (m.vote_count || 0) >= cfg.greatVotes && (m.vote_average || 0) > 0));
  /* Hero = known quality only, never raw-vote leaders: Survive
     (5.8, foreign co-production) and C.I.D. (1998 soap, 5.4) led by
     votes/popularity in Mohamed's Chrome test. Rating + audience
     floors per region, quality score, films slightly favoured. */
  const heroScore = m => Math.log10((m.vote_count || 0) + 2)
    * Math.pow(m.vote_average || 0, 2) * (typeOf(m) === 'movie' ? 1.15 : 1);
  const heroPool = mixed.filter(m => m.backdrop_path && m.overview
      && (m.vote_average || 0) >= cfg.heroAvg && (m.vote_count || 0) >= cfg.heroVotes)
    .sort((x, y) => heroScore(y) - heroScore(x));
  const heroes = (heroPool.length ? heroPool
    : mixed.filter(m => m.backdrop_path && m.overview
        && (m.vote_average || 0) >= 6.5)
        .sort((x, y) => heroScore(y) - heroScore(x))).slice(0, 4);
  /* Moroccan page is Arabic (Mohamed): headings/labels Arabic RTL,
     TMDB language=ar titles/overviews; navbar keeps site language. */
  const L = isMA ? {cont:'أكمل المشاهدة', top10:'أفضل 10 اليوم', films:'أفلام مغربية', series:'مسلسلات مغربية',
    local:'شعبي / كوميديا دارجة', tv2m:'مسلسلات 2M', tvAoula:'مسلسلات الأولى',
    said:'أفلام سعيد الناصري', farkous:'أفلام عبد الله فركوس', star:n=>`أفلام ومسلسلات ${n}`,
    drama:'دراما', comedy:'كوميديا', mylist:'قائمتي', greats:'أفضل الأعمال على الإطلاق',
    browse:'تصفح', bFilms:'أفلام', bSeries:'مسلسلات', bTrend:'الأكثر رواجاً', bGreats:'الأفضل', hero:'مغربي'}
    : {cont:'Continue Watching', top10:'Top 10 Today', films:`${cfg.label} Films`, series:`${cfg.label} Series`,
    drama:'Drama', comedy:'Comedy', mylist:'My List', greats:'All-Time Greats',
    browse:'Browse', bFilms:'Films', bSeries:'Series', bTrend:'Trending', bGreats:'All-Time Greats', hero:cfg.label};
  app.innerHTML = `${isMA?'<div dir="rtl" lang="ar" class="region-ar">':''}
    <section class="hero" id="hero"></section>
    ${contShown.length ? shelf(L.cont, '', contShown) : ''}
    ${top10Shelf(top10Rail, [], `#/${kind}/trending`, L.top10)}
    ${shelf(L.films, '', filmRail, `#/${kind}/films`)}
    ${shelf(L.series, '', seriesRail, `#/${kind}/series`)}
    ${isMA ? shelf(L.local, '', localRail) : ''}
    ${isMA ? shelf(L.tv2m, '', tv2mRail) : ''}
    ${isMA ? shelf(L.tvAoula, '', tvAoulaRail) : ''}
    ${isMA ? shelf(L.said, '', saidRail) : ''}
    ${isMA ? shelf(L.farkous, '', farkousRail) : ''}
    ${isMA ? (starRows||[]).filter(r=>r.films.length).map(r=>shelf(L.star(r.name), '', r.films)).join('') : ''}
    ${isMA ? localStarsShelf() : ''}
    ${isMA ? localTvShelf() : ''}
    ${shelf(L.drama, '', dramaRail)}
    ${shelf(L.comedy, '', comedyRail)}
    ${watch.length ? shelf(L.mylist, '', watch) : ''}
    ${shelf(L.greats, '', greatRail, `#/${kind}/greats`)}
    <section class="section mood"><div class="section-head"><div><h2>${L.browse}</h2></div></div>
      <div class="mood-chips">
        <a class="mood-chip" href="#/${kind}/films">${L.bFilms}</a>
        <a class="mood-chip" href="#/${kind}/series">${L.bSeries}</a>
        <a class="mood-chip" href="#/${kind}/trending">${L.bTrend}</a>
        <a class="mood-chip" href="#/${kind}/greats">${L.bGreats}</a>
      </div></section>${isMA?'</div>':''}`;
  wireShelves();
  wireHero(heroes, L.hero, isMA);
}
const viewRegionGrid = (kind, grid = 'trending') => {
  const cfg = REGIONS[kind];
  const ar = kind==='moroccan';
  const conf = {
    films: [ar?'أفلام مغربية':`${cfg.label} Films`, p => regionPageFetch(kind, 'movie', p)],
    series: [ar?'مسلسلات مغربية':`${cfg.label} Series`, p => regionPageFetch(kind, 'tv', p)],
    trending: [ar?'الأكثر رواجاً — مغربي':`Trending ${cfg.label}`, async p => {
      const [m, s] = await Promise.all([regionPageFetch(kind, 'movie', p), regionPageFetch(kind, 'tv', p)]);
      return { results: regionCurate([...m.results, ...s.results], kind),
               total_pages: Math.max(m.total_pages, s.total_pages) };
    }],
    greats: [ar?'أفضل الأعمال المغربية':`All-Time Great ${cfg.label}`, async p => {
      const [m, s] = await Promise.all([
        regionPageFetch(kind, 'movie', p, { sort_by: 'vote_average.desc', 'vote_count.gte': cfg.greatVotes }),
        regionPageFetch(kind, 'tv', p, { sort_by: 'vote_average.desc', 'vote_count.gte': cfg.greatVotes })]);
      return { results: regionCurate([...m.results, ...s.results], kind, true)
                 .filter(x => (x.vote_average || 0) > 0),
               total_pages: Math.max(m.total_pages, s.total_pages) };
    }]
  }[grid] || null;
  if (!conf) return viewRegion(kind);
  return gridPage({ heading: conf[0], lede: '', minVotes: 0, fetcher: conf[1] });
};

/* ---------- Browse grids (movies / series / categories / studio / search) ---------- */
async function gridPage({ heading, lede, fetcher, chips, minVotes = 0, headerHtml = '', onReady, eyebrow = '' }) {
  setTitle(heading);
  const headWords = heading.trim().split(/\s+/);
  const headHtml = headWords.length > 1 ? `${esc(headWords.slice(0,-1).join(' '))} <em>${esc(headWords.at(-1))}</em>` : esc(heading);
  app.innerHTML = `<div class="page">${headerHtml || `${eyebrow ? `<p class="page-eyebrow">✦ ${esc(eyebrow)}</p>` : ''}<h1>${headHtml}</h1>`}
    ${chips || ''}<div class="grid" id="grid">${skelPosters(12)}</div>
    <p class="notice" id="grid-error" hidden style="margin-top:18px"></p>
    <button class="btn btn-glass load-more" id="more" hidden>Load More</button></div>`;
  let page = 0, total = 1, busy = false, token = 0; const seenIds = new Set();
  /* Complete rows only: leftover titles are held in reserve for Load More
     instead of stranding an orphan card on the last row (sort/filter
     counts rarely divide by the column count). Exhausted catalogues
     render their true final partial row. */
  let pending = [], renderedItems = [], exhausted = false;
  const grid = document.getElementById('grid'), more = document.getElementById('more'), errBox = document.getElementById('grid-error');
  const gridCols = () => Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length);
  const flushGrid = () => {
    const cols = gridCols();
    let n = exhausted ? pending.length
      : Math.floor((renderedItems.length + pending.length) / cols) * cols - renderedItems.length;
    if (n <= 0) return;
    const batch = pending.splice(0, n);
    renderedItems.push(...batch);
    grid.insertAdjacentHTML('beforeend', batch.map(m => landscapeCard(m)).join(''));
  };
  let rebalanceT = 0;
  const rebalance = () => { /* column count changed: never leave an orphan */
    if (!grid.isConnected || exhausted || busy) return;
    const cols = gridCols();
    while (renderedItems.length > cols && renderedItems.length % cols !== 0) {
      pending.unshift(renderedItems.pop());
      grid.lastElementChild?.remove();
    }
    flushGrid();
    more.hidden = exhausted && !pending.length;
  };
  addEventListener('resize', () => { clearTimeout(rebalanceT); rebalanceT = setTimeout(rebalance, 180); }, { passive: true });
  const load = async (reset = false) => {
    if (busy) return;
    busy = true; const my = ++token;
    const nextPage = reset ? 1 : page + 1;
    more.disabled = true; more.textContent = 'Loading…'; errBox.hidden = true;
    let skels = null;
    if (!reset && page > 0) {  // reserve space so the button/footer don't jump
      skels = document.createElement('div');
      skels.style.display = 'contents';
      skels.innerHTML = skelPosters(6);
      grid.appendChild(skels);
    }
    try {
      const data = await fetcher(nextPage);
      if (my !== token) return;
      total = data.total_pages || 1;
      let items = minVotes ? curate(data.results.filter(m => m.poster_path), minVotes) : data.results.filter(m => m.poster_path);
      items = items.filter(m => { const k = typeOf(m) + ':' + m.id; if (seenIds.has(k)) return false; seenIds.add(k); return true; });
      if (reset || page === 0) { grid.innerHTML = ''; pending = []; renderedItems = []; }
      if (skels) skels.remove();
      page = nextPage;
      exhausted = page >= total;
      pending.push(...items);
      flushGrid();  // append only: existing cards/images untouched
      if (page < total && page < 12 && (renderedItems.length === 0 || (items.length < 8 && renderedItems.length < gridCols() * 2))) {
        busy = false; await load(false); return;
      }
      if (!renderedItems.length && !pending.length) grid.innerHTML = '<p class="notice">Nothing found.</p>';
      more.hidden = exhausted && !pending.length;
    } catch (e) {
      if (skels) skels.remove();
      errBox.textContent = 'Could not load more — ' + e.message + '. Try again.';
      errBox.hidden = false; more.hidden = false;
    } finally {
      busy = false; more.disabled = false; more.textContent = 'Load More';
    }
  };
  more.onclick = () => load(false);
  const ctl = { reload: () => { page = 0; seenIds.clear(); pending = []; renderedItems = []; exhausted = false; grid.innerHTML = skelPosters(12); return load(true); } };
  if (onReady) onReady(ctl);
  await load(true);
  return ctl;
}
const BROWSE_GENRES = {
  movie: [[0,'All'],[28,'Action'],[878,'Sci-Fi'],[18,'Drama'],[35,'Comedy'],[27,'Horror'],[53,'Thriller'],[10749,'Romance'],[16,'Animation']],
  tv: [[0,'All'],[10759,'Action'],[10765,'Sci-Fi'],[18,'Drama'],[35,'Comedy'],[80,'Crime'],[9648,'Mystery'],[16,'Animation']]
};
function viewBrowse(type) {
  const isMovie = type === 'movie';
  const state = { genre: 0, year: '', rating: '', sort: 'popularity.desc' };
  const toolbar = `<div class="browse-bar" role="group" aria-label="Filter and sort">
    <span class="browse-label">Genre</span>
    ${BROWSE_GENRES[type].map(([id,name]) => `<button class="chip-btn${id===0?' active':''}" data-bgenre="${id}" aria-pressed="${id===0}">${name}</button>`).join('')}
    ${hoverSelect({ attrs: 'data-byear', btnCls: 'browse-select', label: 'Year', value: '', options: [['', 'Year'], ...[2026,2025,2024,2023,2022,2021,2020].map(y => [String(y), String(y)])] })}
    ${hoverSelect({ attrs: 'data-brating', btnCls: 'browse-select', label: 'Minimum rating', value: '', options: [['', '★ Any'], ['7', '★ 7.0+'], ['7.5', '★ 7.5+'], ['8', '★ 8.0+']] })}
    ${hoverSelect({ attrs: 'data-bsort', btnCls: 'browse-select browse-sort', label: 'Sort by', value: 'popularity.desc', options: [['popularity.desc', 'Sort: Most popular'], ['vote_average.desc', 'Sort: Highest rated'], [(isMovie ? 'primary_release_date' : 'first_air_date') + '.desc', 'Sort: Newest'], [(isMovie ? 'original_title' : 'name') + '.asc', 'Sort: A–Z']] })}</div>`;
  return gridPage({
    heading: isMovie ? 'Popular Movies' : 'Popular Series', eyebrow: isMovie ? 'Cinema Library' : 'Series Library',
    lede: 'Filter by genre, year and rating — sort the way you like.',
    chips: toolbar, minVotes: 50,
    fetcher: p => tmdb(isMovie ? '/discover/movie' : '/discover/tv', {
      page: p, sort_by: state.sort,
      'vote_count.gte': state.sort === 'vote_average.desc' ? 500 : 200,
      ...(state.genre ? { with_genres: state.genre } : {}),
      ...(state.year ? { [isMovie ? 'primary_release_year' : 'first_air_date_year']: state.year } : {}),
      ...(state.rating ? { 'vote_average.gte': state.rating } : {}),
      ...(isMovie ? { without_genres: '99' } : { without_genres: '10762,10763,10764,10766,10767', 'first_air_date.gte': '2010-01-01' })
    }),
    onReady: ctl => {
      document.querySelectorAll('[data-bgenre]').forEach(b => b.onclick = () => {
        state.genre = +b.dataset.bgenre;
        document.querySelectorAll('[data-bgenre]').forEach(x => { x.classList.toggle('active', x===b); x.setAttribute('aria-pressed', String(x===b)); });
        ctl.reload();
      });
      const wire = (sel, key) => { const el = document.querySelector(sel); if (el) el._onPick = v => { state[key] = v; ctl.reload(); }; };
      wire('[data-byear]','year'); wire('[data-brating]','rating'); wire('[data-bsort]','sort');
    }
  });
}
const viewMovies = (kind = 'popular') => kind === 'top-rated'
  ? gridPage({ heading: 'Top Rated Movies', lede: 'The all-time greats, ranked by TMDB voters.', minVotes: 500,
      fetcher: p => tmdb('/movie/top_rated', { page: p }) })
  : viewBrowse('movie');
const viewSeries = () => viewBrowse('tv');
const viewTrending = () => gridPage({ heading: 'Trending Now', lede: 'What everyone is watching this week.', minVotes: 20,
  fetcher: p => p === 1 ? tmdb('/trending/all/week') : tmdb('/trending/all/week', { page: p }) });
const CATEGORY_ORDER = [28, 35, 18, 878, 53, 27, 10749, 16, 80, 12, 14, 9648, 10751, 36, 37, 99];
const genreSlug = id => GENRES[id].toLowerCase().replace(/[^a-z0-9]+/g, '-');
async function viewCategories(genreId, mediaParam) {
  const list = CATEGORY_ORDER.map(id => [String(id), GENRES[id]]);
  const bySlug = list.find(([id]) => genreSlug(+id) === String(genreId || '').toLowerCase());
  let genre = bySlug ? +bySlug[0] : (list.some(([id]) => +id === +genreId) ? +genreId : 28);
  let media = mediaParam === 'series' ? 'tv' : 'movie';
  /* TV genre ids differ: map movie genre -> closest TV genre (Romance has
     no TV genre, so it uses the romance keyword instead). */
  const TV_MAP = {28:10759,878:10765,53:9648,27:9648,10749:0,12:10759,14:10765,36:18,37:18,99:99};
  const chips = `<div class="cat-head">
    <div class="seg cat-toggle" role="group" aria-label="Movies or series">
      <button class="chip-btn${media==='movie'?' active':''}" data-catmedia="movie" aria-pressed="${media==='movie'}">Movies</button>
      <button class="chip-btn${media==='tv'?' active':''}" data-catmedia="tv" aria-pressed="${media==='tv'}">Series</button>
    </div>
</div>
    <div class="chips">${list.map(([id, name]) => `<button class="chip-btn${+id === genre ? ' active' : ''}" data-genre="${id}" aria-pressed="${+id === genre}">${name}</button>`).join('')}</div>`;
  const fetcher = p => {
    if (media === 'movie') return tmdb('/discover/movie', { page: p, with_genres: genre, sort_by: 'popularity.desc', 'vote_count.gte': 50 });
    const tvGenre = TV_MAP[genre] ?? genre;
    return tmdb('/discover/tv', { page: p, sort_by: 'popularity.desc', 'vote_count.gte': 50,
      ...(genre === 10749 ? { with_keywords: 9840, with_genres: 18 } : { with_genres: tvGenre }),
      without_genres: '10762,10763,10764,10766,10767' });
  };
  const paintHead = () => {
    const h1 = document.querySelector('.page h1'); if (h1) h1.textContent = 'Categories';
    setTitle(`${GENRES[genre]} ${media === 'tv' ? 'Series' : 'Movies'}`);
    setHashSilently('#/categories/' + genreSlug(genre) + (media === 'tv' ? '/series' : ''));
  };
  const ctl = await gridPage({ heading: 'Categories', lede: 'Movies and series, side by side — switch anytime.', chips, minVotes: 20, fetcher,
    onReady: () => paintHead() });
  document.querySelectorAll('[data-genre]').forEach(b => b.onclick = () => {
    genre = +b.dataset.genre;
    document.querySelectorAll('[data-genre]').forEach(x => { x.classList.toggle('active', x===b); x.setAttribute('aria-pressed', String(x===b)); });
    paintHead(); ctl.reload();
  });
  document.querySelectorAll('[data-catmedia]').forEach(b => b.onclick = () => {
    media = b.dataset.catmedia;
    document.querySelectorAll('[data-catmedia]').forEach(x => { x.classList.toggle('active', x===b); x.setAttribute('aria-pressed', String(x===b)); });
    paintHead(); ctl.reload();
  });
}
const viewStudio = (kind, id, name) => {
  const label = decodeURIComponent(name);
  const isNetwork = kind === 'network';
  const studio = STUDIOS.find(x => x.kind === kind && x.id === +id);
  return gridPage({
    heading: label,
    headerHtml: `<div class="studio-head">${studio ? `<span class="studio-head-logo"><img src="${studio.name==='Warner Bros.'?'warner-bros.svg':`${IMG}w300${studio.logo}`}" alt="${esc(label)}"></span>` : ''}<h1>${esc(label)}</h1><span class="pill">${isNetwork ? 'Series' : 'Movies'}</span></div>`,
    lede: isNetwork ? `Series streaming on ${label.replace(/\.$/,'')}.` : `Movies from ${label.replace(/\.$/,'')}.`,
    minVotes: 50,
    fetcher: p => isNetwork
      ? tmdb('/discover/tv', { page: p, with_networks: id, sort_by: 'popularity.desc', 'vote_count.gte': 100, without_genres: '10762,10763,10764,10766,10767' })
      : tmdb('/discover/movie', { page: p, with_companies: id, sort_by: 'popularity.desc', 'vote_count.gte': 50 })
  });
};
async function viewSearch(q = '') {
  setTitle(q ? `Search: ${q}` : 'Search');
  app.innerHTML = `<div class="page search-page"><p class="page-eyebrow">✦ Search Lumora</p><h1>Find Your <em>Next Story</em></h1>
    <div class="search-big"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="search-input" type="search" dir="auto" placeholder="Search titles..." value="${esc(q)}" aria-label="Search titles" autocomplete="off">
    <button id="search-clear" aria-label="Clear search" ${q ? '' : 'hidden'}>✕</button></div>
    <div class="search-panel" id="search-suggest" aria-label="Suggestions"></div>
    <div class="search-trending" id="search-trending"></div><div id="search-people"></div>
    <p class="notice" id="search-status"></p>
    <div class="grid" id="grid"></div></div>`;
  const input = document.getElementById('search-input'), grid = document.getElementById('grid'), suggest = document.getElementById('search-suggest'),
        status = document.getElementById('search-status'), navInput = document.getElementById('nav-search');
  if (navInput && navInput.value !== q) navInput.value = q;
  let timer, token = 0;
  const paintSuggest = (items, query) => {
    if (!suggest) return;
    const top = items.slice(0, 2);
    suggest.innerHTML = top.length ? top.map(m => `<a class="search-row" href="#/title/${typeOf(m)}/${m.id}">
      <span class="search-row-art">${(m.backdrop_path || m.poster_path) ? `<img loading="lazy" decoding="async" src="${IMG}w300${m.backdrop_path || m.poster_path}" alt="">` : ''}</span>
      <span class="search-row-text"><b>${esc(displayTitle(m))}</b><small>${typeOf(m) === 'tv' ? 'Series' : 'Movie'} · ${yearOf(m)}${ratingText(m)}</small></span>
      <span class="search-row-go">▶ Watch</span></a>`).join('')
      + (query ? `<button class="search-row search-row-query" data-suggest="${esc(query)}"><span class="search-row-art plain">⌕</span>
        <span class="search-row-text"><b>${esc(query.toLowerCase())}</b></span>
        <span class="search-row-go">Search</span></button>` : '') : '';
    suggest.querySelectorAll('[data-suggest]').forEach(b => b.onclick = () => {
      input.value = b.dataset.suggest;
      const ni = document.getElementById('nav-search'); if (ni) ni.value = b.dataset.suggest;
      run().catch(() => {});
    });
  };
  const paintTrending = titles => {
    const box = document.getElementById('search-trending');
    if (!box || !titles.length) return;
    box.innerHTML = `<span class="browse-label">Trending searches</span>` + titles.slice(0, 4).map(t =>
      `<button class="chip-btn" data-trend="${esc(t)}">${esc(t)}</button>`).join('');
    box.querySelectorAll('[data-trend]').forEach(b => b.onclick = () => {
      input.value = b.dataset.trend;
      const ni = document.getElementById('nav-search'); if (ni) ni.value = b.dataset.trend;
      run().catch(() => {});
    });
  };
  tmdb('/trending/all/week').then(d => paintTrending(
    curate(d.results.filter(m => m.poster_path && m.media_type !== 'person'), 20).map(m => displayTitle(m)))).catch(() => {});
  const clearBtn = document.getElementById('search-clear');
  if (clearBtn) clearBtn.onclick = () => { input.value = ''; const ni = document.getElementById('nav-search'); if (ni) ni.value = ''; input.focus(); run().catch(() => {}); };
  const run = async () => {
    const query = input.value.trim();
    const rtlQ = /[\u0600-\u06FF]/.test(query);
    input.dir = rtlQ ? 'rtl' : 'ltr'; input.style.textAlign = rtlQ ? 'right' : '';
    const navI = document.getElementById('nav-search'); if (navI) { navI.dir = rtlQ ? 'rtl' : 'ltr'; if (navI.value !== query) navI.value = query; }
    setTitle(query ? `Search: ${query}` : 'Search');
    const my = ++token;
    setHashSilently(query ? '#/search/' + encodeURIComponent(query) : '#/search', false);
    if (!query) {   // blank search shows trending, never an empty page
      status.textContent = 'Trending this week — or start typing to search.'; const pb=document.getElementById('search-people'); if(pb) pb.innerHTML='';
      grid.innerHTML = skelPosters(12);
      const data = await tmdb('/trending/all/week');
      if (my !== token) return;
      const trend = curate(data.results.filter(m => m.poster_path && m.media_type !== 'person'), 20);
      paintSuggest(trend, '');
      grid.innerHTML = trend.map(m => landscapeCard(m)).join('');
      return;
    }
    status.textContent = `Searching for “${query}”…`;
    const aliases = searchAliases(query);
    const isAr = /[\u0600-\u06FF]/.test(query);
    const langP = isAr ? { language: 'ar-SA' } : {};
    const [data, peopleData, ...aliasData] = await Promise.all([
      tmdb('/search/multi', { query, ...langP }).catch(()=>({results:[]})),
      tmdb('/search/person', { query, ...langP }).catch(()=>({results:[]})),
      ...(isAr ? [tmdb('/search/multi', { query }).catch(()=>({results:[]}))] : []),
      ...aliases.map(a => tmdb('/search/multi', { query: a, ...(/[\u0600-\u06FF]/.test(a)?{language:'ar-SA'}:{}) }).catch(()=>({results:[]}))),
      ...aliases.map(a => tmdb('/search/person', { query: a }).catch(()=>({results:[]})))
    ]);
    if (my !== token) return;   // a newer keystroke already won
    const extraTitles = isAr ? (aliasData.shift()?.results||[]) : [];
    const half = Math.ceil(aliasData.length/2);
    const aliasTitles = [...extraTitles, ...aliasData.slice(0,half).flatMap(d=>d.results||[])];
    const aliasPeople = aliasData.slice(half).flatMap(d=>d.results||[]);
    data.results = [...(data.results||[]), ...aliasTitles];
    const qn = normSearch(query);
    const score = m => { const t=normSearch(titleOf(m)+' '+(m.original_title||m.original_name||''));
      const words=qn.split(/\s+/).filter(Boolean);
      if(t===qn) return 1000; if(t.startsWith(qn)) return 800; if(t.includes(qn)) return 600;
      const hit=words.filter(w=>t.includes(w)).length; return hit? hit/words.length*400 : 0; };
    const seenT=new Set();
    const items = data.results.filter(m => m.poster_path && m.media_type !== 'person' && (score(m)>0 || aliases.length))
      .filter(m=>{const k=keyOf(m); if(seenT.has(k)) return false; seenT.add(k); return true;})
      .sort((a, b) => score(b)-score(a) || (b.popularity || 0) - (a.popularity || 0));
    /* Person results: Said Naciri / Farkous etc. show their films. */
    let peopleFilms = 0;
    const peopleBox = document.getElementById('search-people');
    if (peopleBox) {
      const cand=[...(peopleData.results||[]),...aliasPeople,...(data.results||[]).filter(m=>m.media_type==='person')];
      const seenP=new Set(); const people=cand.filter(x=>{const k=normSearch(x&&x.name);return x&&(x.popularity||0)>=0.05&&!seenP.has(x.id)&&!seenP.has(k)&&seenP.add(x.id)&&seenP.add(k)}).slice(0,2);
      const withFilms=await Promise.all(people.map(async person=>{
        const c=await tmdb(`/person/${person.id}/combined_credits`).catch(()=>({cast:[],crew:[]}));
        return {person, films:creditCurate([...(c.cast||[]),...(c.crew||[])].map(m=>({...m,media_type:m.media_type||(m.title?'movie':'tv')}))).slice(0,14)};
      }));
      if (my !== token) return;
      peopleBox.innerHTML=withFilms.filter(x=>x.films.length).map(x=>shelf(`${x.person.name} Films`,'',x.films)).join('');
      peopleFilms=withFilms.reduce((n,x)=>n+x.films.length,0);
      if (peopleBox.innerHTML) wireShelves(peopleBox);
    }
    /* Typo fuzzy (retest: "spiderman brand new dy" found nothing):
       if exact search is empty, retry with each long word shortened
       to a prefix and score by word overlap. */
    let finalItems = items;
    if (!finalItems.length) {
      const words = query.split(/\s+/).filter(Boolean);
      const variants = [...new Set([
        words.map(w => w.length > 3 ? w.slice(0, -1) : w).join(' '),
        words.slice(0, -1).join(' '),
        words.map(w => w.replace(/man$/i,'-Man')).join(' ')
      ])].filter(v => v && normSearch(v) !== normSearch(query));
      for (const v of variants) {
        const d = await tmdb('/search/multi', { query: v }).catch(()=>({results:[]}));
        if (my !== token) return;
        const seen2 = new Set();
        finalItems = (d.results||[]).filter(m => m.poster_path && m.media_type !== 'person')
          .filter(m=>{const k=keyOf(m); if(seen2.has(k)) return false; seen2.add(k); return true;})
          .sort((a,b)=>(b.popularity||0)-(a.popularity||0)).slice(0,20);
        if (finalItems.length) { status.textContent = `Showing results for “${v}”`; break; }
      }
    }
    paintSuggest(finalItems, query);
    if (!finalItems.length || !status.textContent.startsWith('Showing')) status.textContent = '';
    const cb = document.getElementById('search-clear'); if (cb) cb.hidden = !query;
    /* A person shelf IS a result: never print "No results" under it
       (Farkous / Said Naciri in Mohamed's Chrome test). */
    grid.innerHTML = finalItems.length ? finalItems.map(m => landscapeCard(m)).join('')
      : peopleFilms ? ''
      : `<p class="notice">No results for “${esc(query)}”. Check the spelling or try a shorter title.</p>`;
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => run().catch(() => {}), 300); });
  if (!q && matchMedia('(pointer:fine)').matches) input.focus();
  run().catch(e => { status.textContent = 'Search failed — ' + e.message; });
}

/* More Like This: franchise first, then recommendations+similar ranked by
   shared genres, popularity and votes — not TMDB similar order alone. */
function moreLikeThis(m, type) {
  const pool = new Map();
  [...(m.recommendations?.results || []), ...(m.similar?.results || [])]
    .forEach(x => { if (x.id !== m.id && !pool.has(x.id)) pool.set(x.id, { ...x, media_type: type }); });
  const myGenres = new Set((m.genres || []).map(g => g.id));
  const myWords = new Set(titleOf(m).toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(w => w.length > 3));
  return curate([...pool.values()], 20)
    .map(x => {
      const franchise = titleOf(x).toLowerCase().split(/[:\-]/)[0].trim()
        && [...myWords].some(w => titleOf(x).toLowerCase().includes(w)) ? 1 : 0;
      const shared = (x.genre_ids || []).filter(g => myGenres.has(g)).length;
      return { x, score: franchise * 1000 + shared * 100 + Math.min(60, (x.popularity || 0) / 10) + Math.min(40, (x.vote_count || 0) / 500) };
    })
    .sort((a, b) => b.score - a.score).map(o => o.x).slice(0, 18);
}
/* ---------- Detail ---------- */
async function viewDetail(type, id, seasonParam) {
  app.innerHTML = loading;
  const m = await tmdb(`/${type}/${id}`, { append_to_response: 'credits,videos,similar,recommendations' });
  setTitle(titleOf(m));
  const fmtRuntime = mins => mins >= 60 ? `${Math.floor(mins/60)}h ${String(mins%60).padStart(2,'0')}m` : `${mins} min`;
  const runtime = m.runtime ? fmtRuntime(m.runtime) : (m.episode_run_time?.[0] ? `${fmtRuntime(m.episode_run_time[0])} / ep` : '');
  const LANG = {en:'English',ar:'Arabic',fr:'French',ja:'Japanese',ko:'Korean',es:'Spanish',hi:'Hindi',de:'German',it:'Italian',pt:'Portuguese',tr:'Turkish',zh:'Chinese',ru:'Russian'};
  const language = LANG[m.original_language] || '';
  const genreNames = (m.genres || []).map(g => g.name === 'Science Fiction' ? 'Sci-Fi' : g.name);
  const genres = genreNames.join(' · ');
  app.innerHTML = `
    <section class="detail-hero">
      <div class="hero-art">${m.backdrop_path ? `<img fetchpriority="high" src="${IMG}w1280${m.backdrop_path}" alt="">` : ''}</div>
      <div class="hero-shade"></div>
      <div class="detail-body">
        <p class="detail-eyebrow">✦ ${esc(genreNames[0] || (type === 'tv' ? 'Series' : 'Movie'))} ${type === 'tv' ? 'Series' : 'Movie'}</p>
        <h1>${esc(titleOf(m))}</h1>
        <div class="meta">${metaLine(m, [yearOf(m), runtime, genres, language])}</div>
        <p class="overview">${esc(cleanSynopsis(m.overview || ''))}</p>
        <div class="hero-actions" style="margin-top:26px">
          <a class="btn btn-primary" href="#/watch/${type}/${id}">${playSvg} Watch Now</a>
          ${hasAccount() ? `<button class="btn btn-glass" id="detail-plus">${inWatchlist(m.id) ? '✓ In My List' : '+ My List'}</button>
          <button class="btn btn-glass btn-round detail-heart${inWatchlist(m.id) ? ' on' : ''}" id="detail-heart" aria-label="Add to My List" aria-pressed="${inWatchlist(m.id)}">♥</button>` : ''}
        </div>
      </div>
    </section>
    ${m.credits?.cast?.length ? `<section class="section detail-cast"><div class="section-head"><div><h2>Top <em>Cast</em></h2></div></div>
      <div class="cast">${m.credits.cast.filter(c=>c.profile_path).slice(0, 16).map((c,i) => `<figure><img ${i<8?'':'loading="lazy" '}decoding="async" src="${IMG}w185${c.profile_path}" alt="${esc(c.name)}"><figcaption>${esc(c.name)}<br><small>${esc(c.character || '')}</small></figcaption></figure>`).join('')}</div></section>` : ''}
    ${type === 'tv' && (m.seasons || []).some(x => x.season_number > 0) ? `
    <section class="section" id="episodes"><div class="section-head"><div><h2>Episodes</h2><p id="ep-count"></p></div>
      <span class="season-pick">Season ${hoverSelect({ id: 'detail-season', cls: 'hsel-pills', btnCls: 'detail-season-btn', label: 'Season', value: String(+seasonParam || m.seasons.find(x => x.season_number > 0).season_number), options: m.seasons.filter(x => x.season_number > 0).map(x => [String(x.season_number), 'Season ' + x.season_number]) })}</span></div>
      <div class="ep-list" id="ep-list"><p class="notice" style="padding:0 var(--pad)">Loading episodes…</p></div>
    </section>` : ''}
    ${shelf('More Like This', '', moreLikeThis(m, type))}`;
  if (type === 'tv') {
    const sel = document.getElementById('detail-season'), list = document.getElementById('ep-list');
    const paintEps = async () => {
      if (!sel || !list) return;
      const sn = +sel.dataset.value;
      list.innerHTML = '<p class="notice" style="padding:0 var(--pad)">Loading episodes…</p>';
      try {
        const season = await tmdb(`/tv/${id}/season/${sn}`);
        const eps = (season.episodes || []).filter(ep => !ep.air_date || ep.air_date <= TODAY);
        document.getElementById('ep-count').textContent = `${eps.length} episode${eps.length === 1 ? '' : 's'}`;
        list.innerHTML = eps.length ? eps.map(ep => `
          <a class="ep-row" draggable="false" href="#/watch/tv/${id}/${sn}/${ep.episode_number}">
            <span class="ep-num">${ep.episode_number}</span>
            <span class="ep-still">${ep.still_path ? `<img draggable="false" loading="lazy" src="${IMG}w300${ep.still_path}" alt="">` : ''}<span class="card-play">${playSvg}</span></span>
            <span class="ep-meta"><strong>${esc(ep.name || 'Episode ' + ep.episode_number)}</strong>
              <small>${[ep.air_date ? new Date(ep.air_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '', ep.runtime ? ep.runtime + ' min' : '', ep.vote_average ? '★ ' + ep.vote_average.toFixed(1) : ''].filter(Boolean).join(' · ')}</small>
              <span class="ep-overview">${esc(ep.overview || '')}</span></span>
          </a>`).join('') : '<p class="notice" style="padding:0 var(--pad)">No episodes listed for this season yet.</p>';
      } catch (e) {
        list.innerHTML = `<p class="notice" style="padding:0 var(--pad)">Episodes could not load — ${esc(e.message)}</p>`;
      }
    };
    if (sel) { sel._onPick = v => { setHashSilently(`#/title/${type}/${id}/${v}`); paintEps(); }; paintEps(); }
  }
  const syncListBtns = on => { const dp = document.getElementById('detail-plus'); if (dp) dp.textContent = on ? '✓ In My List' : '+ My List';
    const h = document.getElementById('detail-heart'); if (h) { h.classList.toggle('on', on); h.setAttribute('aria-pressed', String(on)); } };
  const dpBtn = document.getElementById('detail-plus'); if (dpBtn) dpBtn.onclick = () => syncListBtns(toggleWatchlist({ ...m, media_type: type }));
  const dhBtn = document.getElementById('detail-heart'); if (dhBtn) dhBtn.onclick = () => syncListBtns(toggleWatchlist({ ...m, media_type: type }));
  wireShelves();
}

/* ---------- Watch servers 1-3 ---------- */
const SERVERS=[['vidora','Aurora','International · Arabic/Hindi subs'],['vidy','Nebula','International'],['binge','Eclipse','Party sync'],['beamcube','Halo','Party · Most stable'],['cinesrc','Nova','Party sync · Arabic subs'],['sahara','Sahara','Moroccan/Hindi · subs'],['comet','Comet','Moroccan/Hindi'],['blossom','Blossom','International · English subs'],['atlas','Atlas','Moroccan Local · Official']];
/* Party-capable = documented postMessage play/pause/seek commands:
   Eclipse, Halo, Nova. Aurora/Nebula/Sahara/Comet/Blossom expose events only (no
   commands), so a party created there starts on Halo, the most stable
   party server. Sahara is the dedicated Moroccan/Hindi server. */
/* Atlas = dedicated Moroccan LOCAL server. Root cause local titles
   did not play: every TMDB-id embed provider lacks them (Sahara
   404s Sara/Nayda/Bnat/Kabour; Comet/vid-src/vidcore no stream).
   Atlas plays curated OFFICIAL YouTube uploads only (Said Naciri,
   Hassan El Fad, 2MTV — author-verified via oEmbed 2027-01-02),
   keyed by TMDB id. Unmapped titles fall back to Sahara. */
const ATLAS_YT={
 'movie:1243668':'WZfTUIJzEZg','movie:470313':'JBPnOBb24B4',
 'movie:535698':'F4P-bSJKFWk','movie:535701':'cFWm69GbeFs',
 'movie:535699':'6e4A0zU-Lp0','movie:1200937':'PaJkGOE2a8k',
 'movie:1145478':'bNkvy5tV4zw',
 'tv:135226:1':'z_HObp4xZAI',
};
/* Bnat Lalla Mannana — FULL official 2MTV mapping, oEmbed author
   verified 2027-01-02: Season 1 E1-30 + Season 2 E1-30. Previously
   only S2 E1-4 were mapped, so S1E1 fell to Sahara (media not found). */
const ATLAS_BNAT={
1:'f_iiKeGNxNY OoC2NIRBPhw SBZdejRVSnQ AArfj-s8nEs 1VuS1agbUnA I7vad4NZR3U ksRqfraMnl0 CEdSkHBbC9U WCGQF_bSBSA vgTIdGIv2NM 70c-AWeEAwI VRbe_drQnbU UrNLjldcQRM AxXcdEO40aw bnkvylbxGeQ qQacGB5XrEk jKcwUc31x9A Srxg7_MzesQ lDCxptgGjO8 zE0UavOXhiI YyDUnZBptGE Hy1mCXSjr_w O-SfjaoUo9k tAK1eJum13o CNgPEBTXSJw pHTrpN_UvX0 SFUAx7ZLNWM izMaLITIXm8 FEMjD8sbq9M sjHHjFjraok'.split(' '),
2:'mBhZhLEviOY 2Xp_3O5Myro zW76PQhJr6Y mNBNja8sZvc Sqx6uLxTmSs djykY6wU_dY IKuDU69ZBvk xnRidTFeZUM RIHrBXGv8rA Tb7qPOf8F_E 9mYkyJxdXbI D3Fs-rV6NaA y8jh8VJuGF4 VS455dBYVGU yiTGdEiRbKo 8XruoJRbkik 6HyTIRVePlU zp8NNzIMqoQ AMBUHGOHB04 HZCpGzEIQy8 MhlM1qeXfFM hZvvhmddxG0 7A76psuLsvY rnBYUI1Qjco HOtKBC9pqh8 T0POW6jtHYU TbQz814nA2g 2m2rFOj42tQ XxBRAyIJrFs SQN48fK8ZfE'.split(' ')};
for(const [sn,eps] of Object.entries(ATLAS_BNAT)) eps.forEach((v,i)=>ATLAS_YT[`tv:245594:${sn}:${i+1}`]=v);
const atlasVideo=(type,id,season,episode)=>ATLAS_YT[type==='tv'?`tv:${id}:${season}:${episode}`:`movie:${id}`]
  || (type==='tv'?ATLAS_YT[`tv:${id}:${season}`]:null) || null;
/* Internal source structure (Mohamed 2027-01-02): multi-source servers
   hold several sources/servers inside the player and fail over or let
   the viewer pick inside, so auto fallback gives them patient time.
   Evidence: Aurora/Nebula/Eclipse/Nova/Comet/Blossom document multiple
   internal sources or server switching. Single-source servers
   (Sahara/Halo/Atlas) have one source: a media-not-found/error skips
   immediately and no-play gets only a short wait, never 45s. */
const MULTI_SOURCE_SERVERS=new Set(['vidora','vidy','binge','cinesrc','comet','blossom']);
const PARTY_SERVERS=['binge','beamcube','cinesrc'];
const PARTY_NAMES={binge:'eclipse',beamcube:'halo',cinesrc:'nova'};
const validServer=id=>SERVERS.some(x=>x[0]===id)?id:'vidora';
const serverName=id=>(SERVERS.find(x=>x[0]===id)||SERVERS[0])[1];
async function viewWatch(type, id, season0, episode0) {
  app.innerHTML = loading;
  /* Invite-link guest: start the party SDK download NOW, in parallel with
     the TMDB fetch, instead of serially after render — initial sync was
     paying page + metadata + SDK + sign-in + join + embed one by one. */
  if (new URLSearchParams(location.search).get('party') &&
      !document.querySelector('script[data-wp-sdk]')) {
    const s = document.createElement('script');
    s.src = 'vendor/supabase-2.119.2.js'; s.dataset.wpSdk = '1';
    document.head.appendChild(s); }
  const m = await tmdb(`/${type}/${id}`);
  setTitle('Watch ' + titleOf(m));
  markContinue({ ...m, media_type: type });
  const seasons = type === 'tv' ? (m.seasons || []).filter(s => s.season_number > 0) : [];
  let season = Math.max(1, +season0 || 1), episode = Math.max(1, +episode0 || 1), server = validServer(store.get('lumora_watch_server', { id: 'vidora' }).id);
  /* Sahara dedicated default: Moroccan titles (origin MA) and Hindi
     titles (original language hi) open on Sahara with matching
     subtitles; every other title keeps the saved default server, and
     Sahara stays selectable there too. */
  const titleCountries = [...(m.origin_country || []),
    ...(m.production_countries || []).map(c => c.iso_3166_1)];
  const saharaLang = titleCountries.includes('MA') ? 'ar'
    : m.original_language === 'hi' ? 'hi' : null;
  /* Atlas defaults ONLY for a mapped title/season/episode. An
     unmapped episode never opens on Atlas (that produced the old
     Sahara 'media not found'); it opens on Sahara, and choosing
     Atlas manually shows the premium unavailable card instead. */
  if (atlasVideo(type,id,season,episode)) server = 'atlas';
  else if (saharaLang) server = 'sahara';
  else if (server === 'atlas') server = 'vidora';
  /* Remembered working server for this exact title/episode wins as
     the starting point (auto fallback still covers it if it fails). */
  try{const mem=store.get('lumora_server_memory',{});
    const rem=mem[`${type}:${id}:${season}:${episode}`]||mem[`${type}:${id}`];
    if(rem&&validServer(rem)===rem&&!(rem==='atlas'&&!atlasVideo(type,id,season,episode)))server=rem;}catch(e){}
  const embedUrl = (startAt, autoplay = true) => {
    const tv=type==='tv';
    if(server==='cinesrc') { const base=tv?`https://cinesrc.st/embed/tv/${id}?s=${season}&e=${episode}`:`https://cinesrc.st/embed/movie/${id}`;
      /* Party load: documented t= start + autoplay; continueprompt=false
         seeks directly instead of asking Continue/Restart. */
      return startAt!=null?`${base}${tv?'&':'?'}t=${Math.max(0,Math.floor(startAt))}&continueprompt=false&autoplay=${autoplay?'true':'false'}`:base; }
    if(server==='beamcube') { const base=tv?`https://embed.beamcube.top/embed/tv/${id}/${season}/${episode}`:`https://embed.beamcube.top/embed/movie/${id}`;
      /* Paused host: omit autoplay entirely (only autoplay=1 is documented,
         so autoplay=0 might still be read as "present = on"). */
      return startAt!=null?`${base}?${autoplay?'autoplay=1&':''}start=${Math.max(0,Math.floor(startAt))}`:base; }
    if(server==='binge') { const base=tv?`https://bingeapi.st/embed/tv/${id}/${season}/${episode}`:`https://bingeapi.st/embed/movie/${id}`;
      /* Party load: no start param is documented, so resume=0 stops the
         embed restoring an old saved position and the seek command in
         follow() lands the guest on the host moment after load. */
      return startAt!=null?`${base}?autoplay=${autoplay?1:0}&resume=0`:base; }
    if(server==='sahara') { const base=tv?`https://autoembed.me/tv/tmdb/${id}-${season}-${episode}`:`https://autoembed.me/movie/tmdb/${id}`;
      const q=[]; const subPref=prefs().subtitleLang; const dsLang=(subPref&&subPref!=='auto'&&subPref!=='off')?subPref:saharaLang; if(dsLang) q.push(`ds_lang=${dsLang}`);
      if(startAt!=null) q.push(`startAt=${Math.max(0,Math.floor(startAt))}`);
      return q.length?`${base}?${q.join('&')}`:base; }
    if(server==='atlas') { const v=atlasVideo(type,id,season,episode);
      if(v) return `https://www.youtube-nocookie.com/embed/${v}?autoplay=${autoplay===false?0:1}&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${startAt!=null?`&start=${Math.max(0,Math.floor(startAt))}`:''}`;
      return 'about:blank'; } /* unmapped Atlas: never load Sahara under Atlas name */
    if(server==='comet') { const base=tv?`https://vidsrc.work/embed/tv/${id}/${season}/${episode}`:`https://vidsrc.work/embed/movie/${id}`;
      return startAt!=null?`${base}?startAt=${Math.max(0,Math.floor(startAt))}&autoplay=${autoplay?'true':'false'}`:base; }
    if(server==='blossom') return tv?`https://peachify.net/embed/tv/${id}/${season}/${episode}`:`https://peachify.net/embed/movie/${id}`;
    if(server==='vidy') return tv?`https://www.viduki.net/1/tv/${id}/${season}/${episode}`:`https://www.viduki.net/1/movie/${id}`;
    const base=tv?`https://vidora.ac/tv/${id}/${season}/${episode}`:`https://vidora.ac/movie/${id}`;
    if (startAt==null && autoplay!==false) return base;
    return `${base}?autoplay=${autoplay?'true':'false'}${startAt!=null?`&startAt=${Math.max(0,Math.floor(startAt))}`:''}`;
  };
  /* Layout exactly as approved mockup lumora-priority-watch.png:
     cinema-wide player, title/meta overlay top-left inside the player,
     CHOOSE SOURCE + Server 1/2 cards + hint chip below. Playback
     internals (embed URLs, iframe allow, loader) untouched. */
  app.innerHTML = `<div class="player-wrap">
    <div class="player" id="player-box">
      ${m.backdrop_path ? `<img class="player-poster" src="${IMG}w1280${m.backdrop_path}" alt="">` : ''}
      <iframe id="player-frame" title="Player" frameborder="0" allowfullscreen allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="origin" loading="eager" importance="high" fetchpriority="high"></iframe>
      <div class="player-shade" aria-hidden="true"></div>
      <div class="player-overlay">
        <h1 class="player-title">${esc(titleOf(m))}</h1>
        <p class="player-meta">${[yearOf(m), m.vote_average ? '★ ' + m.vote_average.toFixed(1) : '', (m.genres||[]).slice(0,2).map(g=>g.name).join(' · '), m.runtime ? Math.floor(m.runtime/60) + 'h ' + String(m.runtime%60).padStart(2,'0') + 'm' : (m.episode_run_time?.[0] ? m.episode_run_time[0] + 'm / ep' : '')].filter(Boolean).join(' · ')}${type === 'tv' ? ` · <span id="player-ep-label">S${season} · E${episode}</span>` : ''}</p>
      </div>
      <button class="player-gate" id="player-gate" aria-label="Play ${esc(titleOf(m))}">
        <span class="player-gate-play">${playSvg}</span>
      </button>
      <div class="player-loading done" id="player-loading"><span class="spinner" aria-hidden="true"></span>
        <p id="player-loading-text">Loading player…</p></div>
      <div class="atlas-unavailable" id="atlas-unavailable" hidden role="status">
        <div class="atlas-unavailable-card">
          <span class="atlas-unavailable-mark" aria-hidden="true">◆</span>
          <h2>Atlas</h2>
          <p class="atlas-unavailable-ar" id="atlas-unavailable-ar" lang="ar" dir="rtl">غير متوفر على Atlas بعد</p>
          <p id="atlas-unavailable-en">Not available on Atlas yet.</p>
          <button type="button" class="atlas-unavailable-btn" id="atlas-try-sahara">Watch on Sahara</button>
        </div>
      </div>
      <div class="server-toast" id="server-toast" role="status" aria-live="polite" hidden><span class="server-toast-dot" aria-hidden="true"></span><span id="server-toast-text"></span></div>
      <button class="wp-fs" id="wp-fs" aria-label="Fullscreen with Watch Party" title="Fullscreen">⛶</button>
      <div class="overlay-zone overlay-zone-tr" aria-hidden="true"></div><div class="overlay-zone overlay-zone-br" aria-hidden="true"></div>
      <button class="wp-pill" id="wp-pill" aria-expanded="false"><span class="wp-pill-dot" aria-hidden="true"></span>Watch Party<span class="wp-pill-count" id="wp-pill-count" hidden></span></button>
      <section class="wp-panel" id="wp-panel" aria-label="Watch Party" hidden>
        <div class="wp-head"><div><h2>Watch Party</h2></div><button type="button" class="wp-close" id="wp-close" aria-label="Close Watch Party">✕</button></div>
        <div id="wp-entry">
          <button class="wp-create" id="wp-create">Create room</button>
          <div class="wp-or"><span></span>or join with a code<span></span></div>
          <div class="wp-join-row"><input class="wp-input" id="wp-code" placeholder="Paste invite code or link" autocomplete="off">
            <button class="wp-join" id="wp-join">Join</button></div>
          <p class="wp-error" id="wp-error" role="alert"></p>
        </div>
        <div id="wp-room" hidden>
          <p class="wp-notice" id="wp-notice" role="status" hidden></p>
          <div class="wp-invite"><div><small>Invite code</small><b id="wp-room-code"></b></div>
            <button class="wp-copy" id="wp-copy">Copy link</button></div>
          <ul class="wp-members" id="wp-members"></ul>
          <div class="wp-resync-row" id="wp-resync-row" hidden>
            <div class="wp-resync-text"><b id="wp-resync-title">You're behind the host</b>
              </div>
            <button class="wp-resync" id="wp-resync" type="button"><span aria-hidden="true">↻</span> Resync</button>
          </div>
          <div class="wp-chat" id="wp-chat" aria-live="polite"><p class="wp-chat-empty">No messages yet — say hello to the room.</p></div>
          <form class="wp-send-row" id="wp-send-form"><input class="wp-input" id="wp-chat-input" placeholder="Message the room…" maxlength="500" autocomplete="off">
            <button class="wp-send" aria-label="Send message">↑</button></form>
          <button class="wp-leave" id="wp-leave">Leave room</button>
        </div>
      </section>
    </div>
    <div class="server-panel" role="group" aria-label="Server">
      <div class="server-head"><span class="server-label">Server</span><span class="server-current" id="server-current">Watch on ${serverName(server)}</span><span class="server-hint" id="server-hint">Auto · best server first</span></div>
      <div class="server-row">${SERVERS.map(([s,label,state],i) => `<button class="server-btn${s === server ? ' active' : ''}" data-server="${s}" aria-pressed="${s === server}"><span class="server-num" aria-hidden="true">${i + 1}</span><span class="server-text"><b>${label}</b><small><span class="server-state-dot${state.includes('Slow') ? ' slow' : ''}" aria-hidden="true"></span>${state}</small></span><span class="server-check" aria-hidden="true">✓</span></button>`).join('')}</div>
    </div>
    ${seasons.length ? `<div class="season-hover" id="season-hover">
      <button class="season-hover-btn" id="season-btn" type="button" aria-haspopup="true" aria-expanded="false">
        <span id="season-btn-label">Season ${season}</span></button>
      <section class="season-panel" id="season-panel" aria-label="Seasons and episodes" hidden>
        <div class="season-pills" id="season-pills"${seasons.length < 2 ? ' hidden' : ''}>${seasons.map(s => `<button type="button" class="season-pill${s.season_number === season ? ' active' : ''}" data-season-pill="${s.season_number}" aria-pressed="${s.season_number === season}">Season ${s.season_number}</button>`).join('')}</div>
        <div class="season-eps" id="season-eps"><p class="season-note">Loading episodes…</p></div>
      </section></div>` : ''}
    <p class="notice" id="buffer-note" hidden style="margin-top:14px">Player is taking a while — if it does not start, switch server above.</p>
    
  </div>`;
  const frame = document.getElementById('player-frame');
  const loadingBox = document.getElementById('player-loading');
  const loadingText = document.getElementById('player-loading-text');
  let loadTimer = 0, hintTimer = 0;
  const bufferNote = document.getElementById('buffer-note');

  /* Overlay auto-hide (Mohamed): the fullscreen button and Watch
     Party pill disappear once the movie is playing and show again
     on hover. Visible before play, while paused, while the party
     panel is open / chat is being typed in, and while the buttons
     themselves are hovered or keyboard-focused. Server toasts are
     separate and never hidden by this. Playing state comes from the
     same provider events auto-fallback uses; Nebula/Blossom report
     no play event, so for them a click/tap inside the player (window
     blur) or the auto-success assumption marks playing. Pointer
     moves inside a cross-origin iframe never reach this page, so
     hover = entering the player frame (or the buttons), then an
     idle fade like real streaming players. */
  const overlayBox = document.getElementById('player-box');
  const overlay = { playing: false, timer: 0,
    blocked() { const panel = document.getElementById('wp-panel'),
        pill = document.getElementById('wp-pill'), fs = document.getElementById('wp-fs');
      return (panel && !panel.hidden) || panel?.contains(document.activeElement)
        || pill?.matches(':hover') || fs?.matches(':hover') || panel?.matches(':hover')
        || pill?.matches(':focus-visible') || fs?.matches(':focus-visible'); },
    show() { overlayBox?.classList.remove('overlay-hidden'); },
    schedule(ms = 2000) { clearTimeout(overlay.timer); if (!overlay.playing) return;
      overlay.timer = setTimeout(() => {
        if (!overlay.playing || !overlayBox?.isConnected) return;
        if (overlay.blocked()) { overlay.schedule(800); return; }
        overlayBox.classList.add('overlay-hidden'); }, ms); },
    reveal(ms = 2200) { overlay.show(); overlay.schedule(ms); },
    /* Idempotent: providers stream time/state events several times a
       second while playing (Aurora especially). Only the
       paused->playing transition may arm the 1.8s hide timer —
       re-arming on every event reset it forever, so the buttons
       never faded on Aurora while sparse-event servers hid fine.
       Hover/idle timing is owned by reveal()/schedule() callers. */
    setPlaying(v) { v = !!v;
      if (v === overlay.playing) return;
      overlay.playing = v;
      if (v) overlay.schedule(1800);
      else { clearTimeout(overlay.timer); overlay.show(); } },
    reset() { overlay.playing = false; clearTimeout(overlay.timer); overlay.show(); } };
  if (overlayBox) {
    overlayBox.addEventListener('pointerenter', () => overlay.reveal(2200));
    overlayBox.addEventListener('pointerleave', () => overlay.schedule(700));
    overlayBox.addEventListener('focusin', () => overlay.reveal(2600));
    overlayBox.addEventListener('touchstart', () => {
      if (overlayBox.classList.contains('overlay-hidden')) overlay.reveal(2600);
    }, { passive: true });
    /* Corner hover zones: while buttons are hidden they cannot be
       hovered (pointer-events none) and moves inside the cross-origin
       iframe never reach this page — moving to a corner where a
       button lives reveals them, then the zones switch off. */
    overlayBox.querySelectorAll('.overlay-zone').forEach(z =>
      z.addEventListener('pointerenter', () => overlay.reveal(2600)));
    ['wp-pill', 'wp-fs', 'wp-panel'].forEach(id2 => {
      const el = document.getElementById(id2); if (!el) return;
      el.addEventListener('pointerenter', () => overlay.reveal(2600));
      el.addEventListener('pointerleave', () => overlay.schedule(1400)); });
  }
  /* No-play-event servers (Nebula/Blossom): clicking/tapping inside
     the player blurs this window — treat that as playing and fade
     the buttons; hover/tap brings them back. Event servers rely on
     their real play/pause events instead, so a pause click there
     keeps the buttons visible. */
  window.addEventListener('blur', () => {
    if (!started || document.activeElement !== frame || !frame.isConnected) return;
    if (['vidy', 'blossom'].includes(server)) { overlay.show(); overlay.setPlaying(true); }
  });
  frame.addEventListener('load', () => {
    clearTimeout(loadTimer); clearTimeout(hintTimer);
    loadingBox.classList.add('done');
    frame.classList.add('ready');
    if (bufferNote) bufferNote.hidden = true;
  });
  let started = false;
  const play = (startAt, autoplay) => {
    started = true;
    overlay.reset(); /* buttons visible while loading / before play */
    const atlasCard = document.getElementById('atlas-unavailable');
    if (server === 'atlas' && !atlasVideo(type,id,season,episode)) {
      document.getElementById('player-gate')?.remove();
      document.getElementById('player-box')?.classList.add('started');
      document.querySelector('.player-poster')?.classList.remove('gone');
      const lbl = document.getElementById('player-ep-label');
      if (lbl) lbl.textContent = `S${season} · E${episode}`;
      clearTimeout(loadTimer); clearTimeout(hintTimer);
      loadingBox.classList.add('done');
      frame.removeAttribute('src'); frame.src='about:blank'; frame.style.visibility='hidden'; frame.classList.remove('ready');
      if (bufferNote) bufferNote.hidden = true;
      if (atlasCard) { atlasCard.hidden = false;
        const ae=document.getElementById('atlas-unavailable-en'), aa=document.getElementById('atlas-unavailable-ar');
        if(ae) ae.textContent = type==='tv' ? 'Not available on Atlas for this episode yet.' : 'Not available on Atlas for this movie yet.';
        if(aa) aa.textContent = type==='tv' ? 'غير متوفر على Atlas لهذه الحلقة بعد' : 'غير متوفر على Atlas لهذا الفيلم بعد'; }
      setHashSilently(type === 'tv' ? `#/watch/tv/${id}/${season}/${episode}` : `#/watch/movie/${id}`, false);
      return;
    }
    if (atlasCard) atlasCard.hidden = true;
    frame.style.visibility='';
    document.getElementById('player-gate')?.remove();
    document.getElementById('player-box')?.classList.add('started');
    document.querySelector('.player-poster')?.classList.add('gone');
    const label = document.getElementById('player-ep-label');
    if (label) label.textContent = `S${season} · E${episode}`;
    loadingBox.classList.remove('done');
    loadingText.textContent = `Loading ${serverName(server)}${type === 'tv' ? ` — Season ${season}, Episode ${episode}` : ''}…`;
    frame.classList.remove('ready');
    if (bufferNote) bufferNote.hidden = true;
    clearTimeout(loadTimer); clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {   // third-party buffering: say so, offer the other server
      if (!loadingBox.classList.contains('done'))
        loadingText.textContent = autoOn ? (MULTI_SOURCE_SERVERS.has(server)
          ? `Still loading ${serverName(server)} — giving it time, next server is automatic…`
          : `Trying ${serverName(server)} — next server is automatic…`)
          : 'Still buffering — if it does not start, switch server below.';
    }, 6000);
    /* Loader must NEVER stick: some embeds never fire iframe load (or fire it
       before listeners attach). Hard cap — reveal player, keep a hint note. */
    loadTimer = setTimeout(() => {
      if (overlay.playing || autoPlaying) { /* playing: no banner */
        loadingBox.classList.add('done'); frame.classList.add('ready');
        if (bufferNote) bufferNote.hidden = true; return; }
      if (!loadingBox.classList.contains('done')) {
        loadingBox.classList.add('done');
        frame.classList.add('ready');
        if (bufferNote) bufferNote.hidden = false;
      }
    }, 8000);
    frame.title = serverName(server) + ' video player';
    /* Root paused-guest fix: a paused party guest gets NO autoplay
       permission, so the browser itself blocks the embed from starting —
       provider autoplay params alone were being ignored/resumed past.
       Manual play inside the player still works (user gesture). */
    frame.setAttribute('allow', autoplay === false ? 'fullscreen; encrypted-media; picture-in-picture'
      : server === 'vidy' ? 'encrypted-media; autoplay *; fullscreen *' : 'autoplay; fullscreen; encrypted-media; picture-in-picture');
    /* Sahara note: a sandboxed iframe was tested and the player
       explicitly blocks sandboxed frames ("Playback blocked"), so
       Sahara keeps the exact existing unsandboxed attributes. */
    frame.src = embedUrl(startAt, autoplay);
    setHashSilently(type === 'tv' ? `#/watch/tv/${id}/${season}/${episode}` : `#/watch/movie/${id}`, false);
  };
  /* Audit fix: switching server restarted the title from 0. Track the
     player's reported position (same provider events the party uses)
     and hand it to the next server's start parameter, with seek
     retries for Eclipse/Halo/Nova if their start is ignored. Nebula
     documents no start parameter, so it keeps its own resume. In a
     Watch Party the old behaviour is kept exactly — party sync owns
     the moment there. Re-clicking the current server no longer
     reloads/restarts playback. */
  let switchPos = null, switchPaused = null, switchAt = 0, switchToken = 0;
  const trackSwitchPos = e => {
    if (!frame.isConnected) { window.removeEventListener('message', trackSwitchPos); return; }
    let evServer, event, time;
    if (e.origin === 'https://embed.beamcube.top' && e.data?.player === 'beamcube') {
      evServer = 'beamcube'; ({ event, time } = e.data); }
    else if (e.origin === 'https://bingeapi.st' && e.data?.source === 'bingeapi_player') {
      evServer = 'binge'; event = e.data.event;
      if (event === 'time' || event === 'seek') time = e.data.info; }
    else if (e.origin === 'https://cinesrc.st' && String(e.data?.type || '').startsWith('cinesrc:')) {
      evServer = 'cinesrc'; event = e.data.type.slice(8); time = e.data.currentTime; }
    else if (e.origin === 'https://vidora.ac' && e.data?.type === 'PLAYER_EVENT') {
      evServer = 'vidora'; event = e.data.data?.event; time = e.data.data?.currentTime; }
    else if (/^https:\/\/([a-z0-9-]+\.)?autoembed\.me$/.test(e.origin) && e.data?.type === 'PLAYER_EVENT') {
      evServer = 'sahara'; event = e.data.data?.event || e.data.data?.player_status; time = e.data.data?.currentTime ?? e.data.data?.player_progress; }
    else if (e.origin === 'https://vidsrc.work' && e.data?.type === 'VIDSRC_PLAYER_EVENT') {
      evServer = 'comet'; event = e.data.event; time = e.data.currentTime; }
    else return;
    if (evServer !== server) return;
    if (typeof time === 'number' && time >= 0) { switchPos = time; switchAt = Date.now();
      if (time > 0.5 && bufferNote) bufferNote.hidden = true; }
    if (event === 'play' || event === 'playing') { switchPaused = false; overlay.setPlaying(true);
      if (bufferNote) bufferNote.hidden = true; }
    if (event === 'pause' || event === 'ended') { switchPaused = true; overlay.setPlaying(false); }
  };
  window.addEventListener('message', trackSwitchPos);
  const seekAfterSwitch = (pos, token) => {
    if (!['binge', 'beamcube', 'cinesrc'].includes(server)) return;
    [1500, 3500, 6000, 9500].forEach(ms => setTimeout(() => {
      if (token !== switchToken || !frame.isConnected) return;
      if (switchPos != null && Math.abs(switchPos - pos) < 4 && Date.now() - switchAt < 3000) return;
      try { const w = frame.contentWindow, t = Math.floor(pos);
        if (server === 'binge') w.postMessage({ source: 'bingeapi_player_command', command: 'seek', value: t }, 'https://bingeapi.st');
        else if (server === 'cinesrc') w.postMessage({ type: 'cinesrc:command', command: 'seek', args: [t] }, 'https://cinesrc.st');
        else if (server === 'beamcube') w.postMessage({ player: 'beamcube', command: 'seek', time: t }, 'https://embed.beamcube.top');
      } catch (err) {}
    }, ms));
  };

  /* Auto best-server fallback (Mohamed 2027-01-02): start on the best
     server for the title type and switch to the next best if playback
     never starts. Time goes only to multi-source servers (several
     sources inside need time to fail over / be picked): 35-45s.
     Single-source servers (Sahara/Halo/Atlas) get a short 10-12s
     no-play wait, and an explicit media-not-found/error event skips
     them immediately — one source saying not found will not recover.
     A playing/time event stops the chain and remembers that server
     for this title. A manual server click stops auto immediately.
     Watch Party owns playback there, so auto never runs in a party. */
  const AUTO_TIMEOUT={atlas:9000,sahara:9000,beamcube:9000,vidora:35000,vidy:45000,binge:35000,cinesrc:35000,comet:45000,blossom:45000};
  const autoOrder=()=>{
    const mapped=!!atlasVideo(type,id,season,episode);
    let order=mapped?['atlas','sahara','comet','vidora','vidy','beamcube','binge','cinesrc','blossom']
      :saharaLang?['sahara','comet','vidora','vidy','beamcube','binge','cinesrc','blossom']
      :['vidora','vidy','beamcube','binge','cinesrc','blossom','sahara','comet'];
    const mem=store.get('lumora_server_memory',{});
    const remembered=mem[`${type}:${id}:${season}:${episode}`]||mem[`${type}:${id}`];
    if(remembered&&order.includes(remembered))
      order=[remembered,...order.filter(x=>x!==remembered)];
    return order;
  };
  let autoOn=false,autoTimer=0,autoToastTimer=0,autoTried=[],autoStartedAt=0,autoDeadline=0,autoPlaying=false,autoProof={server:'',time:null};
  const partyActive=()=>document.getElementById('wp-room')?.hidden===false
    ||!!new URLSearchParams(location.search).get('party');
  const serverToast=(msg,sticky=false)=>{
    const t=document.getElementById('server-toast'),tx=document.getElementById('server-toast-text');
    if(!t||!tx)return; tx.textContent=msg; t.hidden=false;
    requestAnimationFrame(()=>t.classList.add('show'));
    clearTimeout(autoToastTimer);
    if(!sticky)autoToastTimer=setTimeout(()=>{t.classList.remove('show');
      setTimeout(()=>{t.hidden=true;},350);},4200);
  };
  const paintServerBtns=()=>{
    const atlasMapped=!!atlasVideo(type,id,season,episode);
    document.querySelectorAll('[data-server]').forEach(x=>{
      const on=x.dataset.server===server;
      x.classList.toggle('active',on);x.setAttribute('aria-pressed',String(on));
      if(x.dataset.server==='atlas'){ x.classList.toggle('unavailable',!atlasMapped);
        const sm=x.querySelector('small');
        if(sm) sm.innerHTML='<span class="server-state-dot'+(atlasMapped?'':' off')+'" aria-hidden="true"></span>'+(atlasMapped?'Moroccan Local · Official':'Moroccan Local · Not for this title'); }
    });
    const cur=document.getElementById('server-current');
    if(cur)cur.textContent='Watch on '+serverName(server);
    const hint=document.getElementById('server-hint');
    if(hint)hint.textContent=autoOn?'Auto · best server first':'Manual server';
  };
  const rememberWorking=()=>{
    const mem=store.get('lumora_server_memory',{});
    mem[`${type}:${id}:${season}:${episode}`]=server;
    mem[`${type}:${id}`]=server;
    const keys=Object.keys(mem);
    if(keys.length>240)keys.slice(0,keys.length-240).forEach(k=>delete mem[k]);
    store.set('lumora_server_memory',mem);
  };
  const autoSuccess=()=>{
    overlay.setPlaying(true); /* incl. no-event servers assumed playing */
    if(bufferNote)bufferNote.hidden=true; /* never banner while playing */
    if(autoPlaying)return; autoPlaying=true;
    clearTimeout(autoTimer);
    rememberWorking();
    if(autoOn)serverToast(`Playing on ${serverName(server)} ✓`);
    autoOn=false; paintServerBtns();
    const hint=document.getElementById('server-hint');
    if(hint)hint.textContent=`Auto · playing on ${serverName(server)}`;
  };
  const autoNext=reason=>{
    if(!autoOn||autoPlaying||!frame.isConnected)return;
    if(partyActive()){autoOn=false;clearTimeout(autoTimer);return;}
    const order=autoOrder();
    const next=order.find(x=>!autoTried.includes(x));
    if(!next){
      autoOn=false;clearTimeout(autoTimer);paintServerBtns();
      serverToast('All servers tried — pick one below',true);
      if(bufferNote){bufferNote.hidden=false;
        bufferNote.textContent='Every server was tried automatically. Pick a server above to try again.';}
      return;
    }
    serverToast(reason==='media-not-found'
      ? `${serverName(server)}: media not found — trying ${serverName(next)}…`
      : reason==='all-sources-failed'
      ? `${serverName(server)}: all sources failed — trying ${serverName(next)}…`
      : `${serverName(server)} didn't start — trying ${serverName(next)}…`,true);
    const pos=(switchPos>10&&Date.now()-switchAt<20000)?switchPos:null;
    server=next;autoTried.push(next);autoExtended=false;paintServerBtns();
    autoStartedAt=Date.now();autoDeadline=0;autoProof={server:'',time:null};
    document.dispatchEvent(new CustomEvent('lumora-server-change',{detail:server}));
    if(pos!=null&&server!=='vidy'){play(pos,true);seekAfterSwitch(pos,++switchToken);}
    else{switchToken++;play();}
    armAuto();
  };
  const armAuto=(extendToCap=false)=>{
    clearTimeout(autoTimer);
    if(!autoOn||autoPlaying)return;
    /* Hard per-attempt deadline anchored at attempt start: internal
       source cycling / click-inside can never reset it. Multi-source
       cap is 45s total from start; single-source cap is its 9s
       timeout, so the skip lands <=10s from the play press. A blur
       extension only stretches a shorter multi wait up to the 45s
       cap, never beyond it. */
    if(!autoStartedAt)autoStartedAt=Date.now();
    const cap=MULTI_SOURCE_SERVERS.has(server)?45000:(AUTO_TIMEOUT[server]||9000);
    const want=autoStartedAt+(extendToCap&&MULTI_SOURCE_SERVERS.has(server)
      ?45000:(AUTO_TIMEOUT[server]||35000));
    autoDeadline=Math.min(autoStartedAt+cap,Math.max(autoDeadline||0,want));
    /* Patient only where it helps: multi-source servers need time for
       their internal sources to fail over. Single-source servers arm
       the short timeout above. No-event multi servers (Nebula/Blossom)
       get the longest wait; if their frame loaded and nothing reported
       an error, assume playing rather than switching away from a
       working player. */
    autoTimer=setTimeout(()=>{
      if(!autoOn||autoPlaying||!frame.isConnected)return;
      if(['vidy','blossom'].includes(server)&&frame.classList.contains('ready')){
        autoSuccess();return;}
      autoNext('timeout');
    },Math.max(0,autoDeadline-Date.now()));
  };
  const startAuto=()=>{
    if(partyActive())return;
    const order=autoOrder();
    autoOn=true;autoPlaying=false;autoExtended=false;autoTried=[order[0]];
    autoStartedAt=Date.now();autoDeadline=0;autoProof={server:'',time:null};
    if(server!==order[0]){server=order[0];}
    paintServerBtns();
    serverToast(MULTI_SOURCE_SERVERS.has(server)
      ? `Best server first · ${serverName(server)}`
      : `Trying ${serverName(server)}…`,true);
    play();armAuto();
  };
  /* Playback proof: play events, advancing time, YouTube state 1.
     Error handling follows the source structure: a single-source
     server reporting media-not-found/error is skipped immediately
     (its only source already answered); a multi-source server keeps
     a 10s floor so its internal sources can fail over — unless it
     reports every source failed, which also skips immediately.
     Cross-origin iframe text ("Media not found") cannot be read, so
     a silent single-source failure is caught by the short timeout. */
  const autoEvent=e=>{
    if(!frame.isConnected){window.removeEventListener('message',autoEvent);return;}
    let evServer=null,event='',time=null;
    if(e.origin==='https://embed.beamcube.top'&&e.data?.player==='beamcube'){
      evServer='beamcube';event=e.data.event;time=e.data.time;}
    else if(e.origin==='https://bingeapi.st'&&e.data?.source==='bingeapi_player'){
      evServer='binge';event=e.data.event;if(event==='time'||event==='seek')time=e.data.info;}
    else if(e.origin==='https://cinesrc.st'&&String(e.data?.type||'').startsWith('cinesrc:')){
      evServer='cinesrc';event=e.data.type.slice(8);time=e.data.currentTime;}
    else if(e.origin==='https://vidora.ac'&&e.data?.type==='PLAYER_EVENT'){
      evServer='vidora';event=e.data.data?.event||e.data.data?.player_status;
      time=e.data.data?.currentTime??e.data.data?.player_progress;}
    else if(/^https:\/\/([a-z0-9-]+\.)?autoembed\.me$/.test(e.origin)&&e.data?.type==='PLAYER_EVENT'){
      evServer='sahara';event=e.data.data?.event||e.data.data?.player_status;
      time=e.data.data?.currentTime??e.data.data?.player_progress;}
    else if(e.origin==='https://vidsrc.work'&&e.data?.type==='VIDSRC_PLAYER_EVENT'){
      evServer='comet';event=e.data.event;time=e.data.currentTime;}
    else if(e.origin==='https://www.viduki.net'){
      evServer='vidy';
      if(e.data?.type==='viduki:all-servers-failed')event='all-servers-failed';
      else if(e.data?.type==='MEDIA_DATA'){
        const vals=Object.values(e.data.data||{});
        const watched=vals.map(v=>v?.progress?.watched).find(v=>typeof v==='number');
        if(typeof watched==='number')time=watched;}
      else return;}
    else if(/youtube(-nocookie)?\.com$/.test((()=>{try{return new URL(e.origin).hostname}catch(err){return ''}})())){
      evServer='atlas';
      try{const d=typeof e.data==='string'?JSON.parse(e.data):e.data;
        if(d?.info?.playerState===1)event='play';
        if(d?.info?.playerState===2)event='pause';
        if(d?.event==='onError')event='error';}catch(err){}
    }
    else return;
    if(evServer!==server)return;
    if(event==='pause'||event==='ended'){overlay.setPlaying(false);return;}
    if(event==='play'||event==='playing'||(typeof time==='number'&&time>0.5)){
      if(bufferNote)bufferNote.hidden=true;
      /* Sahara (media-not-found screen) and Comet (black internal
         source cycling) can report play / a saved progress position
         without actually playing — that false proof stopped the
         chain and the skip never came. For these two, proof is
         advancing time across two samples; the hard deadline caps
         the wait either way. */
      if(autoOn&&['sahara','comet'].includes(server)){
        if(typeof time==='number'&&time>0.5){
          if(autoProof.server===server&&autoProof.time!=null&&time>=autoProof.time+0.4){
            autoSuccess();return;}
          autoProof={server,time};}
        return;}
      autoSuccess();return;}
    if(!autoOn)return;
    if(event==='all-servers-failed'){clearTimeout(autoTimer);autoNext('all-sources-failed');return;}
    if(/error|fail|not.?found|unavailable/i.test(String(event))){
      if(!MULTI_SOURCE_SERVERS.has(server)){
        clearTimeout(autoTimer);autoNext('media-not-found');return;}
      const waited=Date.now()-autoStartedAt;
      clearTimeout(autoTimer);
      autoTimer=setTimeout(()=>autoNext('error'),
        Math.max(0,Math.min(10000-waited,(autoDeadline||Date.now())-Date.now())));
    }
  };
  window.addEventListener('message',autoEvent);
  /* YouTube (Atlas) only sends playerState after a listening
     handshake; without it a playing Atlas looked like a failure. */
  frame.addEventListener('load',()=>{
    if(server!=='atlas')return;
    try{frame.contentWindow.postMessage(JSON.stringify(
      {event:'listening',id:'lumora-atlas',channel:'widget'}),
      'https://www.youtube-nocookie.com');}catch(e){}
  });
  /* Clicking inside the player blurs our window. On a multi-source
     server the viewer may be using its internal source picker, so
     give it more time instead of switching under their hands. A
     single-source server has no picker inside: no extension, the
     short wait keeps running. */
  let autoExtended=false;
  window.addEventListener('blur',()=>{
    if(!autoOn||autoPlaying||autoExtended||!frame.isConnected)return;
    if(document.activeElement!==frame)return;
    autoExtended=true;
    if(MULTI_SOURCE_SERVERS.has(server)){const before=autoDeadline;armAuto(true);
      serverToast(autoDeadline>before?`Giving ${serverName(server)} more time…`
        :`Trying ${serverName(server)} — next server is automatic…`,true);}
    else serverToast(`Trying ${serverName(server)}…`,true); /* single: no extension, deadline stands */
  });
  document.querySelectorAll('[data-server]').forEach(b => b.onclick = () => {
    const next = b.dataset.server;
    const inParty = document.getElementById('wp-room')?.hidden === false;
    /* Party owns the server: a guest (or host picking a non-party
       server) must never paint/toast a server that party sync then
       silently reverts — that was the Manual·Nebula vs Watch-on-Halo
       desync. Host party-server switches go through party sync. */
    if (inParty && window.__lumoraParty && !window.__lumoraParty.canPick(next)) {
      paintServerBtns();
      const hint=document.getElementById('server-hint');
      if(hint) hint.textContent=`Party · ${serverName(server)}`;
      serverToast(`Party stays on ${serverName(server)}`);
      return;
    }
    /* Manual choice wins: stop the auto chain immediately. */
    autoOn=false;autoPlaying=false;clearTimeout(autoTimer);
    serverToast(inParty ? `Party · ${serverName(next)}` : `Manual · ${serverName(next)}`);
    if (next === server && started && !inParty) { paintServerBtns(); return; }
    const pos = (!inParty && started && switchPos > 10 && Date.now() - switchAt < 20000) ? switchPos : null;
    const wasPaused = switchPaused === true;
    server = next; /* default server changes only in Settings */
    paintServerBtns();
    const hint=document.getElementById('server-hint'); if(hint) hint.textContent=inParty?`Party · ${serverName(server)}`:`Manual · ${serverName(server)}`;
    if (pos != null && server !== 'vidy') { play(pos, !wasPaused); seekAfterSwitch(pos, ++switchToken); }
    else { switchToken++; play(); }
    document.dispatchEvent(new CustomEvent('lumora-server-change',{detail:server}));
  });
  document.getElementById('atlas-try-sahara')?.addEventListener('click', () =>
    document.querySelector('[data-server="sahara"]')?.click());
  /* Season hover panel (approved mockup 2026-12-31): hovering the Season
     button shows every season as pills with that season's episodes beneath
     — picture, title and runtime, never bare numbers. Hovering a season
     pill previews its episodes; clicking an episode plays it. Touch uses
     tap-to-open. Playback/servers/party untouched. */
  if (seasons.length) {
    const wrap = document.getElementById('season-hover');
    const btn = document.getElementById('season-btn');
    const panel = document.getElementById('season-panel');
    const epsBox = document.getElementById('season-eps');
    const hoverCapable = matchMedia('(hover:hover) and (pointer:fine)').matches;
    const seasonCache = new Map();
    let previewSeason = season, paintToken = 0, closeTimer = 0, hideTimer = 0, pinned = false, suppressed = false;
    const fallbackEps = sn => {
      const count = seasons.find(x => x.season_number === sn)?.episode_count || 1;
      return Array.from({ length: count }, (_, i) => ({ episode_number: i + 1,
        name: 'Episode ' + (i + 1), still_path: null, runtime: null, air_date: '' }));
    };
    const loadSeason = sn => {
      if (!seasonCache.has(sn)) seasonCache.set(sn,
        tmdb(`/tv/${id}/season/${sn}`).then(d => (d.episodes || []).length ? d.episodes : fallbackEps(sn))
          .catch(() => fallbackEps(sn)));
      return seasonCache.get(sn);
    };
    const paintSeason = async sn => {
      previewSeason = sn;
      const token = ++paintToken;
      wrap.querySelectorAll('[data-season-pill]').forEach(b => {
        const on = +b.dataset.seasonPill === sn;
        b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
      });
      /* Preserve the episode area height while loading: collapsing it
         shrinks the upward panel and slides the pill out from under the
         pointer, which closed the panel mid-hover (caught in testing). */
      if (epsBox.offsetHeight > 80) epsBox.style.minHeight = Math.min(320, epsBox.offsetHeight) + 'px';
      epsBox.innerHTML = '<p class="season-note">Loading episodes…</p>';
      const eps = (await loadSeason(sn)).filter(ep => !ep.air_date || ep.air_date <= TODAY);
      if (token !== paintToken || !wrap.isConnected) return;
      epsBox.style.minHeight = '';
      epsBox.innerHTML = eps.length ? eps.map(ep => {
        const art = ep.still_path || m.backdrop_path || m.poster_path;
        const active = sn === season && ep.episode_number === episode;
        return `<button type="button" class="season-ep${active ? ' active' : ''}" data-ep-row="${ep.episode_number}" data-ep-season="${sn}" aria-current="${active}">
          <span class="season-ep-art">${art ? `<img draggable="false" loading="lazy" decoding="async" src="${IMG}w300${art}" alt="">` : ''}<span class="season-ep-play">${playSvg}</span></span>
          <span class="season-ep-meta"><span class="season-ep-title"><b>E${ep.episode_number}</b>${esc(ep.name || 'Episode ' + ep.episode_number)}</span>
          <small>${[ep.runtime ? ep.runtime + ' min' : '', ep.air_date ? new Date(ep.air_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '', ep.vote_average ? '★ ' + ep.vote_average.toFixed(1) : ''].filter(Boolean).join(' · ')}</small></span>
          ${active ? '<span class="season-ep-now">Now playing</span>' : ''}</button>`;
      }).join('') : '<p class="season-note">No episodes listed for this season yet.</p>';
      requestAnimationFrame(() => { if (typeof fitPanel === 'function') fitPanel(); });
      epsBox.querySelectorAll('[data-ep-row]').forEach(row => row.onclick = () => {
        season = +row.dataset.epSeason; episode = +row.dataset.epRow;
        document.getElementById('season-btn-label').textContent = 'Season ' + season;
        const label = document.getElementById('player-ep-label');
        if (label) label.textContent = `S${season} · E${episode}`;
        pinned = false; suppressed = true; closePanel(); btn.focus();
        switchPos = null; switchToken++;
        if (started) startAuto(); else setHashSilently(`#/watch/tv/${id}/${season}/${episode}`, false);
      });
    };
    /* Season panel ALWAYS opens upward (deterministic, Mohamed
       2027-01-01). Previous direction-by-measured-height logic kept
       failing in his Chrome: on first hover the episode box is still
       the small loading state, so desired height measured small and
       the panel chose downward; episodes then painted tall past the
       viewport bottom/footer. No direction choice anymore: fixed
       position, bottom anchored 12px above the Season button rect,
       height capped to min(70vh, space above the button), episodes
       scroll inside with no visible line, left clamped to viewport.
       Refit on open/paint/scroll/resize only re-anchors the bottom. */
    const fitPanel = () => {
      if (panel.hidden || !wrap.isConnected) return;
      const vv = window.visualViewport;
      const vw = vv ? vv.width : innerWidth, vh = vv ? vv.height : innerHeight;
      const br = btn.getBoundingClientRect(), gap = 12, margin = 12;
      /* Top limit clears the navbar (Mohamed 2027-01-01: panel opened
         upward but too tall, top above screen/behind navbar, upper
         season pills cut). Height is capped to the space above the
         button minus this navbar zone — never forced taller. */
      const topLimit = 104; /* nav pill top24 + height68 + gap */
      const width = Math.min(640, vw - margin * 2);
      const above = br.top - gap - topLimit;
      const below = vh - br.bottom - gap - margin;
      const down = above < 320 && below > above;
      const cap = Math.max(140, Math.min(vh * 0.7, down ? below : above));
      const pills = panel.querySelector('.season-pills');
      const pillsH = pills ? pills.offsetHeight : 0;
      const epsNatural = epsBox.scrollHeight || epsBox.offsetHeight || 160;
      const desired = pillsH + Math.min(epsNatural, 460) + 36;
      const height = Math.max(Math.min(160, cap), Math.min(cap, desired));
      panel.classList.add('up');
      panel.style.position = 'fixed';
      panel.style.width = width + 'px';
      panel.style.maxHeight = cap + 'px';
      panel.style.height = height + 'px';
      panel.style.left = Math.max(margin, Math.min(br.left, vw - width - margin)) + 'px';
      /* Explicit top anchoring: top >= 76 always, and because
         height <= above, bottom stays above the button. */
      panel.style.top = (down ? br.bottom + gap : Math.max(topLimit, br.top - gap - height)) + 'px';
      panel.style.bottom = 'auto';
      panel.classList.toggle('down', down); panel.classList.toggle('up', !down);
      panel.style.zIndex = '120';
      const epsMax = Math.max(60, height - pillsH - 36);
      epsBox.style.maxHeight = epsMax + 'px';
      if (parseFloat(epsBox.style.minHeight) > epsMax) epsBox.style.minHeight = epsMax + 'px';
      /* Final guard: measured panel top below the navbar and bottom
         above the button top, whatever rounding/scale did. */
      const r = panel.getBoundingClientRect();
      if (!down && (r.top < topLimit || r.bottom > br.top - 4)) {
        const shrink = Math.max(topLimit - r.top, r.bottom - (br.top - gap), 0);
        const h2 = Math.max(120, height - shrink);
        panel.style.height = h2 + 'px';
        panel.style.maxHeight = h2 + 'px';
        panel.style.top = Math.max(topLimit, br.top - gap - h2) + 'px';
        const epsMax2 = Math.max(60, h2 - pillsH - 36);
        epsBox.style.maxHeight = epsMax2 + 'px';
        if (parseFloat(epsBox.style.minHeight) > epsMax2) epsBox.style.minHeight = epsMax2 + 'px';
      }
    };
    let fitRaf = 0;
    const queueFit = () => { if (!fitRaf) fitRaf = requestAnimationFrame(() => { fitRaf = 0; fitPanel(); }); };
    addEventListener('resize', queueFit);
    addEventListener('scroll', queueFit, { passive: true, capture: true });
    if (window.visualViewport) visualViewport.addEventListener('resize', queueFit);
    const openPanel = () => {
      clearTimeout(closeTimer); clearTimeout(hideTimer);
      const wasHidden = panel.hidden;
      if (wasHidden) { panel.hidden = false; previewSeason = season;
        fitPanel();
        requestAnimationFrame(() => { fitPanel(); panel.classList.add('open'); }); }
      else { fitPanel(); panel.classList.add('open'); }
      btn.setAttribute('aria-expanded', 'true');
      /* Paint only on actual open: repainting on every focusin/mouseenter
         destroyed the episode row mid-click, so the click never landed. */
      if (wasHidden || !epsBox.querySelector('[data-ep-row]')) paintSeason(previewSeason);
      /* Refit after episodes paint / images settle so the fixed panel
         can never end up below the viewport (repeat-flaw guard). */
      [60, 300, 700].forEach(ms => setTimeout(queueFit, ms));
    };
    const closePanel = () => {
      clearTimeout(closeTimer);
      panel.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!panel.classList.contains('open')) panel.hidden = true; }, 190);
    };
    const scheduleClose = () => {
      if (pinned) return;
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (!wrap.contains(document.activeElement) || document.activeElement === btn) closePanel();
      }, 180);
    };
    wrap.addEventListener('mouseenter', () => { if (hoverCapable && !suppressed) openPanel(); });
    wrap.addEventListener('mouseleave', () => { suppressed = false; scheduleClose(); });
    wrap.addEventListener('focusin', () => { if (!suppressed) openPanel(); });
    wrap.addEventListener('focusout', e => { if (!wrap.contains(e.relatedTarget)) { pinned = false; closePanel(); } });
    btn.onclick = () => {
      if (panel.hidden || !panel.classList.contains('open')) { pinned = true; suppressed = false; openPanel(); }
      else if (pinned) { pinned = false; suppressed = true; closePanel(); }
      else pinned = true;
    };
    wrap.addEventListener('keydown', e => {
      if (e.key === 'Escape') { pinned = false; suppressed = true; closePanel(); btn.focus(); }
    });
    document.addEventListener('click', e => {
      if (!wrap.isConnected) return;
      if (!wrap.contains(e.target) && !panel.hidden) { pinned = false; closePanel(); }
    });
    wrap.querySelectorAll('[data-season-pill]').forEach(pill => {
      const sn = +pill.dataset.seasonPill;
      pill.addEventListener('mouseenter', () => { if (hoverCapable && previewSeason !== sn) paintSeason(sn); });
      pill.onclick = e => { e.stopPropagation(); pinned = true; paintSeason(sn); };
    });
    loadSeason(season); /* prefetch so the first hover is instant */
  }
  paintServerBtns();
  document.getElementById('player-gate').onclick = () => { if (partyActive()) play(); else startAuto(); };
  wireWatchParty({ type, id, title: titleOf(m),
    getSeasonEpisode: () => ({ season, episode }),
    getServer: () => server,
    usePartyServer: (id2, startAt, autoplay) => { const changed = server !== id2; server = id2;
      autoOn=false; clearTimeout(autoTimer); paintServerBtns();
      const hint = document.getElementById('server-hint');
      if (hint) hint.textContent = `Party · ${serverName(server)}`;
      if (!started || changed || startAt != null) play(startAt, autoplay); },
    syncServerUi: label => { paintServerBtns();
      const hint = document.getElementById('server-hint');
      if (hint) hint.textContent = label || `Manual · ${serverName(server)}`; },
    frame });
}

/* ---------- Watch Party (in-player, mockup v2) ----------
   Rooms/chat/sync state: existing Supabase party service (publishable key).
   Party servers: Eclipse, Halo and Nova (all document postMessage
   play/pause/seek commands = true host sync; Halo is the most stable,
   proven in Mohamed's Chrome). Aurora/Nebula have no command channel,
   so parties created there start on Halo. The party server travels in
   the invite link (?ps=) and a hidden chat marker so code-joiners
   follow the host. Backend provider value is transport only. */
const WP_URL = 'https://gqjgmniwvqcpsurzmbet.supabase.co';
const WP_KEY = 'sb_publishable_74MGBFkvRcyd_uoJ1DLSnQ_yj4ap7mg';
function wireWatchParty(ctx) {
  const $ = x => document.getElementById(x);
  const pill = $('wp-pill'), panel = $('wp-panel'), count = $('wp-pill-count');
  if (!pill || !panel) return;
  const P = { client: null, channel: null, code: '', snap: null, host: false, busy: false,
    timers: [], offset: 0, partyServer: 'beamcube', lastRoomPlaying: null, lastResync: 0, localTime: null, localPaused: null, localAt: 0, resyncPending: false, lastSync: 0, lastSeek: 0, lastCmd: 0, ignoreUntil: 0, pausedFixes: 0, pausedLoadT: null, pausedLoadAt: 0, msgKey: '', chatPrimed: false, pending: [],
    advanceAt: 0, prevTime: null, lastTarget: null, lastTargetAt: 0, memberKey: '', pendingSeek: null, seekTries: 0, lastFollowEv: 0, prePartyServer: null, warned: false };
  const alive = () => document.body.contains(panel);
  window.__lumoraParty = { canPick: id2 => !!P.code && P.host && PARTY_SERVERS.includes(id2) };
  const every = (ms, fn) => P.timers.push(setInterval(() => { if (!alive()) return cleanup(); fn(); }, ms));
  function cleanup() { P.timers.forEach(clearInterval); P.timers = [];
    if (P.client && P.channel) P.client.removeChannel(P.channel); P.channel = null;
    window.removeEventListener('message', onPlayerEvent);
    window.removeEventListener('scroll', onPartyScroll); window.removeEventListener('wheel', onPartyScroll);
    window.removeEventListener('touchmove', onPartyScroll); window.removeEventListener('pointermove', onPartyMove); }
  let closeAnim = 0;
  const setOpen = open => { pill.setAttribute('aria-expanded', String(open));
    clearTimeout(closeAnim);
    if (open) { panel.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => { panel.classList.add('open');
        const box = $('wp-chat'); if (box) box.scrollTop = box.scrollHeight; })); }
    else { panel.classList.remove('open');
      /* Let the quick fade/slide-out finish before hiding. */
      closeAnim = setTimeout(() => { if (!panel.classList.contains('open')) panel.hidden = true; }, 190); } };
  /* Hover showcase (Mohamed): on hover-capable pointers the card opens
     the moment the pill is hovered and disappears when the pointer
     leaves pill + card — no click. Quick smooth animation (CSS .18s).
     A short leave delay bridges the gap between pill and card. The card
     never closes while focus is inside it (typing chat / invite code),
     and touch devices keep the click toggle untouched. */
  const hoverable = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
  let leaveTimer = 0, partySuppress = false, partyScrollHold = false;
  const onPartyScroll = () => { if (!panel.hidden) partyScrollHold = true; };
  const onPartyMove = e => { if (!partyScrollHold) return; partyScrollHold = false;
    const inside = el => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
    if (!inside(pill) && !inside(panel)) hoverClose(); };
  window.addEventListener('scroll', onPartyScroll, { passive: true });
  window.addEventListener('wheel', onPartyScroll, { passive: true });
  window.addEventListener('touchmove', onPartyScroll, { passive: true });
  window.addEventListener('pointermove', onPartyMove, { passive: true });
  const preWarn = () => { if (P.code) return; const cur = ctx.getServer();
    showError(PARTY_SERVERS.includes(cur) ? '' :
      `Watch Party sync needs Halo — creating a room switches from ${serverName(cur)} to Halo. Your server returns when you leave.`); };
  const hoverOpen = () => { if (partySuppress) return; clearTimeout(leaveTimer);
    if (panel.hidden) { setOpen(true); preWarn(); client().catch(() => {}); } };
  const hoverClose = () => { if (P.code || partyScrollHold) return; /* in-room: page scroll moves panel under a stationary pointer and fires pointerleave — never collapse the room on scroll */
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if (!P.code && !partyScrollHold && !panel.contains(document.activeElement)) setOpen(false); }, 180); };
  if (hoverable) {
    pill.addEventListener('pointerenter', hoverOpen);
    pill.addEventListener('pointerleave', hoverClose);
    panel.addEventListener('pointerenter', () => clearTimeout(leaveTimer));
    panel.addEventListener('pointerleave', hoverClose);
    panel.addEventListener('focusout', () => setTimeout(() => {
      if (!P.code && !partyScrollHold && !panel.contains(document.activeElement) && !panel.matches(':hover')) setOpen(false); }, 0));
  }
  $('wp-close').onclick = e => { e.stopPropagation(); partySuppress = true; setOpen(false); pill.focus(); };
  pill.addEventListener('pointerleave', () => { partySuppress = false; });
  panel.addEventListener('pointerleave', () => { partySuppress = false; });
  pill.onclick = () => { partySuppress = false; if (hoverable && !P.code) { hoverOpen(); return; }
    setOpen(panel.hidden); if (!panel.hidden) client().catch(() => {}); };
  /* Initial-sync speed: fetch/parse the party SDK while the viewer is
     still deciding, and warm sign-in on intent (hover/focus) — Join then
     pays only the join RPC + embed load, not the whole serial stack. */
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1200));
  idle(() => { if (alive()) loadSdk().catch(() => {}); });
  const warm = () => client().catch(() => {});
  pill.addEventListener('pointerenter', warm, { once: true });
  pill.addEventListener('focus', warm, { once: true });
  $('wp-code').addEventListener('focus', warm, { once: true });
  const fsBtn = $('wp-fs'), boxEl = $('player-box');
  if (fsBtn && boxEl) fsBtn.onclick = () => { if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});
    else boxEl.requestFullscreen?.().catch(()=>{}); };
  document.addEventListener('fullscreenchange', () => {
    if (boxEl) boxEl.classList.toggle('is-fullscreen', !!document.fullscreenElement);
  });
  const showError = t => { $('wp-error').textContent = t || ''; };
  const myName = () => displayName(currentProfile().name, 'Guest').slice(0, 32);
  const normCode = v => { const c = String(v || '').trim().replace(/[\s-]/g, '').toUpperCase();
    if (/^[0-9A-F]{20}$/.test(c)) return c;
    try { const u = new URL(String(v).trim(), location.href);
      return normCode(u.searchParams.get('party') || new URLSearchParams(u.hash.slice(1)).get('party') || ''); }
    catch (e) { return ''; } };
  let sdkP;
  const loadSdk = () => window.supabase ? Promise.resolve() : (sdkP ||= new Promise((res, rej) => {
    /* Reuse the early invite preload tag if viewWatch already started it. */
    let s = document.querySelector('script[data-wp-sdk]');
    if (!s) { s = document.createElement('script'); s.src = 'vendor/supabase-2.119.2.js';
      s.dataset.wpSdk = '1'; document.head.appendChild(s); }
    if (window.supabase) return res();
    s.addEventListener('load', () => res());
    s.addEventListener('error', () => rej(new Error('Party client unavailable'))); }));
  async function client() {
    if (P.client) return P.client;
    await loadSdk();
    const c = window.supabase.createClient(WP_URL, WP_KEY, { auth: { storage: sessionStorage,
      storageKey: 'lumora_party_auth_v1', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    let r = await c.auth.getSession();
    if (!r.data.session) { r = await c.auth.signInAnonymously(); if (r.error) throw r.error; }
    /* Realtime auth is only needed for the private channel, not for the
       join/create RPC — keep it off the initial-sync critical path.
       subscribe() awaits P.authReady before joining the channel. */
    P.authReady = c.realtime.setAuth(r.data.session.access_token).catch(() => {});
    return (P.client = c);
  }
  const rpc = async (name, params) => { const r = await (await client()).rpc(name, params);
    if (r.error) throw r.error; return r.data; };
  const psParam = new URLSearchParams(location.search).get('ps');
  async function begin(action, code) {
    /* Party on Eclipse/Halo/Nova — all accept seek/play/pause commands,
       so sync/resync truly jump. Aurora/Nebula have no command channel
       (Aurora reloads even land on old saved progress), so a party
       created there starts on Halo, the most stable party server.
       Joiners start from the invite ps hint; the host marker in the
       join snapshot then confirms the real server before first load. */
    P.prePartyServer = ctx.getServer();
    P.partyServer = action === 'create'
      ? (PARTY_SERVERS.includes(ctx.getServer()) ? ctx.getServer() : 'beamcube')
      : (Object.keys(PARTY_NAMES).find(k => PARTY_NAMES[k] === psParam) || 'beamcube');
    if (P.busy || P.code) return;
    P.busy = true;
    /* Warn BEFORE switching (was cleared instantly by showError('')). */
    P.warn = action === 'create' && P.partyServer !== P.prePartyServer
      ? `Watch Party sync needs ${serverName(P.partyServer)} — switching from ${serverName(P.prePartyServer)} for the room. Your server returns when you leave.` : '';
    showError(P.warn);
    $('wp-create').textContent = 'Connecting…';
    $('wp-join').textContent = 'Joining…'; $('wp-join').disabled = true; $('wp-create').disabled = true;
    try {
      const se = ctx.getSeasonEpisode();
      const snap = action === 'create'
        ? await rpc('zeus_party_create', { p_name: myName(), p_provider: 'bingeapi', p_media_type: ctx.type,
            p_tmdb_id: ctx.id, p_season: se.season, p_episode: se.episode, p_title: ctx.title })
        : await rpc('zeus_party_join', { p_code: code, p_name: myName() });
      if (!snap || !snap.room) throw new Error('Party response was incomplete.');
      const room = snap.room;
      if (String(room.tmdb_id) !== String(ctx.id) || room.media_type !== ctx.type) {
        location.href = `${location.pathname}?party=${room.code}#/watch/${room.media_type}/${room.tmdb_id}` +
          (room.media_type === 'tv' ? `/${room.season}/${room.episode}` : ''); return; }
      enter(snap);
    } catch (e) { showError(/fetch|network/i.test(e.message || '') ? 'Could not reach the party service.' :
      String(e.message || 'Something went wrong.').slice(0, 160)); }
    finally { P.busy = false; $('wp-create').textContent = 'Create room';
      $('wp-join').textContent = 'Join'; $('wp-join').disabled = false; $('wp-create').disabled = false; }
  }
  /* Host's party server from the hidden chat marker, or null. */
  function markerServer(msgs) {
    const mk = [...(msgs || [])].reverse()
      .find(m => String(m.body || '').startsWith('⚙party-server:'));
    if (!mk) return null;
    const name = mk.body.slice(MARKER.length).trim();
    return Object.keys(PARTY_NAMES).find(k => PARTY_NAMES[k] === name) || 'beamcube'; }
  function enter(snap) {
    P.code = snap.room.code;
    try{ sessionStorage.setItem('lumora_party_restore', JSON.stringify({code:P.code,ps:PARTY_NAMES[P.partyServer]||'halo',type:ctx.type,id:String(ctx.id),at:Date.now()})); }catch(e){} P.snap = snap; P.host = snap.you === snap.room.host_id;
    /* Initial-sync speed: resolve the host's server from the join
       snapshot BEFORE the first embed load. A code-joiner previously
       loaded the guessed server, then apply() saw the marker and
       reloaded the real one — two embed loads before sync. */
    if (!P.host) P.partyServer = markerServer(snap.messages) || P.partyServer;
    const sn = Date.parse(snap.server_now);
    if (Number.isFinite(sn)) P.offset = sn - Date.now();
    $('wp-entry').hidden = true; $('wp-room').hidden = false;
    const notice = $('wp-notice'); if (notice) { notice.textContent = P.warn || ''; notice.hidden = !P.warn; }
    $('wp-room-code').textContent = P.code.match(/.{1,4}/g).join(' · '); $('wp-room-code').title = 'Tap to copy code';
    /* Guest starts AT the host's moment (Halo start= / Aurora startAt),
       never at 0 waiting for a sync command that may never come — and
       paused when the host is paused, never autoplaying past them. */
    P.localTime = null; P.localAt = 0; P.lastSeek = 0; P.lastCmd = 0; P.lastResync = Date.now();
    P.advanceAt = 0; P.prevTime = null; P.lastTarget = null; P.lastTargetAt = 0; P.memberKey = ''; P.pendingSeek = null; P.seekTries = 0;
    P.resyncPending = !P.host;
    if (!P.host && snap.room.playing) P.pendingSeek = { t: target(), playing: true, at: Date.now(), issuedAt: 0 };
    P.localPaused = (!P.host && !snap.room.playing) ? true : null;
    P.ignoreUntil = P.host ? 0 : Date.now() + 1200; P.pausedFixes = 0;
    /* Latch the exact paused load: once a guest has been loaded paused at
       the host's moment, provider noise must never reload it (spinner). */
    P.pausedLoadT = (!P.host && !snap.room.playing) ? target() : null;
    P.pausedLoadAt = Date.now();
    P.lastRoomPlaying = snap.room.playing;
    /* Playing host: load a few seconds ahead of the join moment — the
       embed needs seconds to start, and loading at the exact join
       timestamp left the guest permanently that far behind (drift
       correction deliberately ignores small gaps). Paused: exact. */
    ctx.usePartyServer(P.partyServer,
      P.host ? (ctx.getServer() === P.partyServer ? undefined : (P.localTime ?? target())) : target() + (snap.room.playing ? 3 : 0), !!snap.room.playing);
    markPartySync(true);
    apply(snap);
    LumoraSound.play('party'); /* successful create/join only */
    subscribe();
    if (P.host) sendMarker();
    if (!P.host) setTimeout(() => { if (alive() && P.code) refresh(); }, 700);
    every(1500, refresh);
    every(18000, () => rpc('zeus_party_heartbeat', { p_code: P.code }).catch(() => {}));
    setOpen(true);
  }
  function markPartySync(on) {
    /* Server list always shows party status (Eclipse/Nova 'Party sync',
       Halo 'Party · Most stable') — restore those exact labels. */
    SERVERS.forEach(([id2,,state]) => {
      if (id2 === 'atlas') return; /* Atlas label/dot is title-specific */
      const btn = document.querySelector(`[data-server="${id2}"] small`);
      if (btn) btn.innerHTML = '<span class="server-state-dot' + (state.includes('Slow') ? ' slow' : '') +
        '" aria-hidden="true"></span>' + state; }); }
  const MARKER = '⚙party-server:';
  function sendMarker() { rpc('zeus_party_chat', { p_code: P.code,
    p_body: MARKER + (PARTY_NAMES[P.partyServer] || 'halo') }).catch(() => {}); }
  document.addEventListener('lumora-server-change', e => {
    if (!P.code) return;
    /* Host may switch the party between Eclipse/Halo/Nova mid-room:
       guests follow via the marker. Picking Aurora/Nebula (no commands),
       or a guest picking anything else, returns to the party server at
       the host moment instead of diverging. */
    if (P.host && PARTY_SERVERS.includes(e.detail) && e.detail !== P.partyServer) {
      P.partyServer = e.detail; sendMarker();
      ctx.usePartyServer(e.detail, P.localTime ?? target(), !!(P.snap && P.snap.room.playing));
    } else if (e.detail !== P.partyServer) ctx.usePartyServer(P.partyServer,
      P.host ? (P.localTime ?? target()) : target(), !!(P.snap && P.snap.room.playing)); });
  async function subscribe() {
    const c = await client(); await P.authReady; if (!alive() || !P.code) return;
    P.channel = c.channel('zeus-party:' + P.code, { config: { private: true } })
      .on('broadcast', { event: 'changed' }, () => refresh()).subscribe();
  }
  let refreshing = false;
  async function refresh() {
    if (!P.code || refreshing) return; refreshing = true;
    const t0 = Date.now();
    try { const snap = await rpc('zeus_party_snapshot', { p_code: P.code });
      const sn = Date.parse(snap.server_now);
      if (Number.isFinite(sn)) P.offset = sn - (t0 + Date.now()) / 2;
      apply(snap);
    } catch (e) { /* polling retries */ } finally { refreshing = false; }
  }
  const avatarFor = m => { if (m.id === P.snap?.you || m.name === myName()) { const a = currentProfile().avatar; if (a) return avatarUrl(a); }
    let h = 0; for (const c of String(m.name || 'Guest')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return avatarUrl('avatars/avatar-' + (h % 8 + 1) + '.svg'); };
  function renderChat(msgs) {
    const all = [...(msgs || P.snap?.messages || []), ...P.pending].filter(m => !String(m.body||'').startsWith(MARKER));
    const key = all.map(m => m.id || m.tmp).join(',');
    if (key === P.msgKey) return;
    const oldKeys = new Set(P.msgKey ? P.msgKey.split(',') : []);
    const incoming = P.chatPrimed && msgs && all.some(m =>
      m.id && !oldKeys.has(String(m.id)) && !m.tmp && (m.name || '') !== myName());
    P.msgKey = key;
    if (msgs) P.chatPrimed = true;
    if (incoming) LumoraSound.play('message');
    const box = $('wp-chat'); if (!box) return;
    /* Chat scroll: follow new messages only when already near the
       bottom (or own pending send) — never yank a reader of history. */
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 72;
    const ownPending = all.some(m => m.tmp);
    box.innerHTML = all.length ? all.map(m =>
      `<p${m.tmp ? ' class="wp-pending"' : ''}><b>${esc(m.name || 'Guest')}</b> ${esc(m.body || '')}${m.tmp ? ' <span class="wp-tick">✓</span>' : ''}</p>`).join('')
      : '<p class="wp-chat-empty">No messages yet — say hello to the room.</p>';
    if (nearBottom || ownPending || !oldKeys.size)
      requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; }); }
  function apply(snap) {
    if (!snap || !snap.room || snap.room.code !== P.code) return;
    if (snap.room.ended) return finish('This party has ended.');
    P.snap = snap; P.host = snap.you === snap.room.host_id;
    const members = (snap.members || []).filter(m => m.online);
    count.hidden = false; count.textContent = members.length + ' watching';
    const msgs = snap.messages || [];
    P.pending = P.pending.filter(pm => !msgs.some(m => m.body === pm.body && (m.name || '') === pm.name));
    renderChat(msgs);
    if (!P.host) { const want = markerServer(msgs);
      if (want && want !== P.partyServer) { P.partyServer = want; P.localTime = null; P.localAt = 0;
        P.advanceAt = 0; P.prevTime = null; P.lastTarget = null; P.pendingSeek = null; P.seekTries = 0;
        P.resyncPending = true; P.lastResync = Date.now(); P.ignoreUntil = Date.now() + 1200;
        P.localPaused = snap.room.playing ? null : true; P.pausedFixes = 0;
        if (snap.room.playing) P.pendingSeek = { t: target(), playing: true, at: Date.now(), issuedAt: 0 };
        P.pausedLoadT = snap.room.playing ? null : target(); P.pausedLoadAt = Date.now();
        ctx.usePartyServer(want, target() + (snap.room.playing ? 3 : 0), !!snap.room.playing); }
      follow(); }
    /* Honest sync label, computed AFTER follow(): 'In sync' only when this
       guest is proven near the host moment in the right play state. It was
       hardcoded for every guest, so it claimed sync while drifted/buffering.
       Other guests' positions are unknown here, so they read 'Watching'.
       Re-render only when members or this status actually change. */
    const myStatus = syncStatus();
    /* Resync row (approved mockup): guests only — the host IS the
       moment. Label follows the real drift; button always available. */
    const rRow = $('wp-resync-row');
    if (rRow) { rRow.hidden = P.host;
      if (!P.host) { const drift = P.localTime == null ? null : P.localTime - target();
        $('wp-resync-title').textContent = drift == null ? 'Syncing with the host'
          : drift < -3 ? "You're behind the host"
          : drift > 3 ? "You're ahead of the host" : "You're in sync"; } }
    const memberKey = members.map(m => (m.id || m.name) + (m.host ? ':h' : '')).join(',') + '|' + myStatus;
    if (memberKey !== P.memberKey) { P.memberKey = memberKey;
    $('wp-members').innerHTML = members.map(m => `<li class="wp-member">
      <span class="wp-avatar"><img src="${avatarFor(m)}" alt="" loading="lazy"></span>
      <span class="wp-member-text"><b>${esc(m.name || 'Guest')}${m.host ? ' <em class="wp-host">HOST</em>' : ''}</b>
      </span>
      <span class="wp-sync"><i></i>${m.host ? 'Live' : m.id === snap.you ? myStatus : 'Watching'}</span></li>`).join(''); }
  }
  function syncStatus() {
    if (P.host || !P.snap) return 'Live';
    const playing = !!P.snap.room.playing;
    if (P.localTime == null) return (P.pendingSeek || P.resyncPending) ? 'Syncing…' : 'Joining…';
    const drift = Math.abs(P.localTime - target());
    if (drift <= 3 && P.localPaused === !playing &&
        (!playing || (P.localAt && Date.now() - P.localAt < 10000))) return 'In sync';
    if (playing && P.localPaused === false && !(P.advanceAt && Date.now() - P.advanceAt < 4000))
      return 'Buffering…';
    return 'Syncing…'; }
  const target = () => { const r = P.snap.room; let t = Number(r.position_seconds) || 0;
    if (r.playing) { const u = Date.parse(r.state_updated_at);
      if (Number.isFinite(u)) t += Math.max(0, (Date.now() + P.offset - u) / 1000); } return t; };
  const cmd = (command, time) => { try { const w = ctx.frame.contentWindow;
    if (P.partyServer === 'binge') w.postMessage(
      { source: 'bingeapi_player_command', command, ...(time != null ? { value: time } : {}) }, 'https://bingeapi.st');
    else if (P.partyServer === 'cinesrc') w.postMessage(
      { type: 'cinesrc:command', command, args: time != null ? [time] : [] }, 'https://cinesrc.st');
    else w.postMessage(
      { player: 'beamcube', command, ...(time != null ? { time } : {}) }, 'https://embed.beamcube.top');
    } catch (e) {} };
  function follow() {
    if (!P.snap || P.host) return;
    const now = Date.now(), t = target(), playing = !!P.snap.room.playing;
    const stateChanged = P.lastRoomPlaying !== null && P.lastRoomPlaying !== playing;
    /* Buffering root cause (guest buffers a lot): a guest that buffers
       falls behind, drift then triggered a full reload (Aurora) or a
       seek (Halo), which throws away everything already buffered and
       starts buffering again from zero — a permanent loop. A correction
       must therefore NEVER fire while the guest is buffering (position
       not advancing), and small drift is left alone: a few seconds
       behind with a healthy buffer beats exact-but-rebuffering.
       Only a real host seek (target jumps) corrects immediately. */
    const smooth = P.advanceAt && now - P.advanceAt < 4000;
    let hostSeeked = false;
    if (P.lastTarget != null && P.lastTargetAt) {
      const expected = P.lastTarget + (playing && P.lastRoomPlaying ? (now - P.lastTargetAt) / 1000 : 0);
      hostSeeked = Math.abs(t - expected) > 8;
    }
    P.lastTarget = t; P.lastTargetAt = now;
    /* ROOT CAUSE (guest didn't follow host seek/play): hostSeeked was
       one-shot — computed on a single poll, then lastTarget moved on.
       If that poll was blocked (guest buffering, resyncPending, throttle)
       the seek was forgotten forever, and the drift fallback deliberately
       never fires for a buffering guest. A host seek is now a PERSISTENT
       pending correction, cleared only by proof the guest landed near
       the host moment in the right state. Explicit host seeks override
       the buffering guard: the guest's buffer is at the old position and
       is worthless after a seek. Drift-only corrections keep every
       anti-buffering protection below. */
    const provenNear = P.localTime != null && Math.abs(P.localTime - t) <= 3 &&
      P.localPaused === !playing && (!playing || (P.localAt && now - P.localAt < 10000));
    if (hostSeeked && !provenNear) {
      P.pendingSeek = { t, playing, at: now, issuedAt: 0 }; P.seekTries = 0; }
    if (stateChanged && playing && !provenNear && !P.pendingSeek) {
      /* Host pressed play (often right after a seek): if the guest is not
         proven playing at the host moment, that is a pending correction
         too — it must not be consumed by one blocked poll. */
      P.pendingSeek = { t, playing, at: now, issuedAt: 0 }; P.seekTries = 0; }
    if (P.pendingSeek && provenNear) { P.pendingSeek = null; P.seekTries = 0; }
    if (P.pendingSeek && P.pendingSeek.playing !== playing && !playing) {
      /* Host paused again before the seek landed: paused branch owns it. */
      P.pendingSeek = null; P.seekTries = 0; }
    /* Reload guest embed at host moment with correct autoplay permission.
       Stale events from the replaced iframe are ignored briefly so they
       cannot trigger a second reload. Position is NOT preset: only a real
       player event may prove where the guest actually landed. */
    const reload = () => { P.lastResync = now; P.resyncPending = true;
      if (P.pendingSeek) { P.pendingSeek.issuedAt = now; P.seekTries++; }
      P.localTime = null; P.localAt = 0; P.advanceAt = 0; P.prevTime = null;
      P.localPaused = playing ? null : true;
      P.pausedLoadT = playing ? null : t; P.pausedLoadAt = now;
      P.lastRoomPlaying = playing; P.ignoreUntil = now + 2500;
      ctx.usePartyServer(P.partyServer, t, playing); };
    if (P.partyServer === 'vidora') {
      /* Aurora: events out, no commands in — reload is the only resync.
         A paused guest is loaded ONCE at the exact host moment and that
         load is latched. Provider noise after it — a pre-seek 0:00
         timeupdate, a spurious play before the browser rejects autoplay,
         "Unable to play media" — must never reload it: every reload is
         the visible spinner / 0:00 cycle, and the guest was already
         paused exact. Only settled proof may spend ONE corrective
         reload: a position report arriving >8s after the paused load
         (not pre-seek noise) that is still far from the host moment. */
      const mismatch = P.localPaused === null || P.localPaused === playing;
      const fresh = P.localAt && now - P.localAt < 10000;
      if (!playing) {
        const latched = P.pausedLoadT != null && Math.abs(P.pausedLoadT - t) <= 2.5;
        if (!latched) {
          /* Host just paused, or seeked while paused to a new moment:
             load paused there once (latched by reload). */
          if (now - P.lastResync > 3000) { P.pausedFixes = 0; reload(); }
          return; }
        P.lastRoomPlaying = playing;
        /* ROOT CAUSE (guest settled 2min ahead of paused host, never
           corrected): settled proof required a position EVENT arriving
           >8s after the paused load. A guest that landed far ahead
           early and then settled paused goes silent — its last event
           is inside the 8s window, so proof never qualified and the
           guest stayed ahead forever. Settled means the LOAD is old
           (>8s, correction throttled to >12s) and the last position
           reported by this load is far — silence after landing far
           is itself the settled proof. Each corrective reload must
           earn its own settled proof, so this cannot spinner-loop;
           cap raised 1 -> 3 because one corrective landing far again
           previously stranded the guest permanently. */
        const settledFar = P.localTime != null && P.localAt > P.pausedLoadAt &&
          now - P.pausedLoadAt > 8000 &&
          Math.abs(P.localTime - t) > (P.localPaused === false ? 4 : 2.5);
        if (settledFar && P.pausedFixes < 3 && now - P.lastResync > 12000) {
          P.pausedFixes++; reload(); }
        else if (!settledFar && P.localTime != null && Math.abs(P.localTime - t) <= 2.5)
          P.pausedFixes = 0;
        return; }
      P.pausedFixes = 0;
      if (stateChanged && mismatch) {
        if (now - P.lastResync > 3000) reload();
        return; }
      if (stateChanged) P.lastRoomPlaying = playing;
      if (P.pendingSeek) {
        const ps = P.pendingSeek;
        if (!ps.issuedAt) {
          /* Explicit host seek/play: reload at the host moment even if
             the guest is buffering or a resync is still pending — waiting
             for smooth proof is exactly what lost the seek before. */
          if (now - P.lastResync > 3000 || now - ps.at > 6000) reload();
          return; }
        /* AUTOMATIC resync, no button, no try cap (guest 5min behind
           forever): the old cap of 2 tries stranded the guest — once
           spent, pendingSeek returned early on every poll and blocked
           the drift branch below permanently. Retries now continue
           with backoff (12s, 24s, 48s, then 60s) while far proof
           persists; provenNear above is the only exit. Freshness is
           not required: a buffering guest's last position may be
           stale, but stale-and-5min-behind is still proof. */
        const settledFar = P.localTime != null && P.localAt > ps.issuedAt + 8000 &&
          Math.abs(P.localTime - t) > 4;
        const noProof = P.localAt <= ps.issuedAt && now - ps.issuedAt > 20000;
        const wait = Math.min(60000, 12000 * 2 ** Math.max(0, P.seekTries - 1));
        if ((settledFar || noProof) && now - ps.issuedAt > wait &&
            now - P.lastResync > wait) reload();
        return; }
      /* Playing drift: small drift reloads ONLY when far (>12s), smooth
         and fresh, at most once a minute (anti-buffering-loop). But
         HUGE drift (>30s — guest minutes behind) overrides every
         guard: the anti-buffering rule was absolute, so a buffering
         guest fell further and further behind and NEVER resynced
         automatically. A buffer minutes behind the host is worthless;
         reload at the host moment, at most every 20s, no button. */
      const gap = P.localTime != null ? Math.abs(P.localTime - t) : 0;
      const huge = gap > 30;
      const drift = gap > 12 && (huge || P.localPaused === true ||
        (P.localPaused === false && fresh && smooth && !P.resyncPending));
      if (drift && now - P.lastResync > (huge ? 20000 : 60000)) reload();
      return; }
    /* Eclipse/Halo/Nova: documented commands. Host pause is enforced at once (seek to
       host moment + pause, no throttle inherited from earlier commands);
       host play reloads with autoplay permission restored, because the
       paused guest iframe deliberately has none. */
    if (stateChanged) {
      P.lastRoomPlaying = playing;
      if (playing) {
        /* Already playing at the host moment: no reload (that would throw
           away a healthy buffer). Playing far away: seek via pendingSeek
           below. Paused/unknown: reload restores autoplay permission. */
        if (P.localPaused === false && P.pendingSeek) { /* fall through */ }
        else if (P.localPaused === false) return;
        else { reload(); return; } }
      else { cmd('seek', t); cmd('pause'); P.lastSeek = now; P.lastCmd = now;
        P.pausedFixes = 0; return; } }
    if (playing && P.pendingSeek) {
      const ps = P.pendingSeek;
      const freshFar = P.localTime != null && P.localAt > ps.issuedAt &&
        Math.abs(P.localTime - t) > 6;
      const noProof = ps.issuedAt && P.localAt <= ps.issuedAt && now - ps.issuedAt > 15000;
      /* No try cap: capped retries stranded a far guest permanently
         (pendingSeek blocked the drift branch). Backoff instead. */
      const wait = Math.min(60000, 8000 * 2 ** Math.max(0, P.seekTries - 1));
      if ((!ps.issuedAt && now - P.lastSeek > 1000) ||
          (ps.issuedAt && (freshFar || noProof) && now - ps.issuedAt > wait)) {
        /* Explicit host seek: seek now even if buffering — the buffered
           position is the old one. Retried only on fresh far proof. */
        cmd('seek', t); if (P.localPaused !== false) cmd('play');
        ps.issuedAt = now; P.seekTries++; P.lastSeek = now; P.lastCmd = now; }
      return; }
    if (!playing && P.localPaused === false) {
      if (now - P.lastCmd > 3000) { cmd('pause'); P.lastCmd = now; }
      if ((P.localTime == null || Math.abs(P.localTime - t) > 1) && now - P.lastSeek > 10000) {
        cmd('seek', t); P.lastSeek = now; }
      return; }
    /* ROOT CAUSE (Halo guest settled far ahead of paused host): a
       paused guest fell through to the playing-drift check, which
       requires smooth advance — impossible while paused — so it was
       never seeked back. A settled far guest (paused, or silent
       >6s) gets seek-to-host-moment + pause, throttled and capped
       per paused moment; near proof resets the cap. */
    if (!playing && P.localTime != null && Math.abs(P.localTime - t) > 2.5) {
      if (P.pausedFixes < 5 && now - P.lastSeek > 8000 &&
          (P.localPaused === true || now - P.localAt > 6000)) {
        cmd('seek', t); cmd('pause');
        P.lastSeek = now; P.lastCmd = now; P.pausedFixes++; }
      return; }
    if (!playing && P.localTime != null) P.pausedFixes = 0;
    /* Playing: a seek discards the guest buffer, so never seek a
       buffering guest (position not advancing) and never for small
       drift — that was the buffering loop. Far drift (>6s) while
       playing smoothly, at most every 20s; host seek at once.
       Play/pause commands only on a real state mismatch, never
       repeated at a guest already in the right state. */
    const gap = P.localTime != null ? Math.abs(P.localTime - t) : 0;
    /* Huge drift (>30s) seeks automatically even while buffering —
       minutes behind is never protected by the anti-buffering guard. */
    if (((gap > 6 && smooth) || gap > 30) && now - P.lastSeek > 20000) {
      cmd('seek', t); P.lastSeek = now; }
    const mismatch = playing ? P.localPaused !== false : P.localPaused !== true;
    if (mismatch && now - P.lastCmd > 5000) {
      cmd(playing ? 'play' : 'pause'); P.lastCmd = now; }
  }
  function onPlayerEvent(e) {
    if (P.code && !P.host && Date.now() < P.ignoreUntil) return;
    let event, time, evServer;
    if (e.origin === 'https://embed.beamcube.top' && e.data?.player === 'beamcube') {
      evServer = 'beamcube'; ({ event, time } = e.data); }
    else if (e.origin === 'https://bingeapi.st' && e.data?.source === 'bingeapi_player') {
      evServer = 'binge'; event = e.data.event;
      if (event === 'time' || event === 'seek') time = e.data.info;
      if (event === 'seek') event = 'seeked';
      if (event === 'buffering' && e.data.info) P.advanceAt = 0; }
    else if (e.origin === 'https://cinesrc.st' && String(e.data?.type || '').startsWith('cinesrc:')) {
      evServer = 'cinesrc'; event = e.data.type.slice(8); time = e.data.currentTime;
      if (event === 'timeupdate') event = 'time'; }
    else if (e.origin === 'https://vidora.ac' && e.data?.type === 'PLAYER_EVENT') {
      evServer = 'vidora';
      event = e.data.data?.event; time = e.data.data?.currentTime;
      if (event === 'timeupdate') event = 'time'; }
    else return;
    /* In a party only the party server's events count (stale embeds from
       a switch are ignored); before a party, track the current server so
       creating a room starts at the host's real moment. */
    if (evServer !== (P.code ? P.partyServer : ctx.getServer())) return;
    if (typeof time === 'number') { const evNow = Date.now();
      /* Smooth-play proof: position actually advancing at ~1x. A frozen
         position means buffering — follow() must not reload/seek then. */
      if (P.prevTime != null && time > P.prevTime + 0.15 && time < P.prevTime + 5)
        P.advanceAt = evNow;
      P.prevTime = time; P.localTime = time; P.localAt = evNow; }
    if (event === 'play') P.localPaused = false;
    if (event === 'pause' || event === 'ended') P.localPaused = true;
    if (P.resyncPending && P.pendingSeek && (event === 'ready' || event === 'play' || event === 'time'))
      P.pendingSeek.issuedAt = 0;
    if (event === 'play' || event === 'pause' || event === 'time') P.resyncPending = false;
    if (P.code && !P.host && (event === 'ready' || event === 'play' || event === 'pause' ||
        (event === 'time' && Date.now() - P.lastFollowEv > 1000))) {
      if (event === 'ready') { P.lastSeek = 0; P.lastCmd = 0; }
      P.lastFollowEv = Date.now(); follow(); }
    if (!P.code || !P.host) return;
    /* Host seek/play must reach guests even when the provider's seeked /
       play event carries no time — fall back to the last known position
       instead of dropping the event (guests then never saw the seek).
       A seek is reported as sync_play/sync_pause, the same proven actions
       as the periodic sync, so position + play state + timestamp are
       stored together; a bare 'seek' action may not refresh them. */
    const at = typeof time === 'number' ? time : P.localTime;
    if (typeof at !== 'number') return;
    const now = Date.now();
    const action = event === 'play' ? 'play' : event === 'pause' ? 'pause'
      : event === 'seeked' ? (P.localPaused ? 'sync_pause' : 'sync_play')
      : event === 'time' && now - P.lastSync > 4000 ? (P.localPaused ? 'sync_pause' : 'sync_play') : '';
    if (!action) return;
    P.lastSync = now;
    rpc('zeus_party_playback', { p_code: P.code, p_action: action, p_time: at }).catch(() => {});
  }
  window.addEventListener('message', onPlayerEvent);
  $('wp-create').onclick = () => begin('create');
  $('wp-join').onclick = () => { const code = normCode($('wp-code').value);
    if (!code) return showError('Enter a valid invite code or link.'); begin('join', code); };
  /* Manual Resync (approved mockup): guest jumps to the host's moment
     NOW, bypassing every automatic guard/throttle. Aurora (no commands
     in): reload embed at target with correct autoplay permission,
     latched like follow(). Halo (commands): seek + play/pause, unless
     autoplay permission must be restored by a reload (paused guest,
     playing host).
     ROOT CAUSE (click did nothing): the handler awaited a fresh
     snapshot RPC BEFORE jumping — seconds on a slow connection while
     the video kept playing behind, so the click looked dead — then
     cleared pendingSeek and stamped lastResync=now, so if that one
     reload landed wrong (embed ignored startAt / buffering), every
     automatic correction was throttled or blocked and the guest stayed
     behind. Jump immediately from the extrapolated host moment
     (target() already adds elapsed time), refresh in the background,
     and arm pendingSeek so follow() retries with backoff until the
     guest is PROVEN near the host moment. Playing reloads lead +3s
     like join, absorbing embed start-up; paused stays exact. */
  $('wp-resync').onclick = () => {
    if (!P.code || P.host || !P.snap) return;
    const btn = $('wp-resync');
    btn.disabled = true; btn.innerHTML = '<span aria-hidden="true">↻</span> Resyncing…';
    const now = Date.now(), playing = !!P.snap.room.playing, t = target();
    P.pendingSeek = playing ? { t, playing, at: now, issuedAt: now } : null;
    P.seekTries = playing ? 1 : 0; P.pausedFixes = 0;
    if (playing && P.partyServer !== 'vidora' && P.localPaused !== false) {
      /* Reload path (autoplay permission): seek once the new embed
         reports in, not after a backoff wait. */
      P.pendingSeek.issuedAt = 0; P.seekTries = 0; }
    if (P.partyServer !== 'vidora' && !(playing && P.localPaused !== false)) {
      cmd('seek', t); cmd(playing ? 'play' : 'pause');
      P.lastSeek = now; P.lastCmd = now; P.lastResync = now;
    } else {
      P.lastResync = now; P.resyncPending = true;
      P.localTime = null; P.localAt = 0; P.advanceAt = 0; P.prevTime = null;
      P.localPaused = playing ? null : true;
      P.pausedLoadT = playing ? null : t; P.pausedLoadAt = now;
      P.lastRoomPlaying = playing; P.ignoreUntil = now + 2500;
      ctx.usePartyServer(P.partyServer, t + (playing ? 3 : 0), playing);
    }
    refresh().catch(() => {});
    setTimeout(() => { btn.disabled = false;
      btn.innerHTML = '<span aria-hidden="true">↻</span> Resync'; }, 1600); };
  $('wp-copy').onclick = async () => {
    const link = `${location.origin}${location.pathname}?party=${P.code}&ps=${PARTY_NAMES[P.partyServer] || 'halo'}#/watch/${ctx.type}/${ctx.id}` +
      (ctx.type === 'tv' ? `/${ctx.getSeasonEpisode().season}/${ctx.getSeasonEpisode().episode}` : '');
    try { await navigator.clipboard.writeText(link); } catch (e) {}
    $('wp-copy').textContent = 'Copied ✓';
    setTimeout(() => { $('wp-copy').textContent = 'Copy link'; }, 1800); };
  $('wp-send-form').onsubmit = async e => { e.preventDefault();
    const input = $('wp-chat-input'), body = input.value.trim();
    if (!body || !P.code) return;
    input.value = '';
    const pm = { tmp: 't' + Date.now() + Math.random(), name: myName(), body };
    P.pending.push(pm); renderChat();
    try { await rpc('zeus_party_chat', { p_code: P.code, p_body: body }); refresh(); }
    catch (err) { P.pending = P.pending.filter(x => x !== pm); P.msgKey=''; renderChat(); showError('Message could not be sent.'); } };
  $('wp-leave').onclick = async () => {
    try { await rpc(P.host ? 'zeus_party_end' : 'zeus_party_leave', { p_code: P.code }); } catch (e) {}
    finish(''); };
  function finish(msg) {
    cleanup(); P.code = ''; P.snap = null; try{sessionStorage.removeItem('lumora_party_restore')}catch(e){} P.msgKey = ''; P.chatPrimed = false;
    $('wp-room').hidden = true; $('wp-entry').hidden = false; P.warn = ''; const notice = $('wp-notice'); if (notice) { notice.textContent=''; notice.hidden=true; }
    count.hidden = true; markPartySync(false); showError(msg); setOpen(!!msg);
    window.__lumoraParty = null;
    /* Restore the server the viewer was on before the party forced
       Halo/Eclipse/Nova (retest: Aurora never came back). */
    if (P.prePartyServer && ctx.getServer() !== P.prePartyServer && ctx.usePartyServer)
      ctx.usePartyServer(P.prePartyServer, undefined, true);
    P.prePartyServer = null;
    if (ctx.syncServerUi) ctx.syncServerUi();
  }
  const invite = normCode(new URLSearchParams(location.search).get('party') || '');
  let restoreCode = '';
  try{ const r=JSON.parse(sessionStorage.getItem('lumora_party_restore')||'null');
    if(r && r.type===ctx.type && String(r.id)===String(ctx.id) && Date.now()-r.at < 6*3600e3) restoreCode=normCode(r.code);
    else if(r) sessionStorage.removeItem('lumora_party_restore'); }catch(e){}
  const joinCode = invite || restoreCode;
  if (joinCode) { $('wp-code').value = joinCode; setOpen(true); begin('join', joinCode); }
}

/* ---------- Settings / profiles / account ---------- */
function currentProfile() {
  if (!hasAccount()) return { name: '', avatar: '' };
  return store.get('lumora_profile', { name: 'Mohamed', avatar: 'avatars/avatar-1.svg' });
}
function refreshProfileChrome() {
  const guest = !hasAccount();
  const btn = document.getElementById('profile-btn');
  const img = document.getElementById('nav-avatar');
  if (btn) { btn.classList.toggle('guest-empty', guest);
    btn.setAttribute('aria-label', guest ? 'Add account' : 'Profile and settings'); }
  if (img) { img.hidden = guest; if (guest) img.removeAttribute('src'); else img.src = avatarUrl(currentProfile().avatar); }
}
const avatarUrl = a => (a && a.startsWith('avatars/') && !a.includes('?')) ? a + '?v=20270101cd' : a;
/* Display-only fallback for empty / corrupt-encoding names (replacement or
   control chars). A name the user typed themselves is shown exactly as-is;
   stored account data is never changed by this. */
const cleanName = name => { const n = String(name ?? '').trim();
  return (!n || /[\uFFFD\u0000-\u001F\u007F]/.test(n)) ? '' : n; };
const displayName = (name, fallback = 'Guest') => cleanName(name) || fallback;

/* Extra themes (2027-01-02): Original default/restored; Aurora/Noir opt-in. */
const SKINS=[['original','Original','linear-gradient(135deg,#7c3aed,#c026d3)'],['aurora','Aurora Glass','linear-gradient(135deg,#93c5fd,#b45cff)'],['noir','Cinema Noir','linear-gradient(135deg,#e3b959,#7c3aed)']];
function currentSkin(){const v=document.documentElement.dataset.skin;return SKINS.some(x=>x[0]===v)?v:'original'}
function setSkin(v){if(!SKINS.some(x=>x[0]===v))v='original';
  try{ if(currentSkin()==='original') localStorage.setItem('lumora_theme_original',document.documentElement.dataset.theme==='bright'?'bright':'dark'); }catch(e){}
  document.documentElement.dataset.skin=v;try{localStorage.setItem('lumora_skin',v)}catch(e){}
  if(v==='aurora')setTheme('bright');else if(v==='noir')setTheme('dark');
  else { let t='dark'; try{t=localStorage.getItem('lumora_theme_original')||'dark'}catch(e){} setTheme(t==='bright'?'bright':'dark'); }
  const b=document.getElementById('theme-btn');if(b)b.title='Theme: '+SKINS.find(x=>x[0]===v)[1];try{paintThemeMenu()}catch(e){}}
function cycleSkin(){const i=SKINS.findIndex(x=>x[0]===currentSkin());setSkin(SKINS[(i+1)%SKINS.length][0])}
function themePickerHtml(){const cur=currentSkin();return `<span class="theme-picker" role="group" aria-label="Theme">${SKINS.map(([v,label,sw])=>`<button type="button" class="theme-chip${v===cur?' active':''}" data-skin="${v}" aria-pressed="${v===cur}"><span class="sw" style="background:${sw}"></span>${label}</button>`).join('')}</span>`}
function viewSettings() {
  setTitle('Settings');
  const bright = document.documentElement.dataset.theme === 'bright';
  const user = store.get('lumora_current_user', null);
  const profile = currentProfile();
  const pf = prefs();
  const server = validServer(store.get('lumora_watch_server', { id: 'vidora' }).id);
  const myList = getWatchlist();
  const cont = getContinue();
  const lang = pf.language || 'en-US';
  const sw = (id, on, label) => `<button class="switch" id="${id}" role="switch" aria-checked="${!!on}" aria-label="${label}"></button>`;
  const savedRow = (m, kind) => `<div class="saved-row">
      ${m.poster_path ? `<img loading="lazy" decoding="async" src="${IMG}w185${m.poster_path}" alt="">` : '<span class="saved-ph"></span>'}
      <a href="#/title/${m.media_type || 'movie'}/${m.id}"><strong>${esc(m.title || 'Untitled')}</strong><small>${(m.release_date || m.first_air_date || '').slice(0, 4)}${m.vote_average > 0 ? ' · ★ ' + m.vote_average.toFixed(1) : ''}</small></a>
      <button class="remove-btn" data-remove="${kind}:${m.id}" aria-label="Remove ${esc(m.title || '')}">✕</button></div>`;
  app.innerHTML = `<div class="page settings-page"><h1>Settings</h1>
    <div class="settings-grid">
    ${hasAccount() ? `<section class="panel"><h2>Who's Watching?</h2>
      <div class="profiles">${[1,2,3,4,5,6,7,8].map(n => `
        <button class="profile${profile.avatar === `avatars/avatar-${n}.svg` ? ' active' : ''}" data-avatar="${n}" aria-pressed="${profile.avatar === `avatars/avatar-${n}.svg`}">
          <img src="avatars/avatar-${n}.svg?v=20270101cd" alt="Profile ${n}"><span>${profile.avatar === `avatars/avatar-${n}.svg` ? esc(profile.name) : 'Profile ' + n}</span></button>`).join('')}
      </div>
      <form class="form profile-name" id="profile-form">
        <label>Profile name<input class="input" name="pname" maxlength="24" value="${esc(profile.name)}" autocomplete="nickname"></label>
        <button class="btn btn-glass" type="submit">Save Name</button>
      </form>
    </section>` : `<section class="panel guest-panel"><div class="guest-center"><span class="guest-center-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="8" r="3.4"/><path d="M4.6 19.2c.8-3 2.8-4.5 5.4-4.5 1.7 0 3.1.65 4.1 1.9"/><path d="M15.5 5.5H19a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 18.5h-3.5"/><path d="m14.5 9.5 2.5 2.5-2.5 2.5"/></svg></span><strong>No account</strong><button type="button" class="guest-add-btn" id="guest-add-account"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="8" r="3.4"/><path d="M4.6 19.2c.8-3 2.8-4.5 5.4-4.5 1.7 0 3.1.65 4.1 1.9"/><path d="M15.5 5.5H19a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 18.5h-3.5"/><path d="m14.5 9.5 2.5 2.5-2.5 2.5"/></svg><span>Add account</span></button></div></section>`}
    <section class="panel"><h2>Playback</h2>
      <div class="row"><div><strong>Default server</strong></div>
        <div class="seg" role="group" aria-label="Default server">
          ${SERVERS.map(([x,label]) => `<button class="chip-btn${x === server ? ' active' : ''}" data-defserver="${x}" aria-pressed="${x === server}">${label}</button>`).join('')}
        </div></div>
      <div class="row"><div><strong>Subtitles</strong></div>
        ${hoverSelect({ id: 'sub-select', btnCls: 'input', label: 'Subtitles', value: pf.subtitleLang || 'auto', options: [['auto','Auto (player)'],['ar','العربية'],['en','English'],['hi','हिन्दी'],['fr','Français'],['off','Off']] })}</div>
      <div class="row"><div><strong>Catalogue language</strong></div>
        ${hoverSelect({ id: 'lang-select', btnCls: 'input', label: 'Catalogue language', value: lang, options: [['en-US', 'English'], ['ar-SA', 'العربية'], ['fr-FR', 'Français']] })}</div>
    </section>
    <section class="panel"><h2>Appearance</h2>
      <div class="row"><div><strong>Theme</strong></div>${themePickerHtml()}</div>
      <div class="row"><div><strong>Light theme</strong></div>${sw('theme-switch', bright, 'Light theme')}</div>
      <div class="row"><div><strong>Reduce motion</strong></div>${sw('motion-switch', pf.reduceMotion, 'Reduce motion')}</div>
      <div class="row"><div><strong>Hero auto-rotate</strong></div>${sw('hero-switch', pf.heroRotate !== false, 'Hero auto-rotate')}</div>
      <div class="row"><div><strong>Sound effects</strong></div>${sw('sound-switch', LumoraSound.enabled(), 'Sound effects')}</div>
      <div class="row sound-volume-row"><div><strong>Sound volume</strong></div>
        <label class="sound-volume"><input type="range" id="sound-volume" min="0" max="100" step="1" value="${LumoraSound.volume()}" aria-label="Sound volume" ${LumoraSound.enabled() ? '' : 'disabled'}><output id="sound-volume-value">${LumoraSound.volume()}%</output></label></div>
    </section>
    ${hasAccount() ? `<section class="panel"><h2>My Library</h2>
      <div class="row"><div><strong>My List</strong><p>${myList.length} saved title${myList.length === 1 ? '' : 's'}</p></div>
        ${myList.length ? '<button class="text-btn" id="clear-list">Clear all</button>' : '<a class="see-all" href="#/">Browse</a>'}</div>
      ${myList.slice(0, 6).map(m => savedRow(m, 'list')).join('')}
      <div class="row"><div><strong>Continue Watching</strong><p>${cont.length} in progress</p></div>
        ${cont.length ? '<button class="text-btn" id="clear-cont">Clear all</button>' : ''}</div>
      ${cont.slice(0, 6).map(m => savedRow(m, 'cont')).join('')}
    </section>` : ''}
    <section class="panel"><h2>Account</h2>
      ${user ? `<div class="row"><div><strong>${esc(user.email)}</strong><p>Signed in on this device.</p></div>
        <button class="btn btn-glass" id="sign-out">Sign Out</button></div>`
      : `<form class="form" id="auth-form" style="margin-top:14px">
          <label>Email<input class="input" name="email" type="email" required autocomplete="email"></label>
          <label>Password<input class="input" name="password" type="password" required minlength="4" autocomplete="current-password"></label>
          <p class="error" id="auth-error" hidden></p>
          <div style="display:flex;gap:12px;flex-wrap:wrap"><button class="btn btn-primary" type="submit">Sign In</button>
          <button class="btn btn-glass" type="button" id="sign-up">Create Account</button></div>
          </form>`}
    </section>
    <section class="panel"><h2>Data &amp; Privacy</h2>
      <div class="row"><div><strong>Stored on this device</strong></div></div>
      <div class="row"><div><strong>Catalogue cache</strong></div>
        <button class="btn btn-glass" id="clear-cache">Clear Cache</button></div>
      <div class="row"><div><strong>About Lumora</strong></div></div>
    </section>
    </div></div>`;
  document.querySelectorAll('[data-avatar]').forEach(b => b.onclick = () => {
    const keep = profile.name && !/^Profile \d+$/.test(profile.name);
    const p = { name: keep ? profile.name : 'Profile ' + b.dataset.avatar, avatar: `avatars/avatar-${b.dataset.avatar}.svg` };
    store.set('lumora_profile', p);
    refreshProfileChrome();
    viewSettings();
  });
  const guestAdd = document.getElementById('guest-add-account'); if (guestAdd) guestAdd.onclick = () => { acctDraft = { name: '', avatar: 'avatars/avatar-1.svg' }; openSettingsCard('welcome'); };
  const pfForm = document.getElementById('profile-form'); if (pfForm) pfForm.onsubmit = e => {
    e.preventDefault();
    const name = e.target.pname.value.trim();
    if (!name) return;
    store.set('lumora_profile', { ...currentProfile(), name });
    viewSettings();
  };
  document.querySelectorAll('[data-defserver]').forEach(b => b.onclick = () => {
    store.set('lumora_watch_server', { id: b.dataset.defserver }); viewSettings();
  });
  const subSel = document.getElementById('sub-select');
  if (subSel) subSel._onPick = v => { setPref('subtitleLang', v); viewSettings(); };
  document.getElementById('lang-select')._onPick = v => {
    setPref('language', v);
    cache.clear();
    try { sessionStorage.removeItem('lumora_cache_v4'); } catch (err) {}
    viewSettings();
  };
  const wireSwitch = (id, fn) => { const el = document.getElementById(id);
    if (el) el.onclick = () => fn(el.getAttribute('aria-checked') !== 'true'); };
  wireSwitch('theme-switch', on => { const sk=currentSkin(); if(sk==='aurora'||sk==='noir') setSkin(on?'aurora':'noir'); else setTheme(on ? 'bright' : 'dark'); viewSettings(); });
  wireSwitch('motion-switch', on => {
    setPref('reduceMotion', on);
    if (on) document.documentElement.dataset.motion = 'reduced'; else delete document.documentElement.dataset.motion;
    viewSettings();
  });
  wireSwitch('hero-switch', on => { setPref('heroRotate', on); viewSettings(); });
  wireSwitch('sound-switch', on => { LumoraSound.setEnabled(on); viewSettings(); });
  const soundVolume = document.getElementById('sound-volume');
  if (soundVolume) {
    soundVolume.oninput = () => {
      const value = LumoraSound.setVolume(soundVolume.value);
      const out = document.getElementById('sound-volume-value');
      if (out) out.textContent = value + '%';
    };
    soundVolume.onchange = () => LumoraSound.setVolume(soundVolume.value, true);
  }
  document.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
    const [kind, id] = b.dataset.remove.split(':');
    if (kind === 'list') setWatchlist(getWatchlist().filter(m => String(m.id) !== id));
    else setContinue(getContinue().filter(m => String(m.id) !== id));
    viewSettings();
  });
  const cl = document.getElementById('clear-list');
  if (cl) cl.onclick = () => { setWatchlist([]); viewSettings(); };
  const cc = document.getElementById('clear-cont');
  if (cc) cc.onclick = () => { setContinue([]); viewSettings(); };
  document.getElementById('clear-cache').onclick = e => {
    cache.clear();
    try { sessionStorage.removeItem('lumora_cache_v4'); } catch (err) {}
    e.currentTarget.textContent = 'Cleared ✓';
  };
  const hash = async (email, pw) => { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email + ':' + pw));
      return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join(''); };
  const form = document.getElementById('auth-form');
  if (form) {
    const attempt = async create => {
      const email = form.email.value.trim().toLowerCase(), pw = form.password.value;
      const users = store.get('lumora_users', []);
      const found = users.find(u => u.email === email);
      const err = document.getElementById('auth-error');
      if (create && found) { err.textContent = 'Account already exists — sign in.'; err.hidden = false; return; }
      if (!create && (!found || found.passwordHash !== await hash(email, pw))) { err.textContent = 'Wrong email or password.'; err.hidden = false; return; }
      if (create) { users.push({ id: Date.now(), email, passwordHash: await hash(email, pw), createdAt: Date.now() }); store.set('lumora_users', users); }
      store.set('lumora_current_user', { id: found?.id || Date.now(), email, loginAt: Date.now() });
      viewSettings();
    };
    form.onsubmit = e => { e.preventDefault(); attempt(false); };
    document.getElementById('sign-up').onclick = () => attempt(true);
  }
  const out = document.getElementById('sign-out');
  if (out) out.onclick = () => { localStorage.removeItem('lumora_current_user'); viewSettings(); };
}


/* ---------- Settings card + guided local account (Mohamed-approved mockup) ----------
   Opens as a frosted card over the current page on any route — never a new page.
   Wired to existing storage: lumora_profile, lumora_users, lumora_current_user,
   lumora_watchlist, lumora_continue_watching_v1, lumora_prefs/theme. */
const sha256 = async s => { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join(''); };
function allProfiles() {
  let list = store.get('lumora_profiles', null);
  if (Array.isArray(list)) return list;
  if (!hasAccount()) return [];
  list = [{ ...currentProfile(), id: 'p1' }]; store.set('lumora_profiles', list);
  return list;
}
function saveProfiles(list) { store.set('lumora_profiles', list); }
function activateProfile(p) {
  store.set('lumora_profile', { name: p.name, avatar: p.avatar });
  refreshProfileChrome();
}
const trashIc = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
const profileTile = (p, i, profile, cls = '') => `<span class="profile-tile ${cls}"><button data-switch-profile="${i}" class="${p.name === profile.name && p.avatar === profile.avatar ? 'sel' : ''}" aria-label="Switch to ${esc(displayName(p.name))}">
        <img decoding="async" src="${esc(avatarUrl(p.avatar))}" alt=""><span>${esc(displayName(p.name))}${p.passwordHash ? ' <svg class="lock-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="9" rx="2"/></svg>' : ''}</span></button><button type="button" class="profile-delete" data-delete-profile="${i}" aria-label="Delete profile ${esc(displayName(p.name))}" title="Delete profile">${trashIc}</button></span>`;
async function deleteProfileAt(i, pw) {
  const profiles = allProfiles(), p = profiles[i];
  if (!p) return { ok: false, error: 'Profile not found.' };
  if (p.passwordHash && await sha256(p.name.toLowerCase() + ':' + (pw || '')) !== p.passwordHash)
    return { ok: false, error: 'Wrong password — this profile is locked.' };
  const cur = currentProfile();
  const delKey = profileKeyFor(p); /* capture before profile leaves the list */
  const wasCurrent = p.name === cur.name && p.avatar === cur.avatar;
  /* Safety net: snapshot BEFORE anything is removed so a deleted
     profile can be restored from Settings > Profiles. */
  store.set('lumora_deleted_profile_backup', {
    profile: p, wasCurrent, deletedAt: Date.now(),
    watchlist: store.get(watchlistKeyFor(delKey), []),
    continueWatching: store.get(continueKeyFor(delKey), []),
    user: store.get('lumora_users', []).find(u => (u.name || '').toLowerCase() === p.name.toLowerCase()) || null
  });
  const remaining = profiles.filter((_, x) => x !== i);
  saveProfiles(remaining);
  const users = store.get('lumora_users', []).filter(u => (u.name || '').toLowerCase() !== p.name.toLowerCase());
  store.set('lumora_users', users);
  const user = store.get('lumora_current_user', null);
  if (user && (user.name || '').toLowerCase() === p.name.toLowerCase())
    try { localStorage.removeItem('lumora_current_user'); } catch (e) {}
  /* Only THIS profile's library is removed — other accounts untouched. */
  try {
    localStorage.removeItem(watchlistKeyFor(delKey));
    localStorage.removeItem(continueKeyFor(delKey));
  } catch (e) {}
  if (wasCurrent) {
    const next = remaining.find(x => !x.passwordHash) || remaining[0];
    if (next) activateProfile(next);
    else {
      store.set('lumora_profile', { name: '', avatar: '' });
      try { localStorage.setItem('lumora_guest', '1'); } catch (e) {}
      refreshProfileChrome();
    }
  }
  refreshProfileChrome();
  return { ok: true, wasCurrent, remaining: remaining.length };
}
function restoreDeletedProfile() {
  const b = store.get('lumora_deleted_profile_backup', null);
  if (!b || !b.profile) return false;
  const profiles = allProfiles();
  if (!profiles.some(x => x.name === b.profile.name && x.avatar === b.profile.avatar)) {
    profiles.push(b.profile); saveProfiles(profiles);
  }
  if (b.user) {
    const users = store.get('lumora_users', []);
    if (!users.some(u => (u.name || '').toLowerCase() === b.profile.name.toLowerCase())) {
      users.push(b.user); store.set('lumora_users', users);
    }
  }
  store.set(watchlistKeyFor(profileKeyFor(b.profile)), b.watchlist || []);
  store.set(continueKeyFor(profileKeyFor(b.profile)), b.continueWatching || []);
  if (b.wasCurrent) {
    activateProfile(b.profile);
    try { localStorage.removeItem('lumora_guest'); } catch (e) {}
  }
  try { localStorage.removeItem('lumora_deleted_profile_backup'); } catch (e) {}
  refreshProfileChrome();
  return true;
}
let settingsOverlay = null, settingsReturnFocus = null, acctDraft = null, settingsLastView = '';
const settingsFocusKey = el => el ? (el.dataset.section ? 'section:' + el.dataset.section : el.dataset.switch ? 'switch:' + el.dataset.switch : el.dataset.defserver ? 'server:' + el.dataset.defserver : el.dataset.act ? 'act:' + el.dataset.act : el.id ? 'id:' + el.id : '') : '';
function closeSettingsCard() {
  if (!settingsOverlay) return;
  settingsOverlay.remove(); settingsOverlay = null; settingsLastView = '';
  document.body.style.overflow = '';
  if (settingsReturnFocus && settingsReturnFocus.isConnected && settingsReturnFocus.focus) settingsReturnFocus.focus();
  settingsReturnFocus = null;
}
function openSettingsCard(view = 'settings') {
  closeProfileMenu();
  /* Subtitles expanded on open: Playback is the default open section. */
  if (settingsOverlay) { paintSettings(view, view === 'settings' ? 'playback' : ''); return; }
  settingsReturnFocus = document.activeElement;
  settingsOverlay = document.createElement('div');
  settingsOverlay.className = 'settings-overlay';
  settingsOverlay.innerHTML = '<div class="settings-dim" data-close></div><div class="settings-card" role="dialog" aria-modal="true" aria-label="Settings"></div>';
  document.body.appendChild(settingsOverlay);
  document.body.style.overflow = 'hidden';
  settingsOverlay.addEventListener('click', e => { if (e.target.hasAttribute('data-close')) closeSettingsCard(); });
  const cardEl = settingsOverlay.querySelector('.settings-card');
  cardEl.addEventListener('scroll', () => cardEl.classList.toggle('scrolled', cardEl.scrollTop > 4), { passive: true });
  paintSettings(view, view === 'settings' ? 'playback' : '');
}
document.addEventListener('keydown', e => {
  if (!settingsOverlay) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSettingsCard(); }
  if (e.key === 'Tab') { /* keep focus inside the card */
    const f = [...settingsOverlay.querySelectorAll('button,input,select,a[href]')].filter(el => !el.disabled && el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
const progBar = (n, t) => `<div class="acct-bar"><i style="width:${n * 25}%"></i></div><div class="acct-step">Step ${n} of 4 · ${t}</div>`;
const cardX = '<button class="settings-x" data-act="close" aria-label="Close settings">✕</button>';
function paintSettings(view, section = '') {
  if (!settingsOverlay) return;
  const card = settingsOverlay.querySelector('.settings-card');
  const profile = currentProfile();
  const profiles = allProfiles();
  const user = store.get('lumora_current_user', null);
  const pf = prefs();
  const bright = document.documentElement.dataset.theme === 'bright';
  const server = validServer(store.get('lumora_watch_server', { id: 'vidora' }).id);
  const myList = getWatchlist();
  const cont = getContinue();
  const lang = pf.language || 'en-US';
  card.classList.toggle('wide', view === 'avatar' || view === 'profiles');
  card.classList.toggle('center', view === 'welcome' || view === 'done' || view === 'profiles' || view === 'delete-profile');
  const sw = (id, on, label) => `<button class="switch" data-switch="${id}" role="switch" aria-checked="${!!on}" aria-label="${label}"></button>`;
  const row = (key, icon, title, sub) => `<button class="settings-row" data-section="${key}" aria-expanded="${section === key}">
      <span class="settings-ric" aria-hidden="true">${icon}</span><span class="settings-row-text"><strong>${title}</strong></span>
      <span class="settings-chev" aria-hidden="true">›</span></button>`;
  let body = '';
  if (view === 'settings') {
    const idx = Math.max(0, profiles.findIndex(p => p.name === profile.name && p.avatar === profile.avatar));
    const guest = !hasAccount();
    const backup = store.get('lumora_deleted_profile_backup', null)?.profile;
    body = `<div class="settings-head">${cardX}<div class="acct-eyebrow">⚙ Settings</div><h2>Your Lumora, <b>your way</b></h2>
    ${guest ? `<div class="guest-center"><span class="guest-center-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="8" r="3.4"/><path d="M4.6 19.2c.8-3 2.8-4.5 5.4-4.5 1.7 0 3.1.65 4.1 1.9"/><path d="M15.5 5.5H19a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 18.5h-3.5"/><path d="m14.5 9.5 2.5 2.5-2.5 2.5"/></svg></span><strong>No account</strong><button type="button" class="guest-add-btn" data-act="create"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="8" r="3.4"/><path d="M4.6 19.2c.8-3 2.8-4.5 5.4-4.5 1.7 0 3.1.65 4.1 1.9"/><path d="M15.5 5.5H19a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 18.5h-3.5"/><path d="m14.5 9.5 2.5 2.5-2.5 2.5"/></svg><span>Add account</span></button></div>
      ${backup ? `<button class="text-btn" data-act="restore-deleted">Restore deleted profile (${esc(displayName(backup.name))})</button>` : ''}`
    : `<button class="settings-profhead" data-act="profiles"><img decoding="async" src="${esc(avatarUrl(profile.avatar))}" alt=""><span><strong>${esc(displayName(profile.name))}</strong>
      <small>${user ? 'Local account' : 'Local profile'}${profiles.length ? ` · Profile ${idx + 1} of ${profiles.length}` : ''}</small></span><span class="settings-chev">›</span></button>`}</div>
    ${guest ? '' : row('profiles', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>', 'Profiles', "Who's watching, add & switch") + `
    <div class="settings-sub${section === 'profiles' ? ' open' : ''}" data-sub="profiles"><div class="settings-sub-inner">
      <div class="settings-picker">${profiles.map((p, i) => profileTile(p, i, profile)).join('')}
        <button data-act="create"><span class="settings-add">+</span><span>Add profile</span></button></div>
      ${store.get('lumora_deleted_profile_backup', null)?.profile ? `<button class="text-btn" data-act="restore-deleted">Restore deleted profile (${esc(displayName(store.get('lumora_deleted_profile_backup', null).profile.name))})</button>` : ''}</div></div>`}
    ${row('playback', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>', 'Playback', 'Server, language, subtitles')}
    <div class="settings-sub${section === 'playback' ? ' open' : ''}" data-sub="playback"><div class="settings-sub-inner">
      <div class="settings-line"><span><strong>Default server</strong></span>
        <span class="seg">${SERVERS.map(([x,label]) => `<button class="chip-btn${x === server ? ' active' : ''}" data-defserver="${x}" aria-pressed="${x === server}">${label}</button>`).join('')}</span></div>
      <div class="settings-line"><span><strong>Catalogue language</strong></span>
        ${hoverSelect({ id: 'card-lang', btnCls: 'input', label: 'Catalogue language', value: lang, options: [['en-US', 'English'], ['ar-SA', 'العربية'], ['fr-FR', 'Français']] })}</div>
      <div class="settings-line"><span><strong>Subtitles</strong></span>
        ${hoverSelect({ id: 'card-sub', btnCls: 'input', label: 'Subtitles', value: pf.subtitleLang || 'auto', options: [['auto','Auto (player)'],['ar','العربية'],['en','English'],['hi','हिन्दी'],['fr','Français'],['off','Off']] })}</div></div></div>
    ${row('appearance', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z"/></svg>', 'Appearance', 'Theme, sound, motion, hero rotation')}
    <div class="settings-sub${section === 'appearance' ? ' open' : ''}" data-sub="appearance"><div class="settings-sub-inner">
      <div class="settings-line"><span><strong>Theme</strong></span>${themePickerHtml()}</div>
      <div class="settings-line"><span><strong>Light theme</strong></span>${sw('theme', bright, 'Light theme')}</div>
      <div class="settings-line"><span><strong>Reduce motion</strong></span>${sw('motion', pf.reduceMotion, 'Reduce motion')}</div>
      <div class="settings-line"><span><strong>Hero auto-rotate</strong></span>${sw('hero', pf.heroRotate !== false, 'Hero auto-rotate')}</div>
      <div class="settings-line"><span><strong>Sound effects</strong></span>${sw('sound', LumoraSound.enabled(), 'Sound effects')}</div>
      <div class="settings-line sound-volume-row"><span><strong>Sound volume</strong></span>
        <label class="sound-volume"><input type="range" data-sound-volume min="0" max="100" step="1" value="${LumoraSound.volume()}" aria-label="Sound volume" ${LumoraSound.enabled() ? '' : 'disabled'}><output data-sound-volume-value>${LumoraSound.volume()}%</output></label></div></div></div>
    ${guest ? '' : row('library', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>', 'My Library', 'My List & Continue Watching') + `
    <div class="settings-sub${section === 'library' ? ' open' : ''}" data-sub="library"><div class="settings-sub-inner">
      <div class="settings-line"><span><strong>My List</strong><small>${myList.length} saved title${myList.length === 1 ? '' : 's'}</small></span>
        ${myList.length ? '<button class="text-btn" data-act="clear-list">Clear all</button>' : '<button class="text-btn" data-act="browse">Browse</button>'}</div>
      <div class="settings-line"><span><strong>Continue Watching</strong><small>${cont.length} in progress</small></span>
        ${cont.length ? '<button class="text-btn" data-act="clear-cont">Clear all</button>' : ''}</div></div></div>`}
    ${row('account', '<svg class="lock-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="9" rx="2"/></svg>', 'Account & Privacy', 'Local only, on this device')}
    <div class="settings-sub${section === 'account' ? ' open' : ''}" data-sub="account"><div class="settings-sub-inner">
      ${user ? `<div class="settings-line"><span><strong>${esc(cleanName(user.name) || cleanName(user.email) || displayName(profile.name))}</strong><small>Signed in on this device${user.hasPassword ? ' · password set' : ' · no password'}.</small></span>
        <button class="btn btn-glass settings-small-btn" data-act="sign-out">Sign Out</button></div>`
      : `<div class="settings-line"><span><strong>No local account yet</strong></span>
        <button class="btn btn-primary settings-small-btn" data-act="create">Create account</button></div>`}
      <div class="settings-line"><span><strong>Stored on this device</strong></span></div>
      <div class="settings-line"><span><strong>Catalogue cache</strong></span>
        <button class="btn btn-glass settings-small-btn" data-act="clear-cache">Clear Cache</button></div>
      <div class="settings-line"><span><strong>About Lumora</strong></span></div></div></div>`;
  } else if (view === 'welcome') {
    body = `${cardX}<div class="acct-eyebrow">✦ Welcome to Lumora</div><h2>Make it <b>yours</b></h2>
    
    ${progBar(1, 'Welcome')}<button class="acct-btn primary" data-act="to-name">Create my account →</button>
    <button class="acct-skip" data-act="guest">Continue as guest</button>`;
  } else if (view === 'name') {
    body = `${cardX}<div class="acct-eyebrow">✦ Create account</div><h2>What should we <b>call you?</b></h2>
    
    <form id="acct-name-form"><label class="acct-label" for="acct-name">Your name</label>
    <input class="acct-input" id="acct-name" maxlength="24" autocomplete="nickname" value="${esc(acctDraft?.name || '')}" placeholder="Your name">
    <p class="error" id="acct-error" hidden></p>${progBar(2, 'Your name')}
    <button class="acct-btn primary" type="submit">Continue →</button></form>
    <button class="acct-skip" data-act="to-welcome">← Back</button>`;
  } else if (view === 'avatar') {
    body = `${cardX}<div class="acct-eyebrow">✦ Create account</div><h2>Choose your <b>avatar</b></h2>
    
    <div class="acct-avatars">${[1,2,3,4,5,6,7,8].map(n => `<button data-acct-avatar="${n}" class="${acctDraft?.avatar === `avatars/avatar-${n}.svg` ? 'sel' : ''}" aria-pressed="${acctDraft?.avatar === `avatars/avatar-${n}.svg`}">
      <img src="avatars/avatar-${n}.svg?v=20270101cd" alt="Avatar ${n}"><span>${acctDraft?.avatar === `avatars/avatar-${n}.svg` ? 'Selected' : 'Avatar ' + n}</span></button>`).join('')}</div>
    ${progBar(3, 'Avatar')}<button class="acct-btn primary" data-act="to-password">Continue →</button>
    <button class="acct-skip" data-act="to-name">← Back</button>`;
  } else if (view === 'password') {
    body = `${cardX}<div class="acct-eyebrow">✦ Create account</div><h2>Add a password? <b>Your choice</b></h2>
    
    <form id="acct-pw-form"><label class="acct-label" for="acct-pw">Password <span>· optional</span></label>
    <div class="acct-pw-wrap"><input class="acct-input" id="acct-pw" type="password" minlength="4" autocomplete="new-password" placeholder="••••••••">
    <button type="button" class="acct-show" data-act="show-pw">Show</button></div>
    <p class="error" id="acct-error" hidden></p>
    <div class="acct-note"><svg class="lock-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="9" rx="2"/></svg> Stored only on this device, hashed. Lumora never sees it, and there's no account to recover — choose something you'll remember.</div>
    ${progBar(4, 'Password (optional)')}<button class="acct-btn primary" type="submit">Create account ✓</button></form>
    <button class="acct-btn ghost" data-act="skip-password">Skip — no password</button>
    <button class="acct-skip" data-act="to-avatar">← Back</button>`;
  } else if (view === 'done') {
    const p = acctDraft || profile;
    body = `<div class="acct-check" aria-hidden="true">✓</div><div class="acct-eyebrow">✦ You're in</div><h2>Welcome, <b>${esc(displayName(p.name))}</b></h2>
    
    <div class="settings-profhead static"><img decoding="async" src="${esc(avatarUrl(p.avatar))}" alt=""><span><strong>${esc(displayName(p.name))}</strong>
      <small>Local account · ${p.hasPassword ? 'Password set' : 'No password'}</small></span><span class="settings-chev">✓</span></div>
    <button class="acct-btn primary" data-act="close">▶ Start watching</button>
    <button class="acct-skip" data-act="create">Add another profile</button>`;
  } else if (view === 'profiles') {
    body = `${cardX}<div class="acct-eyebrow">✦ Lumora</div><h2>Who's <b>watching?</b></h2>
    <div class="settings-picker big">${profiles.map((p, i) => profileTile(p, i, profile)).join('')}
      <button data-act="create"><span class="settings-add">+</span><span>Add profile</span></button></div>
    <button class="acct-skip" data-act="to-settings">✎ Manage profiles</button>`;
  } else if (view === 'delete-profile') {
    const p = profiles[acctDraft?.deleteIndex];
    body = p ? `${cardX}<div class="acct-eyebrow danger-eyebrow">${trashIc} Delete profile</div><h2>Delete <b>${esc(displayName(p.name))}?</b></h2>
    <div class="delete-profhead"><img decoding="async" src="${esc(avatarUrl(p.avatar))}" alt=""><span><strong>${esc(displayName(p.name))}</strong>
      <small>${p.passwordHash ? 'Locked profile · password required' : 'Local profile on this device'}</small></span></div>
    
    <form id="acct-delete-form">${p.passwordHash ? `<label class="acct-label" for="acct-delete-pw">Profile password</label>
    <input class="acct-input" id="acct-delete-pw" type="password" autocomplete="current-password" placeholder="••••••••">` : ''}
    <p class="error" id="acct-error" hidden></p>
    <button class="acct-btn ghost" type="button" data-act="delete-cancel">Keep profile</button>
    <button class="acct-btn danger" type="button" id="acct-delete-confirm" disabled aria-disabled="true">${trashIc} Delete profile</button></form>`
    : `${cardX}<h2>Profile <b>not found</b></h2><button class="acct-btn primary" data-act="to-settings">Back to Settings</button>`;
  } else if (view === 'unlock') {
    const p = profiles[acctDraft?.unlockIndex];
    body = `${cardX}<div class="acct-eyebrow"><svg class="lock-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="9" rx="2"/></svg> Locked profile</div><h2>Welcome back, <b>${esc(displayName(p?.name))}</b></h2>
    
    <form id="acct-unlock-form"><label class="acct-label" for="acct-unlock-pw">Password</label>
    <input class="acct-input" id="acct-unlock-pw" type="password" autocomplete="current-password" placeholder="••••••••">
    <p class="error" id="acct-error" hidden></p>
    <button class="acct-btn primary" type="submit">Unlock →</button></form>
    <button class="acct-skip" data-act="profiles">← Back</button>`;
  }
  const sameView = settingsLastView === view;
  const prevScroll = sameView ? card.scrollTop : 0;
  const prevFocusKey = sameView ? settingsFocusKey(document.activeElement) : '';
  const prevH = card.offsetHeight;
  card.innerHTML = body;
  settingsLastView = view;
  card.scrollTop = prevScroll;
  if (sameView && section) {
    /* Bring the opened section into view inside the card, gently */
    const rowEl = card.querySelector(`[data-section="${section}"]`);
    if (rowEl) setTimeout(() => {
      const sub = card.querySelector('.settings-sub');
      if (sub) {
        const cr = card.getBoundingClientRect(), sr = sub.getBoundingClientRect(), rr = rowEl.getBoundingClientRect();
        /* Reveal the opened section WITHOUT scrolling its row header
           off the top of the card (header was clipped at scrollTop 306). */
        const want = sr.bottom > cr.bottom - 12 ? sr.bottom - cr.bottom + 24 : 0;
        const head = card.querySelector('.settings-head');
        const headBottom = head ? head.getBoundingClientRect().bottom : cr.top;
        const maxScroll = Math.max(0, rr.top - Math.max(cr.top + 12, headBottom + 12));
        const delta = Math.min(want, maxScroll);
        if (delta > 0) card.scrollBy({ top: delta, behavior: 'smooth' });
        else if (rr.top < Math.max(cr.top + 12, headBottom + 12)) card.scrollBy({ top: rr.top - Math.max(cr.top + 12, headBottom + 12), behavior: 'smooth' });
      }
    }, 0);
  }
  if (prevFocusKey) {
    const [kind, val] = prevFocusKey.split(/:(.*)/s).filter(Boolean);
    const sel = kind === 'section' ? `[data-section="${val}"]` : kind === 'switch' ? `[data-switch="${val}"]`
      : kind === 'server' ? `[data-defserver="${val}"]` : kind === 'act' ? `[data-act="${val}"]` : '#' + val;
    const el = card.querySelector(sel);
    if (el) setTimeout(() => el.focus({ preventScroll: true }), 30);
  } else if (!sameView) {
    const focusEl = view === 'delete-profile' ? card.querySelector('[data-act="delete-cancel"]')
      : card.querySelector('input') || card.querySelector('.acct-btn.primary') || card.querySelector('.settings-x');
    if (focusEl) setTimeout(() => focusEl.focus({ preventScroll: true }), 30);
  }
  /* wiring */
  card.querySelectorAll('[data-act]').forEach(el => el.onclick = async () => {
    const act = el.dataset.act;
    if (act === 'close') closeSettingsCard();
    else if (act === 'guest') { try { localStorage.setItem('lumora_guest', '1'); } catch (e) {} closeSettingsCard(); }
    else if (act === 'create') { acctDraft = { name: '', avatar: 'avatars/avatar-1.svg' }; paintSettings('welcome'); }
    else if (act === 'to-welcome') paintSettings('welcome');
    else if (act === 'to-name') paintSettings('name');
    else if (act === 'to-avatar') paintSettings('avatar');
    else if (act === 'to-password') paintSettings('password');
    else if (act === 'to-settings') paintSettings('settings', 'profiles');
    else if (act === 'profiles') paintSettings('profiles');
    else if (act === 'delete-cancel') { const back = acctDraft?.returnView || 'settings'; acctDraft = null;
      if (back === 'profiles') paintSettings('profiles'); else paintSettings('settings', 'profiles'); }
    else if (act === 'restore-deleted') { restoreDeletedProfile(); paintSettings('settings', 'profiles'); rerenderPage(); }
    else if (act === 'browse') closeSettingsCard();
    else if (act === 'show-pw') { const i = card.querySelector('#acct-pw'); i.type = i.type === 'password' ? 'text' : 'password'; el.textContent = i.type === 'password' ? 'Show' : 'Hide'; i.focus(); }
    else if (act === 'skip-password') finishAccount('');
    else if (act === 'sign-out') { localStorage.removeItem('lumora_current_user'); paintSettings('settings', 'account'); }
    else if (act === 'clear-list') { setWatchlist([]); paintSettings('settings', 'library'); }
    else if (act === 'clear-cont') { setContinue([]); paintSettings('settings', 'library'); }
    else if (act === 'clear-cache') { cache.clear(); try { sessionStorage.removeItem('lumora_cache_v4'); } catch (e) {} el.textContent = 'Cleared ✓'; }
  });
  card.querySelectorAll('[data-section]').forEach(el => el.onclick = () => {
    /* Pre-rendered sections: toggle classes only — no card repaint,
       no avatar re-decode, no scroll jump. Silk expand/collapse. */
    const key = el.dataset.section;
    const opening = !el.classList.contains('open-row');
    card.querySelectorAll('[data-section]').forEach(r => {
      const on = opening && r === el;
      r.classList.toggle('open-row', on);
      r.setAttribute('aria-expanded', String(on));
    });
    card.querySelectorAll('[data-sub]').forEach(sub =>
      sub.classList.toggle('open', opening && sub.dataset.sub === key));
    if (opening) requestAnimationFrame(() => {
      const sub = card.querySelector(`[data-sub="${key}"]`);
      const cr = card.getBoundingClientRect(), sr = sub.getBoundingClientRect();
      if (sr.bottom > cr.bottom - 16 && sr.top > cr.top + 90)
        card.scrollBy({ top: Math.min(sr.bottom - cr.bottom + 20, sr.top - cr.top - 90), behavior: 'smooth' });
    });
  });
  if (section) { const r = card.querySelector(`[data-section="${section}"]`); if (r) r.classList.add('open-row'); }
  card.querySelectorAll('[data-switch-profile]').forEach(el => el.onclick = () => {
    const i = +el.dataset.switchProfile, p = allProfiles()[i];
    if (!p) return;
    if (p.passwordHash && !(p.name === profile.name && p.avatar === profile.avatar)) { acctDraft = { unlockIndex: i }; paintSettings('unlock'); return; }
    activateProfile(p); paintSettings('settings', 'profiles'); rerenderPage();
  });
  card.querySelectorAll('[data-delete-profile]').forEach(el => el.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    acctDraft = { deleteIndex: +el.dataset.deleteProfile, returnView: view, deleteOpenedAt: Date.now() };
    paintSettings('delete-profile');
  });
  const deleteForm = card.querySelector('#acct-delete-form');
  if (deleteForm) {
    /* Root-cause guard: Delete used to be type=submit, so Enter /
       implicit submission / a same-gesture second click could submit
       the form the instant the dialog painted — one trash click looked
       like it deleted with no confirm. Now: form submit never deletes,
       Delete is type=button, disabled for 700ms after opening, and the
       handler re-checks the arm delay. Keep profile stays default. */
    deleteForm.onsubmit = e => { e.preventDefault(); };
    const confirmBtn = card.querySelector('#acct-delete-confirm');
    const openedAt = acctDraft?.deleteOpenedAt || Date.now();
    const armIn = Math.max(0, 700 - (Date.now() - openedAt));
    setTimeout(() => {
      if (confirmBtn.isConnected && acctDraft?.deleteOpenedAt === openedAt) {
        confirmBtn.disabled = false; confirmBtn.setAttribute('aria-disabled', 'false');
      }
    }, armIn);
    confirmBtn.onclick = async e => {
      e.preventDefault(); e.stopPropagation();
      if (!acctDraft || Date.now() - (acctDraft.deleteOpenedAt || 0) < 700) return;
      confirmBtn.disabled = true;
      const pw = card.querySelector('#acct-delete-pw')?.value || '';
      const res = await deleteProfileAt(acctDraft.deleteIndex, pw);
      if (!res.ok) { const err = card.querySelector('#acct-error'); err.textContent = res.error; err.hidden = false; confirmBtn.disabled = false; return; }
      acctDraft = null;
      if (!res.remaining) paintSettings('welcome');
      else paintSettings('settings', 'profiles');
      rerenderPage();
    };
  }
  card.querySelectorAll('[data-acct-avatar]').forEach(el => el.onclick = () => {
    acctDraft.avatar = `avatars/avatar-${el.dataset.acctAvatar}.svg`; paintSettings('avatar');
  });
  card.querySelectorAll('[data-defserver]').forEach(el => el.onclick = () => {
    store.set('lumora_watch_server', { id: el.dataset.defserver }); paintSettings('settings', 'playback');
  });
  card.querySelectorAll('[data-switch]').forEach(el => el.onclick = () => {
    const on = el.getAttribute('aria-checked') !== 'true', k = el.dataset.switch;
    if (k === 'theme') { const sk=currentSkin(); if(sk==='aurora'||sk==='noir') setSkin(on?'aurora':'noir'); else setTheme(on ? 'bright' : 'dark'); }
    else if (k === 'motion') { setPref('reduceMotion', on);
      if (on) document.documentElement.dataset.motion = 'reduced'; else delete document.documentElement.dataset.motion; }
    else if (k === 'hero') setPref('heroRotate', on);
    else if (k === 'sound') LumoraSound.setEnabled(on);
    paintSettings('settings', 'appearance');
  });
  const cardSoundVolume = card.querySelector('[data-sound-volume]');
  if (cardSoundVolume) {
    cardSoundVolume.oninput = () => {
      const value = LumoraSound.setVolume(cardSoundVolume.value);
      const out = card.querySelector('[data-sound-volume-value]');
      if (out) out.textContent = value + '%';
    };
    cardSoundVolume.onchange = () => LumoraSound.setVolume(cardSoundVolume.value, true);
  }
  const cardSub = card.querySelector('#card-sub');
  if (cardSub) cardSub._onPick = v => { setPref('subtitleLang', v); paintSettings('settings', 'playback'); };
  const langSel = card.querySelector('#card-lang');
  if (langSel) langSel._onPick = v => { setPref('language', v); cache.clear(); prefetched.clear();
    try { sessionStorage.removeItem('lumora_cache_v4'); } catch (e) {} paintSettings('settings', 'playback'); rerenderPage(); };
  const nameForm = card.querySelector('#acct-name-form');
  if (nameForm) nameForm.onsubmit = e => { e.preventDefault();
    const name = card.querySelector('#acct-name').value.trim();
    if (!name) { const err = card.querySelector('#acct-error'); err.textContent = 'Please enter your name.'; err.hidden = false; return; }
    acctDraft = { ...(acctDraft || {}), name, avatar: acctDraft?.avatar || 'avatars/avatar-1.svg' };
    paintSettings('avatar'); };
  const pwForm = card.querySelector('#acct-pw-form');
  if (pwForm) pwForm.onsubmit = e => { e.preventDefault();
    const pw = card.querySelector('#acct-pw').value;
    if (pw && pw.length < 4) { const err = card.querySelector('#acct-error'); err.textContent = 'Use at least 4 characters, or skip — no password.'; err.hidden = false; return; }
    finishAccount(pw); };
  const unlockForm = card.querySelector('#acct-unlock-form');
  if (unlockForm) unlockForm.onsubmit = async e => { e.preventDefault();
    const p = allProfiles()[acctDraft?.unlockIndex];
    const pw = card.querySelector('#acct-unlock-pw').value;
    if (!p || await sha256(p.name.toLowerCase() + ':' + pw) !== p.passwordHash) {
      const err = card.querySelector('#acct-error'); err.textContent = 'Wrong password.'; err.hidden = false; return; }
    activateProfile(p); acctDraft = null; paintSettings('settings', 'profiles'); };
}
async function finishAccount(pw) {
  const name = (acctDraft?.name || '').trim() || 'Profile';
  const avatar = acctDraft?.avatar || 'avatars/avatar-1.svg';
  const passwordHash = pw ? await sha256(name.toLowerCase() + ':' + pw) : null;
  const profiles = allProfiles();
  const existing = profiles.findIndex(p => p.name.toLowerCase() === name.toLowerCase());
  const rec = { id: existing >= 0 ? profiles[existing].id : 'p' + Date.now(), name, avatar, passwordHash };
  if (existing >= 0) profiles[existing] = rec; else profiles.push(rec);
  saveProfiles(profiles);
  const users = store.get('lumora_users', []);
  const ui = users.findIndex(u => (u.name || '').toLowerCase() === name.toLowerCase());
  const userRec = { id: ui >= 0 ? users[ui].id : Date.now(), name, avatar, passwordHash, local: true, createdAt: ui >= 0 ? users[ui].createdAt : Date.now() };
  if (ui >= 0) users[ui] = { ...users[ui], ...userRec }; else users.push(userRec);
  store.set('lumora_users', users);
  store.set('lumora_current_user', { id: userRec.id, name, avatar, hasPassword: !!pw, loginAt: Date.now() });
  try { localStorage.removeItem('lumora_guest'); } catch (e) {}
  activateProfile(rec); refreshProfileChrome();
  acctDraft = { name, avatar, hasPassword: !!pw };
  rerenderPage();
  paintSettings('done');
}
/* Settings links anywhere open the card in place — route never changes. */
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href="#/settings"]');
  if (!a) return;
  e.preventDefault(); e.stopImmediatePropagation();
  openSettingsCard('settings');
  if (a.dataset.profileAct === 'library') paintSettings('settings', 'library');
}, true);

/* ---------- Theme / nav / router ---------- */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('lumora_theme', t); } catch (e) {}
}
const themeBtn=document.getElementById('theme-btn'),themeMenu=document.getElementById('theme-menu');
function paintThemeMenu(){themeMenu.querySelectorAll('button[data-skin]').forEach(b=>{const on=b.dataset.skin===currentSkin();b.classList.toggle('active',on);b.setAttribute('aria-checked',on)});themeBtn.title='Theme: '+SKINS.find(x=>x[0]===currentSkin())[1]}
function openThemeMenu(){try{closeProfileMenu()}catch(e){}paintThemeMenu();themeMenu.hidden=false;themeBtn.setAttribute('aria-expanded','true');requestAnimationFrame(()=>themeMenu.classList.add('open'))}
function closeThemeMenu(){themeMenu.classList.remove('open');themeBtn.setAttribute('aria-expanded','false');setTimeout(()=>{if(!themeMenu.classList.contains('open'))themeMenu.hidden=true},180)}
let themeCloseTimer=null,themePinned=false,themeNavAt=0;
function shutThemeMenu(){themePinned=false;closeThemeMenu()}
themeBtn.onclick=e=>{e.stopPropagation();clearTimeout(themeCloseTimer);
  /* Hover already opened it: first click pins it open instead of toggling shut. */
  if(themeMenu.hidden||!themeMenu.classList.contains('open')){themePinned=true;openThemeMenu()}
  else if(!themePinned){themePinned=true;openThemeMenu()}
  else shutThemeMenu()};
themeBtn.parentElement.addEventListener('mouseenter',()=>{if(Date.now()-themeNavAt<700)return;clearTimeout(themeCloseTimer);openThemeMenu()});
themeBtn.parentElement.addEventListener('mouseleave',()=>{if(!themePinned)themeCloseTimer=setTimeout(closeThemeMenu,220)});
document.addEventListener('click',e=>{if(!e.target.closest('.theme-wrap'))shutThemeMenu()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){const inMenu=themeMenu.contains(document.activeElement);shutThemeMenu();if(inMenu)themeBtn.focus({preventScroll:true})}});
window.addEventListener('hashchange',()=>{themeNavAt=Date.now();clearTimeout(themeCloseTimer);shutThemeMenu();themeMenu.classList.remove('open');themeMenu.hidden=true});
/* Theme menu keyboard: ArrowUp/Down/Home/End move between themes
   (wrap), never scroll the page behind the open menu. */
document.addEventListener('keydown',e=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  const t=e.target;
  if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||t.isContentEditable))return;
  const menuOpen=!themeMenu.hidden&&themeMenu.classList.contains('open');
  const onBtn=t===themeBtn||themeBtn.contains(t);
  if(!menuOpen&&!onBtn)return;
  e.preventDefault();e.stopPropagation();
  if(!menuOpen){themePinned=true;openThemeMenu()}
  const items=[...themeMenu.querySelectorAll('button[data-skin]')];
  if(!items.length)return;
  const cur=items.indexOf(document.activeElement);
  let next;
  if(e.key==='Home')next=0;
  else if(e.key==='End')next=items.length-1;
  else if(cur<0)next=e.key==='ArrowDown'?0:items.length-1;
  else next=(cur+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
  items[next].focus({preventScroll:true});
},true);
paintThemeMenu();
document.addEventListener('click', e => { const c = e.target.closest && e.target.closest('button[data-skin]');
  if (!c) return; setSkin(c.dataset.skin);
  if (c.closest('#theme-menu')) { shutThemeMenu(); themeBtn.blur(); }
  if (document.querySelector('.settings-card')) paintSettings('settings', 'appearance');
  else if (location.hash.startsWith('#/settings')) viewSettings(); });
/* Profile hover card (Mohamed 2026-12-31, one-by-one after navbar):
   hovering the avatar shows the profile card on every page, moving away
   hides it — same fast/smooth hover showcase as Watch Party. Clicking the
   avatar still opens the full Settings card exactly as before; touch has
   no hover, so tap behaviour is unchanged. */
const profileBtn = document.getElementById('profile-btn');
const profileMenu = document.getElementById('profile-menu');
let profileCloseTimer = null, profileHideTimer = null, profileRaf = null, profileSuppress = false;
function positionProfileMenu() {
  if (!profileBtn || !profileMenu || profileMenu.hidden) return;
  const r = profileBtn.getBoundingClientRect();
  const w = profileMenu.offsetWidth || 264;
  profileMenu.style.top = Math.round(r.bottom + 12) + 'px';
  profileMenu.style.left = Math.round(Math.max(10, Math.min(r.right - w, innerWidth - w - 10))) + 'px';
}
function profileMenuLoop() {
  positionProfileMenu();
  if (profileMenu && !profileMenu.hidden) profileRaf = requestAnimationFrame(profileMenuLoop);
}
function fillProfileMenu() {
  const p = currentProfile();
  const profiles = allProfiles();
  const user = store.get('lumora_current_user', null);
  const guest = !hasAccount();
  const idx = Math.max(0, profiles.findIndex(x => x.name === p.name && x.avatar === p.avatar));
  document.getElementById('profile-menu-name').textContent = guest ? 'No account' : displayName(p.name);
  const menuAvatar = document.getElementById('profile-menu-avatar');
  menuAvatar.classList.toggle('empty-avatar-img', guest);
  profileMenu.classList.toggle('guest-menu', guest);
  menuAvatar.hidden = guest;
  if (guest) menuAvatar.removeAttribute('src'); else menuAvatar.src = avatarUrl(p.avatar);
  const libLink = document.querySelector('[data-profile-act="library"]');
  if (libLink) libLink.hidden = guest;
  const setLink = document.querySelector('[data-profile-act="settings"]');
  if (setLink) setLink.textContent = guest ? 'Settings' : 'Profile & Settings';
  document.getElementById('profile-menu-theme').textContent =
    'Theme: ' + SKINS.find(x => x[0] === currentSkin())[1];
  document.getElementById('profile-menu-profiles').innerHTML =
    profiles.map((x, i) => `<span class="profile-tile menu-tile"><button type="button" data-profile-switch="${i}" class="${x.name === p.name && x.avatar === p.avatar ? 'sel' : ''}" aria-label="Switch to ${esc(displayName(x.name))}">
      <img decoding="async" src="${esc(avatarUrl(x.avatar))}" alt=""><span>${esc(displayName(x.name))}${x.passwordHash ? ' <svg class="lock-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="9" rx="2"/></svg>' : ''}</span></button><button type="button" class="profile-delete" data-profile-delete="${i}" aria-label="Delete profile ${esc(displayName(x.name))}" title="Delete profile">${trashIc}</button></span>`).join('') +
    `<button type="button" class="${guest ? 'guest-add-account' : ''}" data-profile-add aria-label="${guest ? 'Add account' : 'Add profile'}"><span class="profile-menu-add">${guest ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="8" r="3.4"/><path d="M4.6 19.2c.8-3 2.8-4.5 5.4-4.5 1.7 0 3.1.65 4.1 1.9"/><path d="M15.5 5.5H19a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 18.5h-3.5"/><path d="m14.5 9.5 2.5 2.5-2.5 2.5"/></svg>' : '+'}</span><span>${guest ? 'Add account' : 'Add'}</span></button>`;
}
function openProfileMenu() {
  try{shutThemeMenu()}catch(e){}
  if (!profileBtn || !profileMenu || profileSuppress || settingsOverlay) return;
  clearTimeout(profileCloseTimer); clearTimeout(profileHideTimer);
  if (profileMenu.hidden) {
    fillProfileMenu();
    profileMenu.hidden = false;
    positionProfileMenu();
    requestAnimationFrame(() => { profileMenu.classList.add('open'); positionProfileMenu(); });
    cancelAnimationFrame(profileRaf); profileRaf = requestAnimationFrame(profileMenuLoop);
  }
  const nav = document.getElementById('nav');
  if (nav) {
    nav.classList.add('nav-profile-open');
    /* Root fix (inconsistent on every page): hovering the avatar of the
       MINIMIZED navbar also hovers the navbar, which expands and moves
       the avatar ~140px away from a stationary pointer — pointerleave
       then closed the card by itself within ~300ms, timing varying by
       page. Freeze the navbar at the exact scale it had when the card
       opened (minimized stays minimized, expanded stays expanded) so
       the avatar never moves out from under the pointer. Released on
       close, when the navbar resumes its normal hover behaviour. */
    if (!nav.dataset.profileFrozen) {
      const r = nav.getBoundingClientRect();
      const s = nav.offsetWidth ? r.width / nav.offsetWidth : 1;
      if (s > 0.5 && s < 0.99) {
        nav.dataset.profileFrozen = '1';
        nav.style.transform = 'translateX(-50%) scale(' + s.toFixed(4) + ')';
      }
    }
    positionProfileMenu();
  }
  profileBtn.setAttribute('aria-expanded', 'true');
}
function closeProfileMenu() {
  clearTimeout(profileCloseTimer);
  if (!profileMenu) return;
  profileMenu.classList.remove('open');
  const nav = document.getElementById('nav');
  if (nav) {
    nav.classList.remove('nav-profile-open');
    if (nav.dataset.profileFrozen) { delete nav.dataset.profileFrozen; nav.style.transform = ''; }
  }
  if (profileBtn) profileBtn.setAttribute('aria-expanded', 'false');
  clearTimeout(profileHideTimer);
  profileHideTimer = setTimeout(() => {
    if (!profileMenu.classList.contains('open')) { profileMenu.hidden = true; cancelAnimationFrame(profileRaf); }
  }, 190);
}
function scheduleCloseProfileMenu() {
  clearTimeout(profileCloseTimer);
  profileCloseTimer = setTimeout(() => {
    /* Still hovering the avatar/card (e.g. profile switch re-rendered the
       button under the pointer and focus fell to body): stay open. */
    if (profileMenu.matches(':hover') || profileBtn.matches(':hover')) return;
    const ae = document.activeElement;
    if (ae && (profileMenu.contains(ae) || ae === profileBtn) && ae.matches(':focus-visible')) return;
    closeProfileMenu();
  }, 180);
}
if (profileBtn && profileMenu) {
  profileBtn.setAttribute('aria-haspopup', 'menu');
  profileBtn.setAttribute('aria-expanded', 'false');
  const hoverFine = () => matchMedia('(hover:hover) and (pointer:fine)').matches;
  [profileBtn, profileMenu].forEach(el => {
    el.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch' && hoverFine()) openProfileMenu(); });
    el.addEventListener('pointerleave', e => {
      if (e.pointerType === 'touch') return;
      profileSuppress = false;
      scheduleCloseProfileMenu();
    });
    /* Keyboard focus only: touch/programmatic focus (incl. focus returning
       to the avatar when Settings closes) must not pop the card open. */
    el.addEventListener('focusin', e => { if (e.target.matches && e.target.matches(':focus-visible')) openProfileMenu(); });
    el.addEventListener('focusout', e => {
      if (!profileMenu.contains(e.relatedTarget) && e.relatedTarget !== profileBtn) {
        profileSuppress = false;
        scheduleCloseProfileMenu();
      }
    });
  });
  profileBtn.onclick = e => { e.stopPropagation(); closeProfileMenu(); openSettingsCard('settings'); };
  profileMenu.addEventListener('click', e => {
    const del = e.target.closest('[data-profile-delete]');
    if (del) {
      e.preventDefault(); e.stopPropagation();
      acctDraft = { deleteIndex: +del.dataset.profileDelete, returnView: 'settings', deleteOpenedAt: Date.now() };
      closeProfileMenu(); openSettingsCard('delete-profile'); return;
    }
    const sw = e.target.closest('[data-profile-switch]');
    if (sw) {
      const profiles = allProfiles(), p = profiles[+sw.dataset.profileSwitch];
      if (!p) return;
      const cur = currentProfile();
      if (p.passwordHash && !(p.name === cur.name && p.avatar === cur.avatar)) {
        acctDraft = { unlockIndex: +sw.dataset.profileSwitch };
        closeProfileMenu(); openSettingsCard('unlock'); return;
      }
      activateProfile(p); fillProfileMenu(); positionProfileMenu(); rerenderPage(); return;
    }
    if (e.target.closest('[data-profile-add]')) {
      acctDraft = { name: '', avatar: 'avatars/avatar-1.svg' };
      closeProfileMenu(); openSettingsCard('welcome'); return;
    }
    if (e.target.id === 'profile-menu-theme') {
      cycleSkin(); fillProfileMenu(); return;
    }
    const act = e.target.closest('[data-profile-act]');
    if (act) {
      e.preventDefault(); e.stopPropagation();
      closeProfileMenu(); openSettingsCard('settings');
      if (act.dataset.profileAct === 'library') paintSettings('settings', 'library');
    }
  });
  document.addEventListener('click', e => {
    /* A profile switch re-renders the clicked button, detaching e.target —
       that click was inside the card, never an outside click. */
    if (!e.target.isConnected) return;
    if (!profileMenu.hidden && !profileMenu.contains(e.target) && !profileBtn.contains(e.target)) closeProfileMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !profileMenu.hidden) { profileSuppress = true; closeProfileMenu(); }
  });
  window.addEventListener('hashchange', closeProfileMenu);
  window.addEventListener('resize', positionProfileMenu);
}
refreshProfileChrome();
let searchTimer;
document.getElementById('nav-search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  searchTimer = setTimeout(() => {
    if (!q) return;
    if (location.hash.startsWith('#/search')) {
      const pageInput = document.getElementById('search-input');
      if (pageInput) { pageInput.value = q; pageInput.dispatchEvent(new Event('input', { bubbles: true })); return; }
    }
    location.hash = '#/search/' + encodeURIComponent(q);
  }, 450);
});
function setActive(route) {
  document.querySelectorAll('[data-route]').forEach(a => {
    const on = a.dataset.route === route;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
/* Update the URL (category / search / season / episode) without rerouting.
   push=true adds a history entry so Back returns to the previous state. */
function setHashSilently(hash, push = true) {
  if (location.hash === hash) { currentHash = hash; return; }
  try { (push ? history.pushState : history.replaceState).call(history, null, '', hash); } catch (e) {}
  if (push) { navStack = navStack.slice(0, navIndex + 1); navStack.push(hash); navIndex++; }
  else if (navStack[navIndex]) navStack[navIndex] = hash;
  currentHash = hash;
}
/* Prefetch on intent: hovering/focusing a nav or See All link warms its data. */
const PREFETCH = {
  '#/movies': () => tmdb('/discover/movie', { page: 1, sort_by: 'popularity.desc', 'vote_count.gte': 100 }),
  '#/movies/popular': () => tmdb('/discover/movie', { page: 1, sort_by: 'popularity.desc', 'vote_count.gte': 100 }),
  '#/movies/top-rated': () => tmdb('/movie/top_rated', { page: 1 }),
  '#/series': () => tmdb('/discover/tv', { page: 1, sort_by: 'popularity.desc', 'vote_count.gte': 100 }),
  '#/series/popular': () => tmdb('/discover/tv', { page: 1, sort_by: 'popularity.desc', 'vote_count.gte': 100 }),
  '#/trending': () => tmdb('/trending/all/week'),
  '#/categories': () => tmdb('/discover/movie', { page: 1, with_genres: 28, sort_by: 'popularity.desc', 'vote_count.gte': 100 }),
  '#/anime': () => tmdb('/discover/tv', { page: 1, sort_by: 'popularity.desc', with_genres: 16, with_original_language: 'ja', 'vote_count.gte': 100 }),
  '#/kdrama': () => tmdb('/discover/tv', { page: 1, sort_by: 'popularity.desc', with_original_language: 'ko', with_origin_country: 'KR', 'vote_count.gte': 100 }),
  '#/moroccan': () => regionPool('moroccan', 'movie', {}, 1),
  '#/hindi': () => regionPool('hindi', 'movie', {}, 1)
};
const prefetched = new Set();
document.addEventListener('pointerover', e => {
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if (!a) return;
  const fn = PREFETCH[a.getAttribute('href')];
  if (fn && !prefetched.has(a.getAttribute('href'))) { prefetched.add(a.getAttribute('href')); fn().catch(() => {}); }
}, { passive: true });
document.addEventListener('focusin', e => {
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if (a && PREFETCH[a.getAttribute('href')] && !prefetched.has(a.getAttribute('href'))) {
    prefetched.add(a.getAttribute('href')); PREFETCH[a.getAttribute('href')]().catch(() => {});
  }
});
const scrollPos = new Map();
let navStack = [location.hash || '#/'], navIndex = 0, rendering = false, currentHash = location.hash || '#/';
let pendingClickHash = null; /* a link click is fresh nav, never Back-restore */
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
let scrollTick = false;
window.addEventListener('scroll', () => {
  if (rendering || scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => { scrollTick = false;
    document.getElementById('nav').classList.toggle('scrolled', window.scrollY > 24);
    if (!rendering) scrollPos.set(currentHash, window.scrollY); });
}, { passive: true });
let keepSettingsOnce = false;
function rerenderPage() { keepSettingsOnce = true; router(); }
const originRoute = type => {
  try { const o = sessionStorage.getItem('lumora_origin_route');
    if (['anime','kdrama','moroccan','hindi','categories'].includes(o)) return o; } catch (e) {}
  return type === 'tv' ? 'series' : 'movies';
};
async function router() {
  clearInterval(heroTimer);
  const hash = location.hash || '#/';
  // back/forward vs fresh navigation, from our own stack
  let restore = null;
  const viaClick = pendingClickHash === hash;
  pendingClickHash = null;
  if (hash !== currentHash) {
    scrollPos.set(currentHash, window.scrollY);
    if (!viaClick && navStack[navIndex - 1] === hash) { navIndex--; restore = scrollPos.get(hash) ?? 0; }
    else if (!viaClick && navStack[navIndex + 1] === hash) { navIndex++; restore = scrollPos.get(hash) ?? 0; }
    else { navStack = navStack.slice(0, navIndex + 1); navStack.push(hash); navIndex++; }
  }
  currentHash = hash;
  rendering = true;
  window.scrollTo({ top: 0, behavior: 'instant' });
  const parts = hash.replace(/^#\//, '').split('/').filter(Boolean);
  if (parts[0] !== 'search') { const ni = document.getElementById('nav-search'); if (ni) ni.value = ''; }
  const [head, a, b, c, d] = parts;
  /* A route change always closes the Settings dialog (it persisted over
     the new page, body scroll locked) — except the settings route itself,
     which opens it. */
  if (head !== 'settings' && !keepSettingsOnce) closeSettingsCard();
  keepSettingsOnce = false;
  closeProfileMenu();
  /* Navbar hover-expand must never stick: a clicked nav link keeps focus
     across the route change and held the pill expanded on the new page.
     Blur nav focus on navigation — except the search input while typing
     on the search route itself. */
  const ae = document.activeElement;
  if (ae && ae.closest && ae.closest('#nav') && !(head === 'search' && ae.id === 'nav-search')) ae.blur();
  /* Minimized by default on EVERY page: after a nav click the pointer
     still rests over the pill, so :hover alone kept it expanded on the
     new page. Suppress hover-expand until the pointer leaves the nav
     once (listener below), then hover works normally again. */
  const navEl = document.getElementById('nav');
  if (navEl && head !== 'search') { navEl.classList.add('nav-suppress'); navSuppressArmed = true; }
  try {
    if (!head) { setActive('home'); await viewHome(); }
    else if (head === 'movies') { setActive('movies'); await viewMovies(a); }
    else if (head === 'series') { setActive('series'); await viewSeries(); }
    else if (head === 'trending') { setActive(''); await viewTrending(); }
    else if (head === 'anime') { setActive('anime'); if (a) await viewAnimeGrid(a); else await viewAnime(); }
    else if (head === 'kdrama') { setActive('kdrama'); if (a) await viewKdramaGrid(a); else await viewKdrama(); }
    else if (head === 'moroccan' || head === 'hindi') { setActive(head); if (a) await viewRegionGrid(head, a); else await viewRegion(head); }
    else if (head === 'categories') { setActive('categories'); await viewCategories(a, b); }
    else if (head === 'search') { setActive('search'); await viewSearch(a ? decodeURIComponent(a) : ''); }
    else if (head === 'title') { setActive(originRoute(a)); await viewDetail(a, b, c); }
    else if (head === 'watch') { setActive(originRoute(a)); await viewWatch(a, b, c, d); }
    else if (head === 'studio') { setActive(''); await viewStudio(a, b, c); }
    else if (head === 'settings') { setActive('home'); await viewHome();
      try { history.replaceState(null, '', '#/'); } catch (e) {} currentHash = '#/'; openSettingsCard('settings'); }
    else { setActive(''); app.innerHTML = `<div class="empty" style="padding-top:180px"><h2>Page not found</h2><p><a href="#/" style="color:var(--violet2);font-weight:700">Back to Home</a></p></div>`; }
  } catch (e) { app.innerHTML = fail(e); }
  if (restore != null) {
    const target = restore;
    let cancelled = false;
    const cancel = () => { cancelled = true; };
    addEventListener('wheel', cancel, { once: true, passive: true });
    addEventListener('touchmove', cancel, { once: true, passive: true });
    const apply = () => { if (!cancelled && currentHash === hash &&
      document.documentElement.scrollHeight >= target + innerHeight * 0.5)
      window.scrollTo({ top: target, behavior: 'instant' }); };
    apply(); requestAnimationFrame(apply);
    [120, 450, 900].forEach(ms => setTimeout(apply, ms));
  } else {
    /* Fresh route (incl. Search -> Home click): top AFTER async render too,
       layout growth / scroll anchoring must not land mid-page. */
    const top = () => { if (currentHash === hash) window.scrollTo({ top: 0, behavior: 'instant' }); };
    top(); requestAnimationFrame(top);
  }
  requestAnimationFrame(() => { rendering = false; });
}
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if (!a) return;
  scrollPos.set(currentHash, window.scrollY);
  const href = a.getAttribute('href');
  pendingClickHash = href;
  try { const from = (currentHash || '').replace(/^#\//, '').split('/')[0];
    if (['anime','kdrama','moroccan','hindi','categories','movies','series',''].includes(from))
      sessionStorage.setItem('lumora_origin_route', from || 'home'); } catch (e) {}
  setTimeout(() => { if (pendingClickHash === href) pendingClickHash = null; }, 1500);
  if (href === currentHash) window.scrollTo({ top: 0, behavior: 'instant' }); /* same-page Home click */
}, true);
/* Nav clicks must never be lost: the pill scales on hover, so the link
   moves between mousedown/mouseup and the click can vanish (Home from
   Search, Series from Watch). Navigate on pointerdown instead. */
document.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const a = e.target.closest && e.target.closest('#nav a[href^="#/"]');
  if (!a) return;
  const href = a.getAttribute('href');
  scrollPos.set(currentHash, window.scrollY);
  pendingClickHash = href;
  if (href === currentHash) window.scrollTo({ top: 0, behavior: 'instant' });
  else location.hash = href;
}, true);
window.addEventListener('hashchange', router);
/* Pointer left the navbar once after a navigation: hover-expand re-arms. */
let navSuppressArmed = false;
document.addEventListener('pointermove', e => {
  if (!navSuppressArmed) return; /* no DOM work on every mouse move */
  const navEl = document.getElementById('nav');
  if (!navEl || !navEl.classList.contains('nav-suppress')) { navSuppressArmed = false; return; }
  if (!(e.target.closest && e.target.closest('#nav'))) {
    navEl.classList.remove('nav-suppress'); navSuppressArmed = false;
  }
}, { passive: true });
router();
