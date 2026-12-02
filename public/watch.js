/* ============================================================
   ZEUS - watch.js
   Premium video player page (1Tube / Netplayz "floating
   controls" style):
   - Cinematic entrance lighting on open (click skips)
   - Top chrome bar: back + title + runtime on the left; the
     🌐 Servers picker on the right.
   - Providers in the Servers modal: Vidora remains the default;
     Vidy uses only its documented movie/TV routes. Netplayz is not
     selectable because no official embed/player method is verified.
   - SERVER LOADING (loadServerInIframe): an iframe load/error/timeout
     reports document navigation only, not playable media. Provider
     page-load hints appear in the selector; Vidy playback events are
     separately origin-checked against its documented message format.
   - Engine health stats in localStorage (zeus_engine_stats_v2,
     ok/fail timestamp arrays capped at 10 per 24h), strict
     FAILED rule (confirmed events only), "Test servers" bulk
     checker (hidden-iframe load tests, 8s — HINTS ONLY in
     zeus_engine_hints_v1, a missed test NEVER fails a server),
     "Report server" button, status dots, "Hide failed" toggle,
     "Unstable" labels (confirmed evidence only) and a "Reset
     status" button that wipes stale health data.
   - AUTO (Source Checker, ON by default — zeus_auto_mode_v1):
     tries visible provider pages in list order and keeps the first
     iframe document that loads. This is not proof of playable media;
     Vidy playback is observed only through its documented outbound
     PLAYER_EVENT messages. A dead page may trigger another provider.
   - AutoNext Episode toggle (TV only, below the player): when
     ON, the next episode loads automatically when the video
     ends (postMessage from the source player) or when every
     source fails.
   - TV season / episode controls with prev/next navigation
   - Title info card + watchlist toggle below the player
   ============================================================ */

'use strict';

/* ---------------- Supported provider URL builders ----------------
   Vidora's normal player route is unchanged. Vidy uses its documented
   title-specific routes. Netplayz uses only the public movie Watch URL the
   user supplied; no TV URL, stream endpoint, or remote-control API is inferred. */
const SERVER_URLS = {
  vidora: (id, s, e, type) => type === 'tv' ? `https://vidora.ac/tv/${id}/${s}/${e}` : `https://vidora.ac/movie/${id}`,
  vidy: (id, s, e, type) => window.ZeusExternalProviders?.vidyEmbedUrl({ id, type, season: s, episode: e }) || null,
  netplayz: (id, s, e, type) => window.ZeusExternalProviders?.netplayzMovieWatchUrl({ id, type }) || null
};

/* localStorage keys (independent of the watchlist storage) */
const SERVER_PREF_KEY = 'zeus_watch_server';   // { id } — last picked server

/* ---------------- Source Checker (server health) ----------------
   All health data is keyed by SERVER (serverKey = the
   data-server key of the SERVER_URLS map), never by label, so
   "Hide failed", the dots and the fallback rotation all act on
   real backend health.                                       */
const SERVER_STATS_KEY = 'zeus_engine_stats_v2';         // engineKey -> { ok, fail, lastOk, lastFail, okTimes[], failTimes[] }
const ENGINE_HINTS_KEY = 'zeus_engine_hints_v1';         // engineKey -> { lastPreflightOk, lastPreflightFail } — HINTS ONLY, never fail stats
const LAST_GOOD_SERVER_KEY = 'zeus_last_good_engine_v1'; // { movie|tv: engineKey }
const HIDE_FAILED_PREF_KEY = 'zeus_hide_failed_v1';
const AUTO_MODE_KEY = 'zeus_auto_mode_v1';                // "1" | "0" — AUTO (Source Checker) mode
const AUTO_NEXT_KEY = 'zeus_autonext_v1';                 // "1" | "0" — AutoNext Episode (TV only)
const DAY_MS = 24 * 60 * 60 * 1000; // recency window for stats
const RECENT_WINDOW_MS = 30 * 60 * 1000; // 30-minute window for instant-fail rule
const MAX_EVENT_TIMES = 10;          // cap for the ok/fail timestamp arrays

/* Session-level hard fails: servers that demonstrably broke
   during THIS browsing session. ONLY these events may add a
   hard fail: the iframe load TIMEOUT (loadServerInIframe gave
   up on the server) or the user clicking "Report server". A
   "Test servers" miss NEVER hard-fails a server. A hard fail
   hides the server instantly (with "Hide failed" ON) and a
   confirmed load success clears it. */
const SESSION_HARD_FAIL = new Set();

/* Server load timeouts: AUTO / manual loads wait up to 10s for
   the iframe 'load' event; "Test servers" probes wait 8s. */
const SERVER_LOAD_TIMEOUT_MS = 10000;
const SERVER_TEST_TIMEOUT_MS = 8000;

/* Test-server HINTS: "Test servers" probes (hidden-iframe
   load tests) persist their outcome in localStorage
   (zeus_engine_hints_v1 -> { serverKey: { lastPreflightOk,
   lastPreflightFail } }). A hint is ONLY a subtle signal — it
   NEVER writes health stats, NEVER marks a server FAILED and
   NEVER hides an item; it just adds a soft "maybe ok" halo to
   otherwise-unknown yellow dots. */
const engineHintMemory = {}; // session fallback when localStorage is blocked

function readEngineHints() {
  try {
    return JSON.parse(localStorage.getItem(ENGINE_HINTS_KEY)) || {};
  } catch (e) { return {}; }
}

/** Remember one preflight outcome as a HINT (PART 1).
 *  Success updates lastPreflightOk, a miss updates
 *  lastPreflightFail — but NOTHING is ever recorded as a FAIL
 *  stat and the engine is never added to SESSION_HARD_FAIL. */
function recordEngineHint(engine, ok) {
  const hints = readEngineHints();
  const entry = hints[engine]
    || engineHintMemory[engine]
    || { lastPreflightOk: 0, lastPreflightFail: 0 };
  if (ok) entry.lastPreflightOk = Date.now();
  else entry.lastPreflightFail = Date.now();
  hints[engine] = entry;
  engineHintMemory[engine] = entry; // session fallback
  try {
    localStorage.setItem(ENGINE_HINTS_KEY, JSON.stringify(hints));
  } catch (e) { /* storage blocked — memory hint only */ }
}

/** True when the engine's LATEST preflight hint (fresh within
 *  24h) was a SUCCESS. Sorting signal for AUTO only. */
function hasPreflightOkHint(engine) {
  const h = readEngineHints()[engine] || engineHintMemory[engine];
  if (!h || !h.lastPreflightOk) return false;
  if (Date.now() - h.lastPreflightOk >= DAY_MS) return false;
  return !h.lastPreflightFail || h.lastPreflightOk >= h.lastPreflightFail;
}

/* ---------------- State ---------------- */
let watchId = null;
let watchType = 'movie';          // 'movie' | 'tv'
let currentSeason = 1;
let currentEpisode = 1;
let activeServer = null;          // the server currently loaded / being loaded
let seasonsCache = [];            // seasons list for the show
let episodeCache = new Map();     // seasonNumber -> episodes[]
let infoLoaded = false;

/* Auto-fallback state */
let serverLoaded = false;         // the current iframe document loaded; not proof of playable media
let vidyPlaybackEventSeen = false; // only Vidy's documented outbound event marks playback activity
let fallbacksUsed = 0;            // auto-switch cycles since the last manual pick
const MAX_AUTO_FALLBACKS = 4;     // guard: at most 4 automatic fallback cycles

/* Source Checker state */
let hideFailedServers = true;     // "Hide failed" toggle (default ON)
let switchGeneration = 0;        // guards async server picks against user clicks
let autoMode = true;             // AUTO (Source Checker) — ON by default (zeus_auto_mode_v1)
let autoSelectRunning = false;    // an autoSelectBestServer() pass is in flight
let autoSelectAbort = null;       // set while a pass runs — a user pick aborts it
let pendingPlayerLoad = null;     // in-flight player load — superseded by the next one
let testingServers = false;      // a "Test servers" probe run is in flight
let manualSourceCheck = false;   // manual server click -> "Checking sources…" overlay

/* AutoNext state (TV only) */
let autoNextEnabled = false;     // AutoNext Episode toggle (zeus_autonext_v1)
let autoNextFailHops = 0;        // consecutive failure-triggered hops (guard against loops)
let lastAutoNextAt = 0;          // cooldown between AutoNext advances
const AUTO_NEXT_MAX_FAIL_HOPS = 3;

