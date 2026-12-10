# TEST REPORT — SubDL fallback (local fork)

Date: 10 Dec 2026. Location: this VM (Linux, Node v24.22.1, npm 10.9.4).
Project dir: `stremio-dual-subtitles-subdl/` (local-only fork of
ummugulsunn/stremio-dual-subtitles v1.2.0). No deployment anywhere.

**The SubDL API key is NOT in this repo, not in this report, and not in
any file. It was supplied by the user in chat and used only transiently
via an in-memory environment variable for the live checks below, then
cleared. The user's own PC setup must put HIS key in HIS local `.env`
himself (see "On the user's Windows PC").**

## What changed (files)

| File | Change |
|---|---|
| `lib/subdl.js` (new) | SubDL client: 3-letter → 2-letter language map (`fre`→`FR`, `vie`→`VI`, … via `encoding.js`), `fetchSubDLSubtitles()` (native `fetch`, 15 s timeout, returns `[]` on any error / without a key), normalisation to the OpenSubtitles entry shape with stable `subdl-<…>` ids, direct `unpack_files` preferred over `.zip`, `extractSrtFromZip()` via adm-zip (`.srt` > `.vtt`, `.ass`-only skipped), strips `?api_key=` from stored download urls. |
| `addon.js` | Loads `.env` via dotenv; manifest + handler defaults now Vietnamese `[vie]` primary / French `[fre]` secondary; new `fetchAllWithSubDLFallback()` — OpenSubtitles first, SubDL only for missing language(s); `fetchSubtitleContent()` unzips SubDL `.zip`s and uses native `fetch` for `dl.subdl.com` downloads; `subtitlesHandler` and `generateDynamicSubtitle` both use the fallback helper (so a `subdl-` id in a `/subs` URL is found again on re-fetch); exports the helper for tests. |
| `lib/sourceSelection.js` | `selfScore()`: SubDL download-count bonus, −3 for hearing-impaired, −2 for full-season packs. New `isReleaseMatch()` (shared release tokens and/or equal fps) and a release/fps pair queue for mixed-source pairs (SubDL has no `g`). Pair order is now: same-`g` → popularity → release/fps. OS-only behaviour unchanged (release queue is empty without SubDL entries). |
| `server.js` | Loads `.env` (was not loaded before). No route changes. |
| `package.json` / `package-lock.json` | Added `adm-zip@^0.5.16` (pure JS, no native build). |
| `.env.example` | Added commented `SUBDL_API_KEY` placeholder section. |
| `test.js` | 9 new tests: SubDL code mapping, stable ids, normalisation, unpack-file preference, zip extraction (`.srt` > `.vtt`, `.ass`-only → null), release matching, mixed OS+SubDL pair generation, manifest defaults VI/FR. |
| `NOTES_SUBDL.md` (new) | Behaviour, SubDL specifics, Dead End Job test case, local run instructions. |

## Unit tests

```
npm install
npm test
→ 127 passed, 0 failed
```

(One failure appeared on the first run — the stable-id regex dropped the
second segment of `/subtitle/<n_id>/<file_n_id>` urls — fixed in
`lib/subdl.js`, re-run green.)

## Live SubDL verification (key via env var only, then cleared)

Key validity: **valid** — API returned HTTP 200, `status: true`.

Dead End Job, `tt36458668`, `type=tv`, `languages=VI,FR`,
`subs_per_page=30`, `unpack=1`:

| Episode | VI | FR | fps | Notes |
|---|---|---|---|---|
| S01E01 | 2 | 4 | 23.976 for all | VI: 1 episode-specific + 1 season pack. FR: 2 episode-specific (1 HI, 1 non-HI) + 2 season pack. |
| S01E02 | 2 | 4 | 23.976 for all | Same shape as E01. |

- `unpack_files` present for the pack entries; the code picks the direct
  raw file matching the episode, so no ZIP download was needed for this
  title. The ZIP path is unit-tested only (see "Not verified").
- API returned `downloads: 0` for every entry, so download-count ranking
  is a no-op here; API order is preserved.
- A VI+FR pair can be built for both episodes (6 candidate pairs from
  SubDL alone; head pair is the episode-specific non-HI VI × non-HI FR).

## End-to-end tests (local server, key via env var only)

### 1. Mixed path — OpenSubtitles French + SubDL Vietnamese (the real fallback case)

Harness (`/tmp`, not in the repo): real OpenSubtitles v3 list for S01E01
fetched with native `fetch` (36 subtitles; `fra` ×2, `vie` ×0), injected
through the addon's axios path; real SubDL via `fetch`.

- `subtitlesHandler` (config Vietnamese + French): found 38 subtitles
  total, "SubDL fallback: missing on OpenSubtitles: vie", "+2 vie",
  built 4 candidate pairs, published the dual track
  `Dual (VIE+FRE)`, head pair = episode-specific SubDL VI × OS FR `14158499`.
