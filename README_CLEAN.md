# Dual Subtitles — clean SubDL build (base version)

This is the author's add-on, **unchanged except for the SubDL fallback**.
It is the version that was first built and verified on 10 Dec 2026
(127 tests), before any of the later style / install experiments.

## What is in this build

- Pristine upstream code from https://github.com/ummugulsunn/stremio-dual-subtitles
  (v1.2.0), plus **only** the SubDL fallback:
  - `lib/subdl.js` (new): SubDL API client. `fetchSubDLSubtitles()` uses
    native `fetch`, maps 3-letter codes to SubDL 2-letter codes
    (`vie` → `VI`, `fre` → `FR`), prefers direct `unpack_files` over
    `.zip`, extracts `.srt` from ZIPs in memory via `adm-zip`
    (`.srt` > `.vtt`, `.ass`-only zips skipped). Stable IDs
    `subdl-<…>`. **Without a key it returns `[]` and never crashes.**
  - `addon.js`: `fetchAllWithSubDLFallback()` — OpenSubtitles first,
    SubDL **only for a language missing on OpenSubtitles**. If both
    languages are on OpenSubtitles, SubDL is never called.
    Defaults: **Vietnamese [vie] primary / French [fre] secondary**.
    SubDL downloads use native `fetch` (not axios).
  - `lib/sourceSelection.js`: mixed OS + SubDL pair ordering
    (release-name / fps matching, popularity, non-HI preference).
  - `server.js` / `addon.js`: `.env` loading (`SUBDL_API_KEY`).
  - `.env.example`: placeholder for `SUBDL_API_KEY` only (no real key).
  - `render.yaml`: fixed for your own deployment (see below).
  - Tests: `npm test` → **127 passed, 0 failed**.

## What was deliberately LEFT OUT

Everything added after the first SubDL version was reverted to
upstream exactly:

- **ASS format** — no `lib/assRenderer.js`, no `subtitleFormat` config,
  no `.ass` route, no `(ASS)` track. SRT only, as the author ships it.
- **Parentheses** — no `transParens` anywhere. The French line is
  never wrapped in parentheses.
- **Italic fix** — `lib/styleRenderer.js` is byte-identical to upstream.
  The style code is the author's: pipe install → `none|#94a3b8|1|1|›|0`;
  a partial JSON config without `transItalic` yields `1|0`, exactly as
  upstream behaves. That is **not** fixed here on purpose — this build
  exists to test the author's exact install flow over HTTPS.
- **Install-link changes** — `landingTemplate.js` is byte-identical to
  upstream: the "Install to Stremio" button builds
  `stremio://` + scheme-stripped URL, as the author wrote it.
- **Prefill / boolish changes** — `server.js` `/:config/configure`
  keeps upstream behaviour (strings only).

## Your SubDL API key

- **Never in this repo.** There is no `.env` file here and no key
  anywhere in the code. Get your key from your SubDL account panel
  and enter it yourself — locally in a `.env` file
  (`SUBDL_API_KEY=...`, created from `.env.example`), and on Render
  when it prompts you at deploy time. Do not paste it in chat.

## Deploy on Render (HTTPS)

1. Create a GitHub repo and upload the contents of this folder
   (do **not** upload a `.env` file — there is none here).
2. Render → New → **Blueprint** → pick the repo.
3. When prompted, enter your own `SUBDL_API_KEY`. Leave the Upstash
   variables empty. Set `ANALYTICS_SECRET` to any random password.
4. Deploy. Verify `https://TON-ADRESSE.onrender.com/health` returns
   `{"status":"ok","version":"1.2.0",...}`.
5. Verify the subtitles JSON for Dead End Job S01E01:
   `https://TON-ADRESSE.onrender.com/Vietnamese%20%5Bvie%5D%7CFrench%20%5Bfre%5D/subtitles/series/tt36458668:1:1.json`
   — it must return a `Dual (VIE+FRE)` track.
6. Install in Stremio exactly as the author intends: open
   `https://TON-ADRESSE.onrender.com/configure`, pick Vietnamese
   primary / French secondary, click **Install to Stremio** (or copy
   the manifest URL). Then play Dead End Job S01E02 first, then S01E01,
   track **Dual (VIE+FRE)**.

Render free plan: the service sleeps after ~15 min idle, first opening
takes ~30 s to wake, then it runs normally.

## Local test (optional)

```sh
npm install
npm test        # 127 passed, 0 failed
npm start       # http://localhost:7000/configure
```