document.addEventListener('DOMContentLoaded', async () => {
  initCommonUI();

  const id = getUrlParam('id');
  const type = getUrlParam('type');

  if (!id || !/^\d+$/.test(id)) {
    hideCineOverlay(true);
    showInvalidState($('#watch-container'), 'Missing or invalid video ID. Please open this page from a valid title link.');
    return;
  }

  watchId = id;
  watchType = type === 'tv' ? 'tv' : 'movie';

  if (watchType === 'tv') {
    // Accept both season/episode and s/e URL styles
    const season = parseInt(getUrlParam('season') || getUrlParam('s'), 10);
    const episode = parseInt(getUrlParam('episode') || getUrlParam('e'), 10);
    const hasSeason = Number.isFinite(season) && season > 0;
    const hasEpisode = Number.isFinite(episode) && episode > 0;
    currentSeason = hasSeason ? season : 1;
    currentEpisode = hasEpisode ? episode : 1;
    // TV opened with NO episode selected in the URL -> resume the
    // last watched episode (Continue Watching), else the first
    // episode. buildServerUrl() reads these two values, and
    // explicit season/episode links are never overridden.
    if (!hasSeason && !hasEpisode) applyLastWatchedEpisode();
  }

  restoreAutoMode();
  restoreAutoNext();
  initPlayerChrome();
  initServerList();
  playCineEntrance();
  initCleanModeScrollRelease();

  loadWatchInfo();

  if (watchType === 'tv') {
    $('#episode-controls').hidden = false;
    const autonextBar = $('#autonext-bar');
    if (autonextBar) autonextBar.hidden = false; // AutoNext is TV-only
    loadSeasonControls();
  }

  // Default server selection. AUTO mode simply tries every
  // visible server in list order and keeps the first one that
  // LOADS (loadServerInIframe); with AUTO off (legacy
  // preference), the quiet smart pick runs instead (last good
  // → highest score → first server).
  const generation = switchGeneration;
  if (autoMode) {
    await autoSelectBestServer();
  } else {
    await initSmartServerSelection();
    if (generation === switchGeneration) {
      await setActiveServer(activeServer, false, 'initial');
    }
  }
});

/* ============================================================
   TV DEFAULT EPISODE
   When a TV watch URL carries no season/episode, start from the
   user's last watched episode (Continue Watching public API),
   else stay on S1E1. Read-only — it never writes CW storage and
   never touches an explicit season/episode link.
   ============================================================ */
function applyLastWatchedEpisode() {
  try {
    if (!window.ZeusCW || typeof window.ZeusCW.list !== 'function') return;
    const entry = window.ZeusCW.list()
      .find((e) => e && e.type === 'tv' && String(e.id) === String(watchId));
    if (!entry) return; // nothing watched yet -> first episode
    const s = parseInt(entry.season, 10);
    const ep = parseInt(entry.episode, 10);
    if (Number.isFinite(s) && s > 0) currentSeason = s;
    if (Number.isFinite(ep) && ep > 0) currentEpisode = ep;
  } catch (e) { /* corrupt storage — keep the S1E1 default */ }
}

/* ============================================================
   PLAYER CHROME (top bar — floating controls): back + title on
   the left; Quality 1080p / Audio & Subtitles popovers and the
   🌐 Servers picker on the right (AUTO lives in the Servers
   modal — "AUTO Best" is the only AUTO trigger)
   ============================================================ */
function initPlayerChrome() {
  // Back button
  const back = $('#chrome-back');
  if (back) {
    back.addEventListener('click', () => {
      if (window.history.length > 1) window.history.back();
      else window.location.href = 'index.html';
    });
  }

  // Server picker modal
  const serversBtn = $('#servers-btn');
  if (serversBtn) serversBtn.addEventListener('click', openServerModal);
  const closeBtn = $('#server-modal-close');
  if (closeBtn) closeBtn.addEventListener('click', closeServerModal);
  const backdrop = $('#server-modal-backdrop');
  if (backdrop) backdrop.addEventListener('click', closeServerModal);

  // Source Checker: "Report server" button (modal header)
  const reportBtn = $('#report-server-btn');
  if (reportBtn) reportBtn.addEventListener('click', reportCurrentServer);

  // Source Checker: "Test servers" button (modal header, PART 5)
  const testBtn = $('#test-servers-btn');
  if (testBtn) testBtn.addEventListener('click', testServersForActiveTab);

  // Source Checker: "Reset status" button (modal header, PART 7).
  // Users upgrading from the old buggy health data (everything
  // UNSTABLE) start fresh: wipes the stored stats + preflight
  // hints, the session hard-fail set and the in-memory hint
  // cache, then repaints the dots.
  const resetBtn = $('#reset-server-stats-btn');
  if (resetBtn) resetBtn.addEventListener('click', resetServerStats);

  // AUTO Best (modal header) — the ONLY AUTO trigger on the
  // page. Force AUTO ON, close the modal and try every visible
  // server in list order until one loads.
  const autoModalBtn = $('#auto-modal-btn');
  if (autoModalBtn) {
    autoModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      autoMode = true;
      try {
        localStorage.setItem(AUTO_MODE_KEY, '1');
      } catch (storageError) { /* private mode — session only */ }
      autoSelectBestServer();
    });
  }

  // Source Checker: "Hide failed" toggle (modal header, default ON)
  const hideToggle = $('#hide-failed-toggle');
  if (hideToggle) {
    try {
      hideFailedServers = localStorage.getItem(HIDE_FAILED_PREF_KEY) !== '0';
    } catch (storageError) { /* private mode — keep default */ }
    hideToggle.setAttribute('aria-pressed', String(hideFailedServers));
    hideToggle.classList.toggle('on', hideFailedServers);
    hideToggle.addEventListener('click', () => {
      hideFailedServers = !hideFailedServers;
      try {
        localStorage.setItem(HIDE_FAILED_PREF_KEY, hideFailedServers ? '1' : '0');
      } catch (storageError) { /* ignore */ }
      hideToggle.setAttribute('aria-pressed', String(hideFailedServers));
      hideToggle.classList.toggle('on', hideFailedServers);
      updateServerDots();
    });
  }

  // Escape closes the modal
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeServerModal();
  });
}

/** Restore the AUTO (Source Checker) preference — default ON.
 *  The default is persisted on first load so the key always
 *  holds the current state ("1" | "0"). */
function restoreAutoMode() {
  try {
    const saved = localStorage.getItem(AUTO_MODE_KEY);
    if (saved === '0') {
      autoMode = false;
    } else {
      autoMode = true;
      if (saved !== '1') localStorage.setItem(AUTO_MODE_KEY, '1');
    }
  } catch (e) { /* storage blocked — keep default */ }
}

/* ---------------- AutoNext Episode (TASK 2.3, TV only) ----------------
   A toggle switch below the player. When ON:
   - the next episode loads automatically when the video ENDS
     (best-effort postMessage from the source player — VidLink
     and friends emit end events; origin-checked) —
   - and when every Premium source fails for the current
     episode (each server gets its 7s proof window; after the
     whole trial fails, AutoNext hops instead of giving up).
   Guarded: max 3 consecutive failure-triggered hops (reset by
   any confirmed playback or manual pick) + a 15s cooldown. */
function restoreAutoNext() {
  try {
    autoNextEnabled = localStorage.getItem(AUTO_NEXT_KEY) === '1';
  } catch (e) { /* storage blocked — keep default OFF */ }
  const input = $('#autonext-toggle-input');
  if (input) {
    input.checked = autoNextEnabled;
    input.addEventListener('change', () => {
      autoNextEnabled = input.checked;
      try {
        localStorage.setItem(AUTO_NEXT_KEY, autoNextEnabled ? '1' : '0');
      } catch (e) { /* storage blocked — session only */ }
      if (typeof showToast === 'function') {
        showToast(autoNextEnabled
          ? 'AutoNext on — next episode plays automatically'
          : 'AutoNext off', 'info');
      }
    });
  }
}

/** Advance to the next TV episode on the current Premium server.
 *  Returns true when a new episode actually started. */
async function autoNextAdvance(trigger) {
  if (window.ZeusWatchPartyActive || !autoNextEnabled || watchType !== 'tv' || !watchId) return false;
  const failureHop = trigger !== 'video-ended';
  if (failureHop && autoNextFailHops >= AUTO_NEXT_MAX_FAIL_HOPS) return false;
  if (Date.now() - lastAutoNextAt < 15000) return false; // cooldown

  const episodes = await getEpisodes(currentSeason);
  if (window.ZeusWatchPartyActive) return false;
  const hasNextInSeason = episodes.some((e) => e.episode_number === currentEpisode + 1);
  if (hasNextInSeason) {
    currentEpisode += 1;
  } else {
    // roll over to the next season's first episode
    const nextSeason = seasonsCache.find((s) => s.season_number === currentSeason + 1);
    if (!nextSeason) return false; // last episode of the show
    currentSeason += 1;
    currentEpisode = 1;
    const seasonSelect = $('#watch-season-select');
    if (seasonSelect) seasonSelect.value = String(currentSeason);
    await refreshEpisodeSelect();
  }

  lastAutoNextAt = Date.now();
  if (failureHop) autoNextFailHops += 1;
  syncUrl();
  setActiveServer(activeServer, false, 'autonext');
  updateEpisodeNavButtons();
  loadWatchInfo();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (typeof showToast === 'function') {
    showToast(`AutoNext: playing S${currentSeason} E${currentEpisode}`, 'info');
  }
  return true;
}

/* Provider events are outbound-only. Vidy documents JSON PLAYER_EVENT
   messages for playback activity; ZEUS observes them but never posts control
   commands to Vidy. The legacy Vidora AutoNext handling remains origin-checked. */