- `generateDynamicSubtitle` on that pair: **merged SRT OK — 368 cues**,
  Vietnamese bold on top, French italic/grey with `›` below, timestamps
  aligned (first cue 00:00:24,274, last cue 00:42:39,974).

### 2. Live HTTP server (port 7000, key via env var)

- `GET /health` → `{"status":"ok","version":"1.2.0"}`.
- `GET /manifest.json` → 200, addon manifest.
- `GET /configure` → 200, 74,762 bytes.
- `GET /<Vietnamese [vie]|French [fre]>/subtitles/series/tt36458668:1:1.json`
  → 200, one dual track (in this VM OpenSubtitles is unreachable via
  axios — see "VM limitation" — so both languages came from SubDL).
- `GET` the returned `/subs/…/*.srt` → 200, **368 cues, match rate
  90.2%, passed quality gate on attempt 1**. Second fetch → cache hit
  (2 ms).

### 3. No-key behaviour (port 7001, no `SUBDL_API_KEY` in env)

- Server starts fine; `GET /health` → ok.
- Subtitles endpoint for Dead End Job S01E01 → `{"subtitles":[]}` (in
  this VM OpenSubtitles is also unreachable, so nothing is returned).
  Log shows `SubDL fallback skipped: SUBDL_API_KEY is not set` once per
  missing language. **No crash, no key needed to run.**

### 4. No-regression check (both languages on OpenSubtitles)

Live check in this VM was **not possible**: axios cannot reach any
external host from this VM (see below), so the OpenSubtitles path cannot
be exercised live here. What was checked instead:
- `npm test` (127 tests) passes, including the pre-existing
  `subtitlesHandler` plumbing tests that mock the OpenSubtitles response
  and assert the `.srt` URL, style and video params.
- The fallback helper returns the OpenSubtitles list untouched when both
  languages are present (code path: `missing.length === 0` → return as-is,
  SubDL never called) — covered by the unit tests for the pair generator
  and by inspection, not by a live call.

## VM limitation (important — does NOT affect the user's PC)

In this VM, **axios fails for every external host** through the egress
proxy (`The property 'Host in options.headers' must match the request
authority (hatch-egress-proxy:3128)`), for both `api.subdl.com` and
`opensubtitles-v3.strem.io` / `subs5.strem.io`. Native `fetch` works
fine. That is why:
- `lib/subdl.js` and SubDL downloads use native `fetch` (not axios).
- Live verification used `fetch` for the real OpenSubtitles list and
  mocked the axios transport in the mixed-path harness.
- The server E2E test in this VM exercised the SubDL-only path (and the
  mixed path was exercised by the harness, not by plain HTTP).

**On the user's Windows PC there is no such proxy, so axios works
normally there** — the mixed OpenSubtitles-FR + SubDL-VI path must
still be re-checked live in Stremio on his PC (first run of Dead End
Job S01E01 will do it).

## Not verified / still blocked

- Mixed OS+SubDL merge over plain HTTP on a normal network (VM proxy
  forced the harness route; user's PC is the real check).
- SubDL coverage for Dead End Job episodes 3–8 (only S01E01/S01E02
  checked live).
- The ZIP-download path live (Dead End Job returns direct `unpack_files`,
  so no ZIP was downloaded; ZIP extraction is unit-tested with adm-zip).
- Stremio itself on the user's PC (not installed in this VM).

## On the user's Windows PC

```powershell
# 1. Copy the whole stremio-dual-subtitles-subdl folder to the PC
#    (e.g. C:\stremio-dual-subtitles-subdl). No .env file is included.
# 2. In that folder, in PowerShell:
copy .env.example .env
notepad .env
#    Set SUBDL_API_KEY to YOUR OWN SubDL key (free, from your SubDL
#    account panel — API page). Save, close. Never share the key.
# 3. Install Node.js 20 LTS if not installed (https://nodejs.org),
#    then in the folder:
npm install
npm test
npm start
# 4. Open http://localhost:7000/configure in the browser.
#    Primary should already be Vietnamese [vie], secondary French [fre].
#    Click "Install to Stremio".
# 5. In Stremio, play Dead End Job S01E01, pick the "Dual (VIE+FRE)"
#    subtitle track. Vietnamese should be on top, French below.
#    If no dual track appears, run with DEBUG_MODE=true and check the
#    server log for "SubDL fallback" lines.
# 6. Keep the PC on while watching. Do NOT deploy to Vercel / a tunnel
#    yet — that is a separate step once local tests pass.
```

If `npm test` fails on his PC, or the dual track does not appear for
S01E01, the server log (`DEBUG_MODE=true`) and the exact Stremio
behaviour are the next things to report back.
