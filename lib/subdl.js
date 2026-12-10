/**
 * SubDL fallback source for the Stremio Dual Subtitles addon.
 *
 * SubDL is FALLBACK ONLY: it is queried only when a configured language
 * is missing from the OpenSubtitles list for a given title/episode.
 * If both languages are present on OpenSubtitles, this module is never
 * called. See addon.js fetchAllWithSubDLFallback().
 *
 * Official API docs: https://subdl.com/api-doc
 *   GET https://api.subdl.com/api/v1/subtitles
 *     ?api_key=...&imdb_id=tt...&type=movie|tv
 *     &season_number=1&episode_number=1&languages=VI,FR
 *     &subs_per_page=30&unpack=1
 *   Download: https://dl.subdl.com + subtitle.url
 *     (usually a .zip; with unpack=1, unpack_files[] give direct raw
 *     files at https://dl.subdl.com/subtitle/{n_id}/{file_n_id})
 *
 * The API key comes ONLY from the SUBDL_API_KEY environment variable
 * (loaded from .env by dotenv). Without a key this module returns []
 * and never crashes, never logs the key, and never calls the API.
 *
 * Normalized entries use the same shape as OpenSubtitles entries so the
 * existing candidate-pair / merge pipeline works unchanged:
 *   { id, url, lang, SubEncoding, m, g, source, downloads,
 *     release_name, movieReleaseName, subtitleFileName, fps }
 * Differences vs OpenSubtitles:
 *   - id is 'subdl-<stable-id-from-url>' (never collides with numeric
 *     OpenSubtitles ids, and is safe as a URL path segment).
 *   - g is always null: SubDL has no same-release grouping field.
 *     Pairing therefore relies on popularity order + release_name/fps
 *     matching (see lib/sourceSelection.js).
 *   - url is either a direct .srt/.vtt file (unpack_files) or a .zip
 *     that must be unpacked in memory (see extractSrtFromZip()).
 */

const { debugServer, sanitizeForLogging } = require('./debug');
const { normalizeLanguageCode } = require('../encoding');

// NOTE: SubDL calls use the global fetch (Node 18+), not axios.
// Reason (found 10 Dec 2026 while testing): axios in this VM fails
// through the egress proxy for every external host ("Host in
// options.headers must match the request authority"), while native
// fetch works. On a normal PC axios would work too, but fetch is the
// more robust choice here and needs no extra dependency. The
// OpenSubtitles path in addon.js still uses axios (pre-existing).

const SUBDL_API_BASE = 'https://api.subdl.com/api/v1/subtitles';
const SUBDL_DL_BASE = 'https://dl.subdl.com';
const MAX_SUBS_PER_PAGE = 30;
const MAX_ZIP_UNPACKED_BYTES = 5 * 1024 * 1024; // same 5MB cap as fetchSubtitleContent

function getSubDLApiKey() {
  const key = process.env.SUBDL_API_KEY;
  if (!key || typeof key !== 'string') return null;
  const trimmed = key.trim();
  return trimmed ? trimmed : null;
}

function hasSubDLKey() {
  return getSubDLApiKey() !== null;
}

/**
 * Map an addon 3-letter code (fre/vie/eng/...) to a SubDL 2-letter code
 * (FR/VI/EN/...). Returns null when the language has no 2-letter form.
 * SubDL's own docs use e.g. EN,FR in `languages=EN,FR`.
 */
function toSubDLCode(langCode3) {
  if (!langCode3) return null;
  const two = normalizeLanguageCode(String(langCode3).toLowerCase());
  if (!two) return null;
  // normalizeLanguageCode can return 'zh-tw' for zht; SubDL expects ZH.
  const base = two.split('-')[0];
  return base.length === 2 ? base.toUpperCase() : null;
}