window.addEventListener('message', (event) => {
  try {
    const frame = $('#player-frame');
    if (!frame || !frame.src || event.source !== frame.contentWindow) return;
    const provider = activeServer && activeServer.id;
    let data = event.data;
    if (provider === 'vidy') {
      const allowedOrigins = ['https://vidy.st', 'https://www.vidy.st'];
      if (!allowedOrigins.includes(event.origin) || typeof data !== 'string') return;
      try { data = JSON.parse(data); } catch (error) { return; }
      if (!data || typeof data !== 'object' || (data.type && data.type !== 'PLAYER_EVENT')) return;
      const kind = String(data.event || '').toLowerCase();
      if (!['timeupdate', 'play', 'pause', 'ended'].includes(kind)) return;
      vidyPlaybackEventSeen = true;
      const activity = kind === 'timeupdate' ? 'playback activity' : kind + ' event';
      setProviderStatus('Vidy reported a documented ' + activity + '. Use Vidy’s controls inside the player; ZEUS cannot control or synchronize it.');
      if (kind === 'ended' && autoNextEnabled) autoNextAdvance('video-ended');
      return;
    }

    // Netplayz has no documented event contract; don't infer its messages.
    if (provider !== 'vidora') return;
    if (!autoNextEnabled || !serverLoaded) return;
    let frameOrigin = '';
    try { frameOrigin = new URL(frame.src).origin; } catch (e) { return; }
    if (event.origin !== frameOrigin) return; // not from Vidora's active frame
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = { type: data }; }
    }
    if (!data || typeof data !== 'object') return;
    const type = String(data.type || data.event || data.action || (data.data && data.data.type) || '')
      .toLowerCase().replace(/[^a-z]/g, '');
    if (type !== 'ended' && type !== 'videoend' && type !== 'playerended' && type !== 'end') return;
    autoNextAdvance('video-ended');
  } catch (e) { /* foreign message — ignore */ }
});

/* ============================================================
   SERVER PICKER MODAL (grouped server list)
   ============================================================ */
function openServerModal() {
  const modal = $('#server-modal');
  if (!modal) return;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('server-modal-open');
  const closeBtn = $('#server-modal-close');
  if (closeBtn) closeBtn.focus();
}

