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
| VidSpark | `https://vidspark.to/movie/{id}`, `/tv/{id}/{s}/{e}` (`t` param) | `{ action }` — play/pause/seek (with `time`)/getStatus; events tagged `source: 'vidspark-player'` | https://vidspark.to/ |

Implementation: `public/watchparty-providers.js` (`ZeusPartyProviders`)
holds one adapter per server with the same interface (validRoom, buildUrl,
commands, send, readEvent, targetTime); `public/watchparty-cinesrc.js`
drives whichever server the room uses. The older `watchparty-player.js`
adapter and `watchparty.js` client remain in the repo as reference; the
party page does not load them.

## VidSrc needs a database update before it works live

The party service lists allowed providers explicitly. VidSpark was already
allowed; VidSrc was not. Until the migration
`supabase/migrations/20261204120000_watch_party_vidsrc.sql` is applied to the
live Supabase project (SQL editor or Supabase CLI — shipping the file in the
repo does not apply it), creating a VidSrc room fails with "Invalid party
details" and switching to VidSrc fails with "Invalid player selection". The
client catches both and tells the host to use CineSrc or VidSpark instead.
CineSrc and VidSpark rooms work without any database change.

## Domains can change

VidSrc's docs-canonical domain is vsembed.ru, but it returned a Cloudflare
block to non-browser clients on 2026-12-04, while `vidsrc.me` (redirecting
to `vidsrc.sh`) and the embed pages themselves returned 200. The adapter
uses the verified-live `https://vidsrc.sh` origin for both the embed and
postMessage. If VidSrc stops loading, check its docs/announcements for the
current mirror before changing the origin in `watchparty-providers.js` and
the `frame-src` list in `party.html`.

## Not verified in a real browser

Embed pages for all three servers returned 200 on 2026-12-04 and their
control APIs are documented, but no stream was actually played and no
two-browser sync test was run from this sandbox. Before relying on a new
server, test it in two real browsers: create a party on that server, join
from a second profile, and confirm the guest follows host play, pause and
seek. See `docs/cinesrc-watch-party.md` for the manual test steps.