/** Stable, URL-safe id derived from a SubDL download url (no randomness). */
function stableIdFromUrl(url, fallback) {
  const s = String(url || fallback || '');
  // /subtitle/3197651-3213944.zip -> 3197651-3213944
  // /subtitle/12345/file123      -> 12345-file123
  const m = s.match(/\/subtitle\/([A-Za-z0-9]+(?:-[A-Za-z0-9]+)?(?:\/[A-Za-z0-9]+)?)/);
  const raw = m ? m[1].replace(/\//g, '-') : s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return `subdl-${raw || 'unknown'}`;
}

function toDownloadUrl(url) {
  if (!url) return null;
  const s = String(url);
  const absolute = s.startsWith('http://') || s.startsWith('https://')
    ? s
    : SUBDL_DL_BASE + (s.startsWith('/') ? s : `/${s}`);
  // The SubDL API returns download urls with ?api_key=<key> already
  // appended. Strip any key from the stored url: the url is only ever
  // used server-side to download, anonymous downloads are allowed
  // (300/day/IP per the docs), and keeping the key in a stored url
  // risks leaking it into logs or caches. Never log a download url.
  try {
    const u = new URL(absolute);
    u.searchParams.delete('api_key');
    u.searchParams.delete('x-api-key');
    return u.toString();
  } catch (_) {
    return absolute.split('?')[0];
  }
}

function parseFps(sub) {
  if (!sub) return null;
  if (typeof sub.fps === 'string' && sub.fps.trim()) {
    const v = parseFloat(sub.fps);
    return Number.isFinite(v) ? v : null;
  }
  if (typeof sub.fps === 'number' && Number.isFinite(sub.fps)) return sub.fps;
  if (typeof sub.framerate === 'number' && sub.framerate > 0) return sub.framerate;
  return null;
}

/**
 * Pick the best download for one SubDL subtitle entry.
 * Prefer a direct raw file from unpack_files[] that matches the requested
 * season/episode and is .srt/.vtt; otherwise use the (zipped) entry url.
 */
function pickDownload(sub, season, episode) {
  const files = Array.isArray(sub.unpack_files) ? sub.unpack_files : [];
  const wantS = season != null ? Number(season) : null;
  const wantE = episode != null ? Number(episode) : null;
  const isUsableFormat = f => {
    const fmt = String(f.format || f.name || '').toLowerCase();
    return fmt.includes('srt') || fmt.includes('vtt') || /\.srt$/i.test(String(f.name || '')) || /\.vtt$/i.test(String(f.name || ''));
  };
  const matchesEp = f => {
    if (wantS != null && f.season != null && Number(f.season) !== wantS) return false;
    if (wantE != null && f.episode != null && Number(f.episode) !== wantE) return false;
    return true;
  };
  const direct = files.find(f => isUsableFormat(f) && matchesEp(f))
    || files.find(f => isUsableFormat(f));
  if (direct && direct.url) {
    return {
      url: toDownloadUrl(direct.url),
      isZip: false,
      fileName: direct.name || null,
      idSuffix: direct.file_n_id ? String(direct.file_n_id) : null
    };
  }
  return {
    url: toDownloadUrl(sub.url),
    isZip: typeof sub.url === 'string' && sub.url.toLowerCase().endsWith('.zip'),
    fileName: sub.name || null,
    idSuffix: null
  };
}

function normalizeSubDLSubtitle(sub, langCode3, season, episode) {
  if (!sub || typeof sub !== 'object') return null;
  const picked = pickDownload(sub, season, episode);
  if (!picked.url) return null;
  const idBase = picked.idSuffix
    ? stableIdFromUrl(sub.url, null).replace(/^subdl-/, '') + '-' + picked.idSuffix.replace(/[^A-Za-z0-9]+/g, '-')
    : stableIdFromUrl(sub.url, sub.name);
  const id = `subdl-${idBase.replace(/^subdl-/, '')}`;
  const releaseName = sub.release_name || sub.name || '';
  return {
    id,
    url: picked.url,
    lang: langCode3,
    SubEncoding: 'UTF-8',
    m: 'subdl',
    g: null,
    source: 'subdl',
    downloads: typeof sub.downloads === 'number' ? sub.downloads : 0,
    release_name: releaseName,
    movieReleaseName: releaseName,
    subtitleFileName: picked.fileName || sub.name || '',
    fps: parseFps(sub),
    hi: !!sub.hi,
    full_season: !!sub.full_season,
    isZip: picked.isZip
  };
}

/**
 * Fetch SubDL subtitles for ONE language. Returns normalized entries
 * (possibly []) — never throws, never logs the API key.
 */
async function fetchSubDLSubtitles(imdbId, type, season, episode, langCode3) {
  const apiKey = getSubDLApiKey();
  if (!apiKey) {
    debugServer.warn('SubDL fallback skipped: SUBDL_API_KEY is not set (see .env.example)');
    return [];
  }
  const subdlLang = toSubDLCode(langCode3);
  if (!subdlLang) {
    debugServer.warn(`SubDL fallback skipped: no SubDL code for language ${sanitizeForLogging(langCode3)}`);
    return [];
  }
  const cleanId = String(imdbId || '').replace(/^tt/, '');
  if (!cleanId) return [];

  const params = new URLSearchParams({
    imdb_id: `tt${cleanId}`,
    type: type === 'series' ? 'tv' : 'movie',
    languages: subdlLang,
    subs_per_page: String(MAX_SUBS_PER_PAGE),
    unpack: '1',
    client: 'custom_integration'
  });
  if (type === 'series' && season != null && episode != null) {
    params.set('season_number', String(season));
    params.set('episode_number', String(episode));
  }
  // api_key is added last so it never appears in a logged URL string;
  // we never log the full URL. (fetch, not axios: see note at top.)
  const url = `${SUBDL_API_BASE}?${params.toString()}&api_key=${encodeURIComponent(apiKey)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      debugServer.warn(`SubDL returned HTTP ${response.status} for tt${cleanId} ${subdlLang}`);
      return [];
    }
    const data = await response.json();
    if (!data || data.status !== true || !Array.isArray(data.subtitles)) {
      debugServer.warn(`SubDL returned no usable subtitles for tt${cleanId} ${subdlLang}`);
      return [];
    }
    const out = [];
    for (const sub of data.subtitles) {
      // Skip full-season packs with no usable unpack file and no
      // episode match when we asked for a specific episode: the API
      // usually filters, but be defensive.
      if (type === 'series' && season != null && episode != null && sub.full_season) {
        const hasEpFile = Array.isArray(sub.unpack_files) &&
          sub.unpack_files.some(f => Number(f.episode) === Number(episode));
        if (!hasEpFile && sub.episode != null && Number(sub.episode) !== Number(episode)) continue;
      }
      const norm = normalizeSubDLSubtitle(sub, langCode3, season, episode);
      if (norm) out.push(norm);
    }
    // API order is not guaranteed to be popularity order; sort by
    // downloads. Prefer episode-specific files over season packs, then
    // non-hearing-impaired first (hi=false): HI tracks contain
    // [sound descriptions] most viewers don't want.
    // (Live check 10 Dec 2026: the API returned downloads=0 for every
    // entry, so the downloads part is mostly a no-op — API order is
    // preserved within each group.)
    out.sort((a, b) => (a.full_season - b.full_season) || (a.hi - b.hi) || (b.downloads || 0) - (a.downloads || 0));
    debugServer.log(`SubDL: ${out.length} ${subdlLang} subtitle(s) for tt${cleanId}`);
    return out;
  } catch (error) {
    debugServer.error(`SubDL fetch failed: ${sanitizeForLogging(error.message)}`);
    return [];
  }
}

/**
 * Unzip a SubDL .zip buffer in memory and return the best subtitle file
 * as a Buffer. Prefers .srt, then .vtt. .ass files are skipped with a
 * warning: the existing parser only handles SRT/VTT.
 * Returns { buffer, fileName } or null.
 */
function extractSrtFromZip(zipBuffer) {
  let AdmZip;
  try {
    AdmZip = require('adm-zip');
  } catch (e) {
    debugServer.error('SubDL zip extraction unavailable: adm-zip is not installed');
    return null;
  }
  try {
    const zip = new AdmZip(Buffer.from(zipBuffer));
    const entries = zip.getEntries().filter(e => !e.isDirectory);
    if (entries.length === 0) return null;
    const score = name => {
      const n = name.toLowerCase();
      if (n.endsWith('.srt')) return 3;
      if (n.endsWith('.vtt')) return 2;
      if (n.endsWith('.ass') || n.endsWith('.ssa')) return -1;
      return 0;
    };
    const usable = entries
      .map(e => ({ entry: e, s: score(e.entryName) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s || b.entry.header.size - a.entry.header.size);
    if (usable.length === 0) {
      debugServer.warn('SubDL zip contains no .srt/.vtt file (only .ass or other formats?) — skipping');
      return null;
    }
    const chosen = usable[0].entry;
    if (chosen.header.size > MAX_ZIP_UNPACKED_BYTES) {
      debugServer.warn('SubDL zip entry exceeds 5MB — skipping');
      return null;
    }
    return { buffer: chosen.getData(), fileName: chosen.entryName };
  } catch (e) {
    debugServer.error(`SubDL zip extraction failed: ${sanitizeForLogging(e.message)}`);
    return null;
  }
}

function isZipBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

module.exports = {
  getSubDLApiKey,
  hasSubDLKey,
  toSubDLCode,
  stableIdFromUrl,
  toDownloadUrl,
  normalizeSubDLSubtitle,
  fetchSubDLSubtitles,
  extractSrtFromZip,
  isZipBuffer,
  SUBDL_API_BASE,
  SUBDL_DL_BASE
};