function closeServerModal() {
  const modal = $('#server-modal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('server-modal-open');
}

/** Build the SERVER_LIST model from the static #server-list markup
 *  in watch.html (data-server / data-name), wire the click
 *  handlers, inject the status dot + "Unstable" pill (so the
 *  HTML stays clean) and restore the last picked server. */
const SERVER_LIST = []; // { id, name, el } — one entry per .server-item

function initServerList() {
  const list = $('#server-list');
  if (!list) return;
  list.querySelectorAll('.server-item').forEach((btn) => {
    const server = { id: btn.dataset.server, name: btn.dataset.name || btn.dataset.server, el: btn };
    if (!SERVER_URLS[server.id]) return; // unknown key — never wire it
    if (server.id === 'netplayz' && !buildServerUrl(server)) {
      btn.remove(); // only the supplied movie URL is supported; do not guess a TV route
      return;
    }
    SERVER_LIST.push(server);
    // status dot + "Unstable" label are injected here so the
    // static HTML list stays exactly as authored
    const dot = document.createElement('span');
    dot.className = 'server-status-dot dot-unknown';
    dot.setAttribute('aria-hidden', 'true');
    btn.insertBefore(dot, btn.firstChild);
    const unstable = document.createElement('span');
    unstable.className = 'sc-unstable';
    unstable.hidden = true;
    unstable.textContent = 'Unstable';
    btn.appendChild(unstable);
    btn.addEventListener('click', () => {
      setActiveServer(server, false, 'manual');
      closeServerModal();
    });
  });
  if (!activeServer && SERVER_LIST.length) {
    /* Keep Vidora first so fresh visits preserve the normal
       playback provider; Vidy is an explicit alternative. */
    activeServer = SERVER_LIST[0];
  }
  restoreServerPreference();
  highlightActiveServers();
  updateServerDots();
}

/** All servers, and the ones still visible ("Hide failed" ON
 *  hides confirmed-failed items — those are skipped by AUTO). */
function getServers() {
  return SERVER_LIST;
}

function getVisibleServers() {
  return SERVER_LIST.filter((s) => s.el && !s.el.classList.contains('server-item--hidden'));
}

function findServerById(id) {
  return SERVER_LIST.find((s) => s.id === id) || null;
}

/** Paint the active server item (cyan border). */
function highlightActiveServers() {
  $$('.server-item').forEach((el) => {
    const isActive = !!activeServer && el.dataset.server === activeServer.id;
    el.classList.toggle('active', isActive);
    el.setAttribute('aria-pressed', String(isActive));
  });
}

/** Restore the last selected server from localStorage. */
function restoreServerPreference() {
  try {
    const saved = JSON.parse(localStorage.getItem(SERVER_PREF_KEY) || 'null');
    if (!saved || !saved.id) return;
    const server = findServerById(saved.id);
    if (server) activeServer = server;
  } catch (e) { /* corrupt entry — keep the first server */ }
}

/* ============================================================
   SOURCE CHECKER — server health stats, tests, smart pick
   ============================================================ */

/** Read the whole health map: engineKey ->
 *  { ok, fail, lastOk, lastFail, okTimes[], failTimes[] }. */
function readServerStats() {
  try {
    return JSON.parse(localStorage.getItem(SERVER_STATS_KEY)) || {};
  } catch (e) { return {}; }
}

function getEngineStats(engine) {
  return readServerStats()[engine] || null;
}

/** Record a load success/failure for one ENGINE (PART 2A).
 *  Besides the ok/fail counters, every event pushes a timestamp
 *  into okTimes/failTimes (kept to the last 24h, capped at 10)
 *  so the strict FAILED rule can count events inside precise
 *  windows. A success also clears the session hard-fail flag;
 *  a failure sets it — and ONLY real events reach the failure
 *  branch (PART C2: watchdog timeout, iframe error, internal
 *  browser error page, user report; preflight misses never
 *  call this with false). */
function recordServerResult(engine, ok) {
  const stats = readServerStats();
  const entry = stats[engine]
    || { ok: 0, fail: 0, lastOk: 0, lastFail: 0, okTimes: [], failTimes: [] };
  const now = Date.now();
  // rolling 24h window: stale counters reset before the new event
  const lastActivity = Math.max(entry.lastOk || 0, entry.lastFail || 0);
  if (lastActivity && now - lastActivity >= DAY_MS) {
    entry.ok = 0;
    entry.fail = 0;
  }
  entry.okTimes = (entry.okTimes || []).filter((t) => now - t < DAY_MS);
  entry.failTimes = (entry.failTimes || []).filter((t) => now - t < DAY_MS);
  if (ok) {
    entry.ok = (entry.ok || 0) + 1;
    entry.lastOk = now;
    entry.okTimes.push(now);
    SESSION_HARD_FAIL.delete(engine); // any success revives the engine
  } else {
    entry.fail = (entry.fail || 0) + 1;
    entry.lastFail = now;
    entry.failTimes.push(now);
    SESSION_HARD_FAIL.add(engine); // instant hide for this session
  }
  // keep only the last 24h and at most the 10 most recent events
  entry.okTimes = entry.okTimes.slice(-MAX_EVENT_TIMES);
  entry.failTimes = entry.failTimes.slice(-MAX_EVENT_TIMES);
  stats[engine] = entry;
  try {
    localStorage.setItem(SERVER_STATS_KEY, JSON.stringify(stats));
  } catch (e) { /* storage blocked — session only */ }
  updateServerDots();
}

/** Score = (ok - fail) with a recency bonus/penalty (±2 within 24h). */
function engineScore(engine) {
  const s = getEngineStats(engine);
  if (!s) return 0;
  let score = (s.ok || 0) - (s.fail || 0);
  const now = Date.now();
  if (s.lastOk && now - s.lastOk < DAY_MS) score += 2;
  if (s.lastFail && now - s.lastFail < DAY_MS) score -= 2;
  return score;
}

/** RECENT OK (PART 2C): at least one success in the last 24h AND
 *  the latest success is not older than the latest failure. */
function isRecentlyOk(engine) {
  const s = getEngineStats(engine);
  if (!s) return false;
  const now = Date.now();
  const okTimes = (s.okTimes || []).filter((t) => now - t < DAY_MS);
  if (!okTimes.length) return false;
  return !s.lastFail || (s.lastOk || 0) >= s.lastFail;
}

/** STRICT FAILED rule (PARTS 2 + 3). An engine is FAILED when
 *  ANY of these holds — based on CONFIRMED fail events ONLY
 *  (watchdog timeout / iframe error / browser error page /
 *  user report; preflight misses never write failTimes and
 *  never enter SESSION_HARD_FAIL):
 *   1) failTimes has >= 2 events within the last 24h, OR
 *   2) failTimes has >= 1 event within the last 30 minutes AND
 *      okTimes has 0 events within the last 30 minutes, OR
 *   3) the engine is in the session hard-fail set. */
function isEngineFailed(engine) {
  if (SESSION_HARD_FAIL.has(engine)) return true;
  const s = getEngineStats(engine);
  if (!s) return false;
  const now = Date.now();
  const failTimes = (s.failTimes || []).filter((t) => now - t < DAY_MS);
  const okTimes = (s.okTimes || []).filter((t) => now - t < DAY_MS);
  // rule 1: repeated failures within 24h
  if (failTimes.length >= 2) return true;
  // rule 2: fresh failure with no fresh success (30-minute window)
  const recentFail = failTimes.some((t) => now - t < RECENT_WINDOW_MS);
  const recentOk = okTimes.some((t) => now - t < RECENT_WINDOW_MS);
  if (recentFail && !recentOk) return true;
  return false;
}

/** "Unstable" label rule (PART 3): show the label ONLY on
 *  confirmed evidence — RED (confirmed failed) OR at least one
 *  confirmed fail within 24h with ZERO confirmed OKs in 24h.
 *  A preflight hint alone NEVER triggers the label. */
function shouldShowUnstableLabel(engine) {
  if (isEngineFailed(engine)) return true;
  const s = getEngineStats(engine);
  if (!s) return false;
  const now = Date.now();
  const failTimes = (s.failTimes || []).filter((t) => now - t < DAY_MS);
  const okTimes = (s.okTimes || []).filter((t) => now - t < DAY_MS);
  return failTimes.length >= 1 && okTimes.length === 0;
}

/** Highest-scoring server that actually has stats (null when no
 *  data). FAILED servers are never candidates. */
function highestScoreServer(servers) {
  let best = null;
  let bestScore = 0;
  servers.forEach((server) => {
    if (isEngineFailed(server.id)) return;
    if (!getEngineStats(server.id)) return;
    const score = engineScore(server.id);
    if (!best || score > bestScore) {
      best = server;
      bestScore = score;
    }
  });
  return best;
}

/* ---- last-good-server memory (per media type) ---- */
function readLastGood() {
  try {
    return JSON.parse(localStorage.getItem(LAST_GOOD_SERVER_KEY)) || {};
  } catch (e) { return {}; }
}

function getLastGoodEngine(type) {
  const v = readLastGood()[type];
  return typeof v === 'string' ? v : null; // legacy nested shape -> fresh start
}

function setLastGoodEngine(type, engine) {
  const all = readLastGood();
  all[type] = engine;
  try {
    localStorage.setItem(LAST_GOOD_SERVER_KEY, JSON.stringify(all));
  } catch (e) { /* storage blocked — session only */ }
}

/** Build the embed URL for a server under the current title
 *  (SERVER_URLS: (id, season, episode, type) -> url). */
function buildServerUrl(server) {
  const builder = server && SERVER_URLS[server.id];
  if (!builder || !watchId) return null;
  return builder(watchId, currentSeason, currentEpisode, watchType);
}

/** Smart default server when the watch page opens and AUTO is
 *  off (legacy preference — AUTO is the default):
 *  1) last good server for this type — ONLY if not FAILED
 *  2) highest reliability score (score = ok - fail, with a
 *     recency bonus; FAILED servers skipped)
 *  3) if the current pick is FAILED, move to the first
 *     non-failed server
 *  4) current default (the first server in the list)
 *  A dead pick is handled by the load timeout + the AUTO
 *  fallback pass. */
async function initSmartServerSelection() {
  // (1) last good server — only when it is not failed
  const lastGood = getLastGoodEngine(watchType);
  if (lastGood) {
    const server = findServerById(lastGood);
    if (server && !isEngineFailed(server.id)) {
      activeServer = server;
    }
  }

  // (2) highest score (only switches when it actually beats the
  //     current pick — fresh users keep the default: the first
  //     server in the list)
  const best = highestScoreServer(SERVER_LIST);
  if (best && activeServer && best.id !== activeServer.id) {
    const currentScore = getEngineStats(activeServer.id)
      ? engineScore(activeServer.id)
      : 0;
    if (engineScore(best.id) > currentScore) activeServer = best;
  }

  // (3) never start on a FAILED server — take the first healthy one
  if (activeServer && isEngineFailed(activeServer.id)) {
    const healthy = SERVER_LIST.find((s) => !isEngineFailed(s.id));
    if (healthy) activeServer = healthy;
  }
}

/** Refresh the status dots + hide/dim state on every server
 *  item. Dots reflect CONFIRMED health only:
 *  - GREEN  = confirmed OK (a real load success within 24h) OR
 *             the currently active server whose iframe just
 *             loaded
 *  - RED    = confirmed FAIL (load timeout / user report)
 *  - YELLOW = unknown — servers whose latest "Test servers"
 *             hint was OK keep the YELLOW dot with a subtle
 *             "maybe ok" halo (data-preflight="ok"), never green
 *  "Unstable" label = confirmed failed OR >=1 confirmed fail
 *  in 24h with 0 OKs in 24h — NEVER from a test hint alone.
 *  Hide failed ON  -> only RED confirmed-failed items get
 *  display:none.
 *  Hide failed OFF -> failed items stay, dimmed (opacity .35)
 *  with a small "Unstable" label.
 *  Exception: when EVERY server is FAILED nothing is hidden —
 *  all items stay visible, dimmed + labeled, and a
 *  "No healthy servers detected" toast fires once. */
function updateServerDots() {
  const list = $('#server-list');
  if (!list) return;
  const items = [...list.querySelectorAll('.server-item')];
  if (!items.length) return;
  const failedFlags = items.map((el) => isEngineFailed(el.dataset.server));
  const allFailed = failedFlags.every(Boolean);
  items.forEach((el, i) => {
    const id = el.dataset.server;
    const failed = failedFlags[i];
    // GREEN = confirmed OK ... OR the live server that just loaded
    const confirmedOk = isRecentlyOk(id)
      || (!!activeServer && activeServer.id === id && serverLoaded);
    const state = failed ? 'fail' : confirmedOk ? 'ok' : 'unknown';
    const dot = el.querySelector('.server-status-dot');
    if (dot) {
      dot.classList.remove('dot-ok', 'dot-fail', 'dot-unknown');
      dot.classList.add(`dot-${state}`);
    }
    // subtle "maybe ok": latest test hint was OK but the server
    // has NO confirmed data — the dot stays YELLOW, just with a
    // soft halo ring (never green)
    const maybeOk = !failed && !confirmedOk && hasPreflightOkHint(id);
    if (maybeOk) el.setAttribute('data-preflight', 'ok');
    else el.removeAttribute('data-preflight');
    const statusText = state === 'ok' ? 'provider page loaded recently — playback unverified'
      : state === 'fail' ? 'provider page failed to load'
      : maybeOk ? 'test loaded — unverified'
      : 'no recent data';
    el.setAttribute('title', `${el.dataset.name || id} — ${statusText}`);
    el.setAttribute('data-server-status', state);
    // hide only RED CONFIRMED-failed servers — never on a test
    // hint — unless EVERY server failed (an empty list would
    // leave the user with no options at all)
    const hiddenByToggle = hideFailedServers && failed && !allFailed;
    el.classList.toggle('server-item--hidden', hiddenByToggle);
    // dim only confirmed-failed items
    el.classList.toggle('dimmed-failed', failed);
    // "Unstable" label — confirmed evidence ONLY
    const unstable = shouldShowUnstableLabel(id);
    const tag = el.querySelector('.sc-unstable');
    if (tag) tag.hidden = !(unstable && !hiddenByToggle);
  });
  // one-shot toast when the list transitions to all-failed
  if (allFailed) {
    if (list.dataset.allFailToasted !== '1') {
      list.dataset.allFailToasted = '1';
      if (typeof showToast === 'function') {
        showToast('No healthy servers detected — try manually.', 'error');
      }
    }
  } else {
    list.dataset.allFailToasted = '0';
  }
}

/* ---------------- "Test servers" probes + progress overlay ----------------
   Shared probe machinery behind the "Test servers" button:
   - one probe per server (a REAL iframe load test in a
     throwaway hidden iframe — the player is never touched)
   - at most 3 probes in flight
   - live progress overlay inside the player ("Checking sources…",
     "Moving to the next source…", bar + "X of Y checked")
   Results are HINTS ONLY: they are persisted to
   zeus_engine_hints_v1 (lastPreflightOk / lastPreflightFail) and
   never write health stats and never hard-fail a server — FAIL
   status comes exclusively from real load timeouts or user
   reports. Returns a Map of serverKey -> loaded. */

function showSourceCheckOverlay(total, { indeterminate = false } = {}) {
  const overlay = $('#source-check-overlay');
  if (!overlay) return;
  const countEl = $('#source-check-count');
  const totalEl = $('#source-check-total');
  const counter = overlay.querySelector('.source-check-counter');
  const fill = $('#source-check-bar-fill');
  if (totalEl) totalEl.textContent = String(total);
  if (countEl) countEl.textContent = '0';
  if (fill) fill.style.width = '0%';
  overlay.classList.toggle('indeterminate', indeterminate);
  if (counter) counter.hidden = indeterminate;
  overlay.hidden = false;
}

function updateSourceCheckProgress(checked, total) {
  const countEl = $('#source-check-count');
  const fill = $('#source-check-bar-fill');
  if (countEl) countEl.textContent = String(checked);
  if (fill) fill.style.width = total > 0 ? `${Math.round((checked / total) * 100)}%` : '0%';
}

function hideSourceCheckOverlay() {
  const overlay = $('#source-check-overlay');
  if (overlay) overlay.hidden = true;
}

/** Test ONE server by really loading its URL in a throwaway
 *  hidden iframe (8s window). Returns { ok, reason }. The
 *  player iframe is NOT touched. */
async function testServer(server) {
  const url = buildServerUrl(server);
  if (!url) return { ok: false, reason: 'no-url' };
  const testFrame = document.createElement('iframe');
  testFrame.style.position = 'fixed';
  testFrame.style.left = '-9999px';
  testFrame.style.width = '300px';
  testFrame.style.height = '150px';
  testFrame.style.border = '0';
  testFrame.setAttribute('aria-hidden', 'true');
  testFrame.setAttribute('tabindex', '-1');
  testFrame.title = 'server test';
  document.body.appendChild(testFrame);
  try {
    const ok = await loadServerInIframe(url, { timeoutMs: SERVER_TEST_TIMEOUT_MS, frame: testFrame });
    return { ok, reason: ok ? 'loaded' : 'timeout' };
  } finally {
    testFrame.remove();
  }
}

async function runEngineTests(servers) {
  // one test per server key
  const seen = new Set();
  const queue = [];
  servers.forEach((server) => {
    if (!SERVER_URLS[server.id] || seen.has(server.id)) return;
    seen.add(server.id);
    queue.push(server);
  });
  const total = queue.length;
  const results = new Map();
  if (!total) return results;

  showSourceCheckOverlay(total);
  const CONCURRENCY = 3; // never more than 3 probes in flight
  let cursor = 0;
  let checked = 0;

  async function worker() {
    while (cursor < queue.length) {
      const server = queue[cursor];
      cursor += 1;
      const { ok } = await testServer(server);
      results.set(server.id, ok);
      // HINT ONLY: the outcome is persisted to
      // zeus_engine_hints_v1 — a test miss NEVER records a FAIL
      // and never hard-fails the server. The hint only adds a
      // subtle "maybe ok" halo to otherwise-unknown yellow dots.
      recordEngineHint(server.id, ok);
      checked += 1;
      updateSourceCheckProgress(checked, total);
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker())
    );
  } finally {
    hideSourceCheckOverlay();
  }
  return results;
}

