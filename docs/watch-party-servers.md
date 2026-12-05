# ZEUS Watch Party servers

The Watch Party page (`party.html`) offers three synchronized servers. The
host picks one when creating a party and can switch it later (host only).
All three sync play, pause and seek for the whole room through Supabase room
state; the room, chat and host controls are the same for every server.
CineSrc is the default.

| Server | Embed | Control API | Docs |
| --- | --- | --- | --- |
| CineSrc (default) | `https://cinesrc.st/embed/movie/{id}`, `/embed/tv/{id}` (`s`/`e` params) | `cinesrc:command` play/pause/seek/getCurrentTime/getPaused | https://cinesrc.st/docs |
| VidSrc | `https://vidsrc.sh/embed/movie/{id}`, `/embed/tv/{id}/{s}/{e}` (`startAt` param) | `{ player: true, action }` — play/pause, `seekN` (absolute seconds); no status getter, state arrives via `PLAYER_EVENT` | https://vsembed.ru/vidsrc/docs/ |
| BingeAPI | `https://bingeapi.st/embed/movie/{id}`, `/embed/tv/{id}/{s}/{e}` (`autoplay=0&resume=0&autonext=0&next=0&episodes=0&servers=80,94,87,84,88&color=00d4ff`) | `{ source: 'bingeapi_player_command', command, value }` — play/pause/seek (value = seconds); no status getter, state arrives via `time` events; events tagged `source: 'bingeapi_player'` | https://bingeapi.com/docs/ |

Implementation: `public/watchparty-providers.js` (`ZeusPartyProviders`)
holds one adapter per server with the same interface (validRoom, buildUrl,
commands, send, readEvent, targetTime); `public/watchparty-cinesrc.js`
drives whichever server the room uses. The older `watchparty-player.js`
adapter and `watchparty.js` client remain in the repo as reference; the
party page does not load them.

## VidSrc needs a database update before it works live

The party service lists allowed providers explicitly. BingeAPI was already
allowed (it was in the provider check from the start); VidSrc was not. Until the migration
`supabase/migrations/20261204120000_watch_party_vidsrc.sql` is applied to the
live Supabase project (SQL editor or Supabase CLI — shipping the file in the
repo does not apply it), creating a VidSrc room fails with "Invalid party
details" and switching to VidSrc fails with "Invalid player selection". The
client catches both and tells the host to use CineSrc or BingeAPI instead.
CineSrc and BingeAPI rooms work without any database change.

## Domains can change

VidSrc's docs-canonical domain is vsembed.ru, but it returned a Cloudflare
block to non-browser clients on 2026-12-04, while `vidsrc.me` (redirecting
to `vidsrc.sh`) and the embed pages themselves returned 200. The adapter
uses the verified-live `https://vidsrc.sh` origin for both the embed and
postMessage. If VidSrc stops loading, check its docs/announcements for the
current mirror before changing the origin in `watchparty-providers.js` and
the `frame-src` list in `party.html`.

## VidSpark is dead — replaced by BingeAPI on 2026-12-05

VidSpark (vidspark.to) shut down on 2026-11-30 together with MoviesAPI
(same team, same player). Its server now returns an empty reply, so every
VidSpark embed failed — that was the "not found" failure reported on
2026-12-05. There is no VidSpark domain to fix: it is closed.
BingeAPI (`bingeapi.st`) is its documented successor (same TMDB ids, 12
servers with automatic failover) and replaced VidSpark in the party page
on 2026-12-05: adapter in `watchparty-providers.js`, server picker and
`frame-src` in `party.html`, labels in `watchparty-cinesrc.js`, tests in
`tests/watchparty-providers.test.mjs`. No Supabase migration was needed —
`bingeapi` was already in the provider check. Old VidSpark rooms saved
in the database can no longer load (the adapter rejects the provider);
their hosts should create a new party on CineSrc, VidSrc or BingeAPI.

## Not verified in a real browser

Embed pages for CineSrc, VidSrc and BingeAPI returned 200 on 2026-12-05
and their control APIs are documented, but no stream was actually played
and no two-browser sync test was run from this sandbox. Before relying on
a new server, test it in two real browsers: create a party on that server,
join from a second profile, and confirm the guest follows host play, pause
and seek. See `docs/cinesrc-watch-party.md` for the manual test steps.
