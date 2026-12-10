# SubDL fallback — local fork notes

This is a local-only fork of
[ummugulsunn/stremio-dual-subtitles](https://github.com/ummugulsunn/stremio-dual-subtitles)
(version 1.2.0) with one addition: **SubDL as a fallback subtitle source**.
No deployment (no Vercel, no tunnel) is set up in this fork — local only,
by design, until it is tested on the user's PC.

## Behaviour

- OpenSubtitles stays the **first** source, exactly as before.
- SubDL is called **only for a language that is missing** from the
  OpenSubtitles list for that title/episode. If both configured languages
  are found on OpenSubtitles, SubDL is never called (no API quota spent).
- If OpenSubtitles returns nothing at all, both languages are tried on SubDL.
- Without `SUBDL_API_KEY` the addon degrades gracefully: it logs a warning
  and returns whatever OpenSubtitles gave (or nothing). It never crashes.

## Defaults changed for this user

- Primary language: **Vietnamese [vie]** (on top, bold)
- Secondary language: **French [fre]** (below, italic, grey, `›` marker)

## SubDL specifics (verified live 10 Dec 2026)

- API: `GET https://api.subdl.com/api/v1/subtitles`
  `?api_key=…&imdb_id=tt…&type=tv|movie&season_number=…&episode_number=…`
  `&languages=VI,FR&subs_per_page=30&unpack=1`
  Free key: 2,000 requests/day per SubDL docs.
- The API returns download urls with `?api_key=…` already appended. This
  fork **strips the key from the stored url** (`lib/subdl.js`,
  `toDownloadUrl()`): downloads then run anonymously (allowed by SubDL,
  300/day/IP per docs), and the key can never leak into logs or caches.
- With `unpack=1`, season packs return `unpack_files[]` with direct raw
  files (`https://dl.subdl.com/subtitle/{n_id}/{file_n_id}`); those are
  preferred over the `.zip`. Plain entries are `.zip` files, unpacked in
  memory (`.srt` preferred, then `.vtt`; `.ass`-only zips are skipped).
- SubDL has **no equivalent of OpenSubtitles' `g` same-release grouping**.
  Mixed pairs are ordered: same-`g` first, then popularity order, then
  release-name/fps matching (`lib/sourceSelection.js`, `isReleaseMatch()`).
  The merge quality gate (85% match rate, up to 3 pair attempts) still
  applies, so a bad first pair is retried automatically.
- SubDL entries get stable ids `subdl-<…>` (derived from the download url,
  never random), so they never collide with numeric OpenSubtitles ids and
  are safe in the `/subs/…/*.srt` URL and cache key.
- SubDL calls use **native `fetch`, not axios**: axios failed through this
  VM's egress proxy for every external host, while fetch worked. The
  OpenSubtitles path still uses axios (pre-existing). On a normal PC both
  would work; fetch is the more robust choice here. Requires Node 18+
  (global fetch); Node 20 LTS recommended, as in the upstream README.
- Ranking prefers episode-specific files over full-season packs and
  non-hearing-impaired (`hi=false`) tracks over HI tracks.
- The API returned `downloads: 0` for every entry in the live check, so
  download-count sorting is currently a no-op; API order is preserved.

## Test case — Dead End Job (verified live)

- Series: *Dead End Job*, Korean, 2026, IMDb `tt36458668`, S01, 8 episodes.
- S01E01 on OpenSubtitles v3: French present (2 entries, `fra`), **no
  Vietnamese** — the exact fallback case.
- S01E01 on SubDL (live, 10 Dec 2026): **VI = 2** (1 episode-specific +
  1 season pack), **FR = 4** (2 episode-specific + 2 season pack), all
  `fps 23.976`. Same for S01E02 (VI = 2, FR = 4).
- Mixed merge (OS French + SubDL Vietnamese, S01E01): **368 cues**,
  Vietnamese on top, French below, correct alignment.
- SubDL-only merge (both languages from SubDL, S01E01): **368 cues,
  match rate 90.2%**, passed the quality gate on attempt 1.

## Local run (Windows PC)

```powershell
# 1. Copy this whole folder to your PC, e.g. C:\stremio-dual-subtitles-subdl
# 2. In the folder:
copy .env.example .env
#    then edit .env and set SUBDL_API_KEY to YOUR OWN key
#    (get it free from your SubDL account panel — API page)
#    Never share the key, never commit the .env file.
npm install
npm start
# 3. Open http://localhost:7000/configure
#    Primary = Vietnamese [vie], Secondary = French [fre]
#    (already the defaults), click "Install to Stremio".
# 4. In Stremio, play Dead End Job S01E01 and pick the
#    "Dual (VIE+FRE)" subtitle track.
```

Keep the PC on while watching — `localhost` only works on that PC.
For TV later: a tunnel or Vercel deployment is **not** set up here; that
is a separate step once local tests pass.

## What is NOT verified yet

- The mixed OpenSubtitles-FR + SubDL-VI path was verified end to end
  with the real OpenSubtitles list (mocked axios transport only, because
  axios cannot reach the internet from the test VM — see TEST_REPORT.md).
  On the user's PC, where axios works normally, this path must be
  re-checked live in Stremio.
- SubDL coverage for episodes other than S01E01/S01E02 was not checked.
- The ZIP-download path (entries without `unpack_files`) is unit-tested
  but was not exercised live, because Dead End Job returns direct files.