/* ---------------- Server loader + AUTO sequential picker ----------------
   loadServerInIframe() is THE way a server gets loaded: set
   the iframe src and wait — success = the iframe 'load' event
   fires within the timeout (default 10s); a timeout resolves
   false. A newer player load supersedes (and resolves) any
   still-pending one so stale attempts can never resolve
   wrongly. */

/** Atlantic/buffering update: (re)warm the browser connection to
 *  an embed's origin right before the iframe navigates to it. A
 *  <link rel="preconnect"> only fires when inserted, and sockets
 *  go stale after ~10s of keep-alive — the AUTO rotation (10s load
 *  timeout per server) can outrun the preconnects in <head>, so
 *  each player load gets a fresh warm TLS handshake. Cheap,
 *  idempotent, never blocks the load path. */
function warmEmbedOrigin(url) {
  try {
    const origin = new URL(url, window.location.href).origin;
    if (origin === window.location.origin) return;
    document.head.querySelectorAll('link[data-embed-warm]').forEach((node) => node.remove());
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.setAttribute('data-embed-warm', origin);
    document.head.appendChild(link);
  } catch (e) { /* bad URL — the iframe load path handles it */ }
}

/* ---------------- CLEAN MODE (perf board Part 2) -----------------
   When a PLAYER iframe reports a document load (not proof that
   media is playable), the page enters clean mode:
   - html.zeus-clean + html.zeus-scroll-lock go on <html>;
   - CSS §45 locks the page container (overflow hidden, stable
     gutter) so the background stops repainting under the
     stream, promotes the player shell to an isolated z-9999
     #000 layer, switches the frosted-glass backdrop-filters
     OFF over the video (they re-rasterize the moving stream
     EVERY frame — the GPU tax starving the decoder) and drops
     decorative layers out of pointer-event routing;
   - popups (Servers picker, toasts, login/settings) are
     re-seated above the layer by CSS §45D — they must never
     break (strict rule).
   The scroll lock releases silently on the first user scroll
   gesture (wheel/touch outside the stream); every other
   clean-mode boost stays for the life of the stream. Clean
   mode never outlives the page — navigation tears it down
   together with the document. */
let cleanModeActive = false;
let cleanModeWait = 0;

function activateCleanMode() {
  if (cleanModeActive) return;
  // Never jump the isolation layer over the cinematic entrance
  // — wait until it has finished (hideCineOverlay marks
  // .cine-done at ~1.35s). Bounded retry, then force.
  const overlay = $('#cine-overlay');
  const entrancePlaying = overlay && !overlay.classList.contains('cine-done');
  if (entrancePlaying && cleanModeWait++ < 15) {
    window.setTimeout(activateCleanMode, 400);
    return;
  }
  cleanModeActive = true;
  document.documentElement.classList.add('zeus-clean', 'zeus-scroll-lock');
}

/** One-way silent release of the page-container scroll lock:
 *  the user just tried to scroll the page while a stream is
 *  playing, so background scrolling resumes — every other
 *  clean-mode boost (blur-off, isolation layer, frozen
 *  decorations) stays on. Gestures inside an open modal
 *  (server list / login card) scroll THAT modal, never the
 *  page — they must not release anything. */
function initCleanModeScrollRelease() {
  const release = () => {
    const root = document.documentElement;
    if (!root.classList.contains('zeus-scroll-lock')) return;
    if (document.querySelector('.server-modal.open, .zeus-modal-open')) return;
    root.classList.remove('zeus-scroll-lock');
  };
  window.addEventListener('wheel', release, { passive: true });
  window.addEventListener('touchmove', release, { passive: true });
}

/** Load a URL into an iframe. A load event confirms only that a
 *  document navigation completed; cross-origin ZEUS cannot infer
 *  playable media from it. Uses the player iframe unless a separate
 *  test frame is passed in. */
function loadServerInIframe(url, { timeoutMs = SERVER_LOAD_TIMEOUT_MS, frame: targetFrame } = {}) {
  return new Promise((resolve) => {
    const frame = targetFrame || $('#player-frame');
    if (!frame) { resolve(false); return; }
    const isPlayer = !targetFrame;
    let done = false;
    let timer = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      frame.removeEventListener('load', onLoad);
      frame.removeEventListener('error', onError);
      if (timer) clearTimeout(timer);
      if (isPlayer && pendingPlayerLoad === finish) pendingPlayerLoad = null;
      resolve(result);
    };
    // An iframe load is only a navigation signal, not proof of playable media.
    const onLoad = () => {
      if (isPlayer) activateCleanMode();
      finish(true);
    };
    const onError = () => finish(false);
    if (isPlayer && pendingPlayerLoad) pendingPlayerLoad(false); // supersede the pending load
    if (isPlayer) pendingPlayerLoad = finish;
    timer = setTimeout(() => finish(false), timeoutMs); // no load in time = fail
    frame.addEventListener('load', onLoad);
    frame.addEventListener('error', onError);
    // Warm connection for PLAYER loads only (test probes keep their
    // own budget) so the embed starts buffering immediately.
    if (isPlayer) warmEmbedOrigin(url);
    frame.src = url;
  });
}

/** AUTO: try every visible provider page in list order (no
 *  preflight filtering) and keep the first iframe document that
 *  loads. A loaded document does not prove playable media. All-fail
 *  may advance AutoNext (TV) or show a clear error. A manual pick
 *  while the pass runs aborts it (the user's choice wins). */
async function autoSelectBestServer({ viaFallback = false } = {}) {
  if (!watchId) return false;
  if (autoSelectRunning || testingServers) return false; // already in flight
  const candidates = getVisibleServers();
  if (!candidates.length) {
    hideSourceCheckOverlay();
    showPlayerError('No providers are available. Open Servers or reset provider status to try again.');
    if (typeof showToast === 'function') showToast('No providers available', 'error');
    return false;
  }

  autoSelectRunning = true;
  let userTookOver = false;
  autoSelectAbort = () => { userTookOver = true; };
  try {
    if (typeof showToast === 'function') showToast('AUTO: selecting best source…', 'info');
    // Try provider pages in the authored list order, keeping the first
    // iframe document that completes a load event.
    const ordered = candidates.slice();
    showSourceCheckOverlay(ordered.length);
    for (let i = 0; i < ordered.length; i++) {
      const server = ordered[i];
      // load the candidate into the iframe — success = iframe LOADS
      const ok = await setActiveServer(server, viaFallback || i > 0, 'auto');
      updateSourceCheckProgress(i + 1, ordered.length);
      if (userTookOver) return false; // the user picked a server — their pick wins
      if (ok) {
        hideSourceCheckOverlay();
        closeServerModal();
        if (typeof showToast === 'function') {
          showToast('AUTO: selected ' + (server.name || server.id), 'success');
        }
        return true; // loaded — keep it
      }
      // failed (load timeout): already marked FAIL + red — try the next server
    }
    hideSourceCheckOverlay();
    // every server failed — AutoNext hops to the next episode
    // instead of giving up (TV, when enabled)
    if (await autoNextAdvance('sources-failed')) return true;
    let fallbackLoaded = false;
    if (ordered[0]) {
      if (typeof showToast === 'function') showToast('AUTO: checking the first provider once more', 'info');
      fallbackLoaded = await setActiveServer(ordered[0], true, 'auto');
    }
    if (!fallbackLoaded) showPlayerError('Neither provider page finished loading. Check the connection or browser frame restrictions, or choose manually in Servers. ZEUS will not proxy streams or bypass restrictions.');
    closeServerModal();
    return false;
  } finally {
    autoSelectRunning = false;
    autoSelectAbort = null;
  }
}

/* ---------------- "Test servers" ----------------
   Tests every server with a hidden-iframe load probe (3 at a
   time) behind the live progress overlay. Probes are HINTS
   ONLY: a miss NEVER records a FAIL and never hard-fails a
   server. FAIL status (red dots) still comes exclusively from
   real load timeouts or user reports. */
async function testServersForActiveTab() {
  if (testingServers || autoSelectRunning || !watchId) return;
  const servers = getServers();
  if (!servers.length) return;

  testingServers = true;
  const btn = $('#test-servers-btn');
  if (btn) {
    btn.disabled = true;
    btn.classList.add('testing');
  }
  if (typeof showToast === 'function') showToast('Testing servers…', 'info');

  let currentServerFailed = false;
  try {
    const generation = switchGeneration;
    const results = await runEngineTests(servers);
    // AUTO reacts to REAL failures only: when the server playing
    // RIGHT NOW is FAILED (strict stats rule from real load
    // events — never a probe miss), run the AUTO pass so the
    // player moves to a working source.
    currentServerFailed = generation === switchGeneration
      && !!activeServer
      && isEngineFailed(activeServer.id);
    let loaded = 0;
    results.forEach((ok) => { if (ok) loaded += 1; });
    if (typeof showToast === 'function') {
      showToast(`Done — ${loaded} of ${results.size} loaded`, 'success');
    }
  } finally {
    testingServers = false;
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('testing');
    }
  }
  updateServerDots();
  if (autoMode && currentServerFailed) {
    await autoSelectBestServer({ viaFallback: true });
  }
}

/** "Report server" button: mark the CURRENT server as FAIL
 *  (stats + session hard fail — a user report is one of the
 *  only sanctioned fail events), toast, and switch away through
 *  the AUTO pass so the next source is proven. */
function reportCurrentServer() {
  if (!activeServer || !SERVER_URLS[activeServer.id]) return;
  const reported = activeServer;
  recordServerResult(reported.id, false); // also hard-fails for the session
  if (typeof showToast === 'function') {
    showToast('Reported. Switching server…', 'info');
  }
  closeServerModal();
  fallbacksUsed = 0; // a report starts a fresh fallback cycle
  autoSelectBestServer();
}

/* ============================================================
   PLAYER: load the active server's embed URL
   ============================================================ */
/** Make SERVER the active provider and load its documented route.
 *  An iframe load marks only that its document navigation completed,
 *  not that a playable stream was verified. A timeout/error is a
 *  provider-page load failure. */
async function setActiveServer(server, viaFallback = false, reason = 'manual') {
  if (window.ZeusWatchPartyActive || !server || !SERVER_URLS[server.id]) return false;

  // A user-driven switch aborts any in-flight AUTO pass (the
  // user's pick wins). AUTO's own candidate loads pass through
  // untouched. Hiding the pass's overlay here is safe — a
  // manual pick re-opens it right below.
  if (reason !== 'auto' && autoSelectAbort) {
    autoSelectAbort();
    hideSourceCheckOverlay();
  }

  // A manual pick starts a fresh fallback cycle + resets the
  // AutoNext failure-hop guard
  activeServer = server;
  if (!viaFallback) {
    fallbacksUsed = 0;
    autoNextFailHops = 0;
  }
  switchGeneration += 1; // invalidate any in-flight async server picks
  const generation = switchGeneration;

  highlightActiveServers();

  // Remember the choice for the next visit
  try {
    localStorage.setItem(SERVER_PREF_KEY, JSON.stringify({ id: server.id }));
  } catch (e) { /* storage blocked — session only */ }

  // Build the documented embed URL for the selected title/episode.
  const url = buildServerUrl(server);
  if (!url) {
    if (server.id === 'vidy') showPlayerError('Vidy needs a valid TMDB movie ID or TV season/episode. No guessed route will be loaded.');
    if (server.id === 'netplayz') showPlayerError('The supplied Netplayz route is for movies only. No TV or episode route was inferred.');
    return false;
  }
  const frame = $('#player-frame');
  if (!frame) return false;
  if (server.id === 'vidy') {
    frame.title = 'Vidy video player';
    frame.setAttribute('allow', 'encrypted-media; autoplay *; fullscreen *');
  } else if (server.id === 'netplayz') {
    frame.title = 'Netplayz movie page and player';
    frame.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture');
  } else {
    frame.title = 'Video player';
    frame.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture');
  }
  vidyPlaybackEventSeen = false;

  // A manual provider click shows a loading/progress state while its
  // document navigates; a frame load is not a playback-success signal.
  if (reason === 'manual') {
    manualSourceCheck = true;
    showSourceCheckOverlay(1);
    updateSourceCheckProgress(0, 1);
  }

  serverLoaded = false;
  showPlayerLoading(true, server);
  const ok = await loadServerInIframe(url);

  if (generation !== switchGeneration) return ok; // superseded — a newer pick owns the frame

  if (ok) {
    serverLoaded = true;
    finishManualSourceCheck();
    showPlayerLoading(false);
    recordServerResult(server.id, true);
    setLastGoodEngine(watchType, server.id);
    if (server.id === 'vidy') {
      setProviderStatus(vidyPlaybackEventSeen
        ? 'Vidy has sent a documented playback event. Use its controls inside the embed; ZEUS does not control or synchronize Vidy.'
        : 'Vidy’s player page loaded. This does not confirm playable media; use the controls inside the embed. ZEUS does not control or synchronize Vidy.');
    } else if (server.id === 'netplayz') {
      setProviderStatus('Netplayz’s public movie page loaded inside the player. It may show its own Play now UI; use the controls in the frame. A page load does not confirm playback, and ZEUS will not extract streams or bypass frame restrictions.');
    } else setProviderStatus('');
    return true;
  }

  serverLoaded = false;
  frame.src = 'about:blank'; // stop a timed-out navigation/player before any replacement
  recordServerResult(server.id, false);
  finishManualSourceCheck();
  if ((server.id === 'vidy' || server.id === 'netplayz') && reason !== 'auto') {
    showPlayerError(server.id === 'vidy'
      ? 'Vidy did not finish loading. The browser may have blocked the frame; try Vidora. ZEUS will not proxy the stream or bypass frame restrictions.'
      : 'Netplayz did not finish loading. Browser frame restrictions may apply; try Vidora or Vidy. ZEUS will not proxy streams or bypass restrictions.');
    return false;
  }
  if (reason !== 'auto') {
    if (!autoSelectRunning && fallbacksUsed < MAX_AUTO_FALLBACKS) {
      fallbacksUsed += 1;
      await autoSelectBestServer({ viaFallback: true });
    } else if (autoSelectRunning) {
      showPlayerError('The selected provider page did not finish loading. Choose another provider in Servers; ZEUS will not bypass frame restrictions.');
    } else if (!(await autoNextAdvance('fallback-exhausted'))) {
      showPlayerError('No provider page finished loading. Try another selection in Servers; a page load, when received, still does not prove playable media.');
      if (typeof showToast === 'function') showToast('No providers loaded — open Servers and try manually.', 'error');
    }
  }
  return false;
}

/** Hide the "Checking sources…" overlay opened by a MANUAL
 *  server pick (TASK 3.1). Called on confirm or fail. */
function finishManualSourceCheck() {
  if (!manualSourceCheck) return;
  manualSourceCheck = false;
  hideSourceCheckOverlay();
}

/** "Reset status" button (PART 7): because users already carry
 *  bad stats from the old buggy health tracking (everything
 *  marked UNSTABLE / failed), this wipes the slate clean —
 *  zeus_engine_stats_v2 + zeus_engine_hints_v1 removed from
 *  localStorage, SESSION_HARD_FAIL and the in-memory hint cache
 *  cleared — then repaints the dots. Playback is NOT touched. */
function resetServerStats() {
  try {
    localStorage.removeItem(SERVER_STATS_KEY);
    localStorage.removeItem(ENGINE_HINTS_KEY);
  } catch (e) { /* storage blocked — session-only reset below */ }
  SESSION_HARD_FAIL.clear();
  Object.keys(engineHintMemory).forEach((k) => delete engineHintMemory[k]);
  updateServerDots();
  if (typeof showToast === 'function') {
    showToast('Server status reset', 'success');
  }
}

function setProviderStatus(text, kind = '') {
  const status = $('#provider-status');
  if (!status) return;
  status.textContent = String(text || '');
  status.hidden = !text;
  if (kind) status.dataset.kind = kind;
  else delete status.dataset.kind;
}

function showPlayerLoading(show, server = activeServer) {
  const loading = $('#player-loading');
  if (!loading) return;
  loading.classList.toggle('hidden', !show);
  loading.classList.remove('player-loading--error');
  const spinner = $('#player-loading-spinner');
  const message = $('#player-loading-message');
  if (spinner) spinner.hidden = !show;
  if (show && message) {
    message.textContent = server && server.id === 'vidy'
      ? 'Loading Vidy’s documented embed route. A frame load does not confirm playable media; use Vidy’s controls inside the player.'
      : server && server.id === 'netplayz'
        ? 'Loading Netplayz’s public movie page. It may show its own Play now controls; this frame load will not confirm playback.'
        : 'Loading stream… if this server does not respond, we will try the next provider automatically.';
  }
  if (show) setProviderStatus('');
}

function showPlayerError(text) {
  const loading = $('#player-loading');
  if (loading) {
    loading.classList.remove('hidden');
    loading.classList.add('player-loading--error');
  }
  const spinner = $('#player-loading-spinner');
  const message = $('#player-loading-message');
  if (spinner) spinner.hidden = true;
  if (message) message.textContent = String(text || 'The provider player could not be loaded.');
  setProviderStatus(String(text || ''), 'error');
}

/* ============================================================
   CINEMATIC ENTRANCE LIGHTING (≤ 1.8s, click skips)
   ============================================================ */
function playCineEntrance() {
  const overlay = $('#cine-overlay');
  if (!overlay) return;

  // The head check also hides this overlay before paint on revisits
  // (and fails open if both forms of storage are unavailable).
  if (document.documentElement.classList.contains('no-page-loader') || hasSeenIntro()) {
    document.documentElement.classList.add('no-page-loader');
    hideCineOverlay(true);
    return;
  }

  // Reduced motion: skip straight to the content and remember the choice.
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    markIntroSeen();
    hideCineOverlay(true);
    return;
  }

  // Save at the start, so a refresh or navigation during the cinematic
  // will not replay it on the next page.
  const remembered = markIntroSeen();
  overlay.classList.add('cine-playing');
  const finishEntrance = () => {
    if (overlay.classList.contains('cine-done')) return;
    if (!remembered) markIntroSeen(); // storage might have recovered
    hideCineOverlay();
  };

  // Click anywhere skips the show; the existing sequence otherwise
  // fades out at 1.35s and finishes at about 1.8s.
  overlay.addEventListener('click', finishEntrance, { once: true });
  window.setTimeout(finishEntrance, 1350);
}

/** Fade the overlay out; the player shell scales 0.98 → 1. */
function hideCineOverlay(instant = false) {
  const overlay = $('#cine-overlay');
  if (!overlay || overlay.classList.contains('cine-done')) return;
  overlay.classList.add('cine-done');

  const shell = $('#player-shell');
  if (shell && !instant) {
    shell.classList.add('shell-enter');
    window.setTimeout(() => shell.classList.remove('shell-enter'), 700);
  }

  if (instant) {
    overlay.style.display = 'none';
  } else {
    overlay.classList.add('cine-out');
    window.setTimeout(() => { overlay.style.display = 'none'; }, 500);
  }
}

/* ============================================================
   TITLE INFO (below the player)
   ============================================================ */
async function loadWatchInfo() {
  try {
    const data = watchType === 'tv'
      ? await getTVDetails(watchId)
      : await getMovieDetails(watchId);

    const title = getMediaTitle(data);
    const year = getMediaYear(data);
    const rating = data.vote_average ? data.vote_average.toFixed(1) : 'N/A';

    // ANIME SUBTITLE DEFAULT (board fix): TMDB genre 16 =
    // Animation. Flag the playback so subtitle-prefs.js turns
    // subtitles ON by default for anime — preferred language
    // first, otherwise the first available subtitle track.
    // Sources without any subtitle track are never touched.
    if (window.ZEUS && window.ZEUS.subtitles && typeof window.ZEUS.subtitles.setAnimeMode === 'function') {
      const isAnime = !!(data.genres && data.genres.some((g) => g && g.id === 16));
      window.ZEUS.subtitles.setAnimeMode(isAnime);
    }

    // Continue Watching (GOLD UPDATE): seed/refresh this viewing
    // session's resume entry. localStorage only — no backend.
    // Real positions arrive via postMessage when the source
    // player supports them; otherwise continue-watching.js keeps
    // a visible-time estimate going. begin() is idempotent and
    // handles in-page episode changes (it re-runs via every
    // loadWatchInfo call).
    if (window.ZeusCW) {
      ZeusCW.begin({
        id: watchId,
        type: watchType,
        title,
        year,
        posterPath: data.poster_path || '',
        backdropPath: data.backdrop_path || '',
        season: watchType === 'tv' ? currentSeason : null,
        episode: watchType === 'tv' ? currentEpisode : null,
        runtimeMin: watchType === 'tv'
          ? ((data.episode_run_time && data.episode_run_time[0]) || null)
          : (data.runtime || null)
      });
    }

    updateMetaTags({
      title: `Watch ${title} (${year}) Online Free | ZEUS`,
      description: data.overview ? data.overview.slice(0, 155) : `Watch ${title} online free in HD.`,
      image: data.backdrop_path ? IMAGE_BASE_URL + BACKDROP_SIZE + data.backdrop_path : undefined
    });

    // Cinematic entrance: backdrop + title
    const cineBackdrop = $('#cine-backdrop');
    if (cineBackdrop && data.backdrop_path) {
      cineBackdrop.style.backgroundImage = `url(${IMAGE_BASE_URL + BACKDROP_SIZE + data.backdrop_path})`;
    }
    // Atlantic/buffering update: poster state — the title's backdrop
    // (medium size, lightweight) dimmed behind the CSS spinner while
    // the embed iframe initialises, so the loader never reads as a
    // frozen black box. Pure background-image write: no layout, no
    // JS-driven animation, fades out with the existing overlay.
    const playerLoadingEl = $('#player-loading');
    if (playerLoadingEl && data.backdrop_path) {
      playerLoadingEl.style.backgroundImage =
        `linear-gradient(rgba(20, 20, 22, 0.62), rgba(20, 20, 22, 0.9)),`
        + ` url(${IMAGE_BASE_URL + BACKDROP_MD_SIZE + data.backdrop_path})`;
      playerLoadingEl.style.backgroundSize = 'cover';
      playerLoadingEl.style.backgroundPosition = 'center';
    }
    const cineTitle = $('#cine-title');
    if (cineTitle && !cineTitle.dataset.set) {
      cineTitle.textContent = title;
      cineTitle.dataset.set = '1';
    }

    // Chrome header (title + runtime / SxE)
    const headerTitle = $('#watch-title');
    const headerSubtitle = $('#watch-subtitle');
    if (headerTitle) headerTitle.textContent = `${title} (${year})`;
    if (headerSubtitle) {
      headerSubtitle.textContent = watchType === 'tv'
        ? `Season ${currentSeason} · Episode ${currentEpisode}`
        : `${formatRuntime(data.runtime)} · Rating ${rating}`;
    }

    // Info card
    const info = $('#watch-info');
    if (info) {
      info.hidden = false;
      const poster = $('#watch-info-poster-img');
      if (poster) poster.src = imageUrl(data.poster_path, POSTER_SIZE);

      const infoTitle = $('#watch-info-title');
      if (infoTitle) infoTitle.textContent = title;

      const meta = $('#watch-info-meta');
      if (meta) {
        const parts = [];
        if (watchType === 'tv') {
          parts.push(`S${currentSeason} E${currentEpisode}`);
          if (episodeCache.has(currentSeason)) {
            const ep = episodeCache.get(currentSeason).find((e) => e.episode_number === currentEpisode);
            if (ep && ep.name) parts.push(ep.name);
          }
        } else {
          parts.push(formatRuntime(data.runtime));
        }
        parts.push(`${rating} / 10`);
        parts.push(formatDate(data.release_date || data.first_air_date));
        meta.innerHTML = parts
          .map((part) => `<span>${escapeHtml(String(part))}</span>`)
          .join('<span class="dot"></span>');
      }

      const overview = $('#watch-overview');
      if (overview) {
        overview.textContent = data.overview || 'No description available.';
      }

      // Watchlist toggle button
      const actions = $('#watch-info-actions');
      if (actions && typeof createWatchlistDetailButton === 'function') {
        actions.innerHTML = createWatchlistDetailButton(data);
      }
    }
    infoLoaded = true;
  } catch (error) {
    const headerTitle = $('#watch-title');
    if (headerTitle) headerTitle.textContent = 'Watch Online Free';
    const headerSubtitle = $('#watch-subtitle');
    if (headerSubtitle && !infoLoaded) {
      headerSubtitle.textContent = 'Could not load title info — player still works below';
    }
  }
}

/* ============================================================
   TV SEASON / EPISODE CONTROLS
   ============================================================ */
async function loadSeasonControls() {
  try {
    const show = await getTVDetails(watchId);
    seasonsCache = (show.seasons || []).filter((s) => s.season_number > 0);

    if (!seasonsCache.length) {
      seasonsCache = [{ season_number: currentSeason, name: `Season ${currentSeason}`, episode_count: 0 }];
    }

    const seasonSelect = $('#watch-season-select');
    if (seasonSelect) {
      seasonSelect.innerHTML = seasonsCache
        .map((s) => `<option value="${s.season_number}">${escapeHtml(s.name || `Season ${s.season_number}`)}</option>`)
        .join('');
      seasonSelect.value = String(currentSeason);
      seasonSelect.addEventListener('change', () => {
        currentSeason = Number(seasonSelect.value);
        currentEpisode = 1;
        syncUrl();
        refreshEpisodeSelect();
        setActiveServer(activeServer, false, 'episode-change');
        updateEpisodeNavButtons();
        loadWatchInfo();
      });
    }

    await refreshEpisodeSelect();
    updateEpisodeNavButtons();
  } catch (error) {
    // Controls are progressive enhancement — the player still works.
    const seasonSelect = $('#watch-season-select');
    if (seasonSelect) {
      seasonSelect.innerHTML = `<option value="${currentSeason}">Season ${currentSeason}</option>`;
    }
    const episodeSelect = $('#watch-episode-select');
    if (episodeSelect) {
      episodeSelect.innerHTML = `<option value="${currentEpisode}">Episode ${currentEpisode}</option>`;
    }
  }
}

async function refreshEpisodeSelect() {
  const episodeSelect = $('#watch-episode-select');
  if (!episodeSelect) return;

  const episodes = await getEpisodes(currentSeason);
  episodeSelect.innerHTML = episodes.length
    ? episodes.map((ep) => {
        const label = `E${String(ep.episode_number).padStart(2, '0')} · ${ep.name || `Episode ${ep.episode_number}`}`;
        return `<option value="${ep.episode_number}">${escapeHtml(label)}</option>`;
      }).join('')
    : `<option value="${currentEpisode}">Episode ${currentEpisode}</option>`;

  // Clamp selection to available range
  if (episodes.length && !episodes.some((ep) => ep.episode_number === currentEpisode)) {
    currentEpisode = episodes[0].episode_number;
  }
  episodeSelect.value = String(currentEpisode);

  // (Re)bind change listener
  episodeSelect.onchange = () => {
    currentEpisode = Number(episodeSelect.value);
    syncUrl();
    setActiveServer(activeServer, false, 'episode-change');
    updateEpisodeNavButtons();
    loadWatchInfo();
  };
}

async function getEpisodes(seasonNumber) {
  if (episodeCache.has(seasonNumber)) {
    return episodeCache.get(seasonNumber);
  }
  try {
    const data = await getSeasonDetails(watchId, seasonNumber);
    const episodes = data.episodes || [];
    episodeCache.set(seasonNumber, episodes);
    return episodes;
  } catch (error) {
    return [];
  }
}

function updateEpisodeNavButtons() {
  const prev = $('#prev-episode');
  const next = $('#next-episode');
  if (prev) prev.disabled = !!window.ZeusWatchPartyActive || (currentSeason === 1 && currentEpisode === 1);
  if (next) next.disabled = !!window.ZeusWatchPartyActive; // rollover checked on click
}

function syncUrl() {
  const params = new URLSearchParams(window.location.search);
  params.set('id', watchId);
  params.set('type', watchType);
  if (watchType === 'tv') {
    params.set('season', currentSeason);
    params.set('episode', currentEpisode);
  }
  const subtitle = $('#watch-subtitle');
  if (subtitle) {
    subtitle.textContent = watchType === 'tv'
      ? `Season ${currentSeason} · Episode ${currentEpisode}`
      : subtitle.textContent;
  }
  window.history.replaceState(null, '', `watch.html?${params.toString()}`);
}

/* Prev / Next episode buttons */
document.addEventListener('DOMContentLoaded', () => {
  const prev = $('#prev-episode');
  const next = $('#next-episode');

  if (prev) {
    prev.addEventListener('click', async () => {
      if (currentSeason === 1 && currentEpisode === 1) return;
      if (currentEpisode > 1) {
        currentEpisode -= 1;
      } else {
        // Roll back to the previous season's last episode
        const prevSeason = seasonsCache.find(
          (s) => s.season_number === currentSeason - 1
        );
        if (prevSeason) {
          currentSeason -= 1;
          const episodes = await getEpisodes(currentSeason);
          currentEpisode = episodes.length ? episodes[episodes.length - 1].episode_number : 1;
        } else {
          return;
        }
      }
      const seasonSelect = $('#watch-season-select');
      if (seasonSelect) seasonSelect.value = String(currentSeason);
      await refreshEpisodeSelect();
      syncUrl();
      setActiveServer(activeServer, false, 'episode-change');
      updateEpisodeNavButtons();
      loadWatchInfo();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (next) {
    next.addEventListener('click', async () => {
      const episodes = await getEpisodes(currentSeason);
      const current = episodes.find((e) => e.episode_number === currentEpisode);
      const hasNextInSeason = episodes.some((e) => e.episode_number === currentEpisode + 1);

      if (hasNextInSeason) {
        currentEpisode += 1;
      } else {
        // Roll forward to the next season's first episode
        const nextSeason = seasonsCache.find(
          (s) => s.season_number === currentSeason + 1
        );
        if (nextSeason) {
          currentSeason += 1;
          currentEpisode = 1;
          const seasonSelect = $('#watch-season-select');
          if (seasonSelect) seasonSelect.value = String(currentSeason);
          await refreshEpisodeSelect();
        } else if (current) {
          next.disabled = true; // last episode of the last season
          return;
        } else {
          return;
        }
      }
      syncUrl();
      setActiveServer(activeServer, false, 'episode-change');
      updateEpisodeNavButtons();
      loadWatchInfo();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
});

/* The party player is temporary. Ordinary playback continues to use Vidora.
   This bridge prevents in-flight source/episode changes from replacing the
   party iframe and restores the normal player when the viewer leaves. */
window.ZeusWatchPartyBridge = (() => {
  let savedDisabled = null;
  const ids = ['servers-btn', 'watch-season-select', 'watch-episode-select',
    'prev-episode', 'next-episode', 'autonext-toggle-input'];
  return {
    getMedia() {
      if (!watchId || !/^\d+$/.test(String(watchId))) return null;
      const title = $('#watch-title');
      const label = title && title.textContent.trim();
      return {
        id: String(watchId), type: watchType, season: currentSeason, episode: currentEpisode,
        title: label && label !== 'Loading title…' && label !== 'Watch Online Free'
          ? label : (watchType === 'tv' ? 'Series #' : 'Movie #') + watchId
      };
    },
    enter(provider) {
      if (window.ZeusWatchPartyActive) return false;
      const frame = $('#player-frame');
      let preserveVidora = false;
      try {
        const expected = new URL(SERVER_URLS.vidora(watchId, currentSeason, currentEpisode, watchType));
        const current = new URL(frame.src);
        // Reuse the already-loaded player when joining a Vidora party for
        // this media. An iframe load is not proof of playable video; it only
        // tells us that there is no pending ZEUS navigation to supersede.
        preserveVidora = provider === 'vidora' && serverLoaded && !pendingPlayerLoad &&
          current.origin === expected.origin && current.pathname === expected.pathname;
      } catch (e) { /* a missing/invalid iframe will be replaced */ }
      window.ZeusWatchPartyActive = true;
      if (autoSelectAbort) autoSelectAbort();
      switchGeneration += 1;
      if (pendingPlayerLoad) pendingPlayerLoad(false);
      closeServerModal();
      hideSourceCheckOverlay();
      showPlayerLoading(false);
      serverLoaded = false;
      if (frame && !preserveVidora) frame.src = 'about:blank'; // stop the previous player and its audio
      savedDisabled = new Map();
      ids.forEach((id) => {
        const node = document.getElementById(id);
        if (node) { savedDisabled.set(node, node.disabled); node.disabled = true; }
      });
      document.documentElement.classList.remove('zeus-scroll-lock');
      return preserveVidora;
    },
    exit() {
      if (!window.ZeusWatchPartyActive) return;
      window.ZeusWatchPartyActive = false;
      if (savedDisabled) savedDisabled.forEach((disabled, node) => { node.disabled = disabled; });
      savedDisabled = null;
      updateEpisodeNavButtons();
      const normalServer = activeServer || findServerById('vidora');
      if (normalServer) setActiveServer(normalServer, false, 'party-exit');
    }
  };
})();
