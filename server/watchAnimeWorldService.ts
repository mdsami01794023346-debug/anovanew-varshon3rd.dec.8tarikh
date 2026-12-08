// ==========================================
// WATCHANIMEWORLD + ZEPHYRIX MULTI-AUDIO + ABYSS DUB SERVICE
// Connects genuine live Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali,
// English, and Japanese streams from watchanimeworld.one & play.zephyrix.org.
// Never emits fake demo servers — every server returned is verified against
// the live episode's HLS master playlist audio tracks or dub-player config.
// ==========================================

const WAW_BASE = 'https://watchanimeworld.one';
const ZEPH_BASE = 'https://play.zephyrix.org';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const wawCache = new Map<string, CacheEntry<any>>();

function getCached<T>(key: string): T | null {
  const hit = wawCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    wawCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlSec: number): void {
  if (wawCache.size > 1000) {
    const oldest = wawCache.keys().next().value;
    if (oldest) wawCache.delete(oldest);
  }
  wawCache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
}

export interface WawAudioTrack {
  code: string; // e.g. 'hin', 'tam', 'tel', 'kan', 'mal', 'ben', 'eng', 'jpn', 'kor'
  lang: string; // normalized: 'hindi', 'tamil', 'telugu', 'kannada', 'malayalam', 'bengali', 'english', 'japanese', 'korean'
  name: string; // e.g. 'Hindi', 'Tamil', 'Telugu', 'English', 'Japanese'
}

export interface WawAbyssEmbed {
  code: string;
  lang: string;
  name: string;
  abyssId: string;
  embedUrl: string;
}

export interface WawEpisodeSources {
  seriesUrl: string;
  episodeUrl: string;
  season: number;
  episode: number;
  zephyrixHash: string | null;
  zephyrixEmbedUrl: string | null;
  masterM3u8Url: string | null;
  audioTracks: WawAudioTrack[];
  abyssEmbeds: WawAbyssEmbed[];
}

const LANG_META: Record<string, { lang: string; name: string }> = {
  hin: { lang: 'hindi', name: 'Hindi' },
  hi: { lang: 'hindi', name: 'Hindi' },
  hindi: { lang: 'hindi', name: 'Hindi' },
  tam: { lang: 'tamil', name: 'Tamil' },
  ta: { lang: 'tamil', name: 'Tamil' },
  tamil: { lang: 'tamil', name: 'Tamil' },
  tel: { lang: 'telugu', name: 'Telugu' },
  te: { lang: 'telugu', name: 'Telugu' },
  telugu: { lang: 'telugu', name: 'Telugu' },
  kan: { lang: 'kannada', name: 'Kannada' },
  kn: { lang: 'kannada', name: 'Kannada' },
  kannada: { lang: 'kannada', name: 'Kannada' },
  mal: { lang: 'malayalam', name: 'Malayalam' },
  ml: { lang: 'malayalam', name: 'Malayalam' },
  malayalam: { lang: 'malayalam', name: 'Malayalam' },
  ben: { lang: 'bengali', name: 'Bengali' },
  bn: { lang: 'bengali', name: 'Bengali' },
  bengali: { lang: 'bengali', name: 'Bengali' },
  mar: { lang: 'marathi', name: 'Marathi' },
  mr: { lang: 'marathi', name: 'Marathi' },
  eng: { lang: 'english', name: 'English' },
  en: { lang: 'english', name: 'English' },
  english: { lang: 'english', name: 'English' },
  jpn: { lang: 'japanese', name: 'Japanese' },
  ja: { lang: 'japanese', name: 'Japanese' },
  japanese: { lang: 'japanese', name: 'Japanese' },
  kor: { lang: 'korean', name: 'Korean' },
  ko: { lang: 'korean', name: 'Korean' },
  korean: { lang: 'korean', name: 'Korean' },
  de: { lang: 'german', name: 'German' },
  ger: { lang: 'german', name: 'German' },
  deu: { lang: 'german', name: 'German' },
  german: { lang: 'german', name: 'German' },
};

export function normalizeWawLang(rawCode?: string, rawName?: string): { code: string; lang: string; name: string } {
  const codeLow = String(rawCode || '').trim().toLowerCase();
  const nameLow = String(rawName || '').trim().toLowerCase();
  if (LANG_META[codeLow]) {
    return { code: codeLow, ...LANG_META[codeLow] };
  }
  for (const [k, v] of Object.entries(LANG_META)) {
    if (nameLow.includes(v.lang)) {
      return { code: codeLow || k, ...v };
    }
  }
  const cleanName = String(rawName || rawCode || 'Audio').trim();
  return {
    code: codeLow || cleanName.toLowerCase(),
    lang: nameLow || codeLow || 'unknown',
    name: cleanName.charAt(0).toUpperCase() + cleanName.slice(1),
  };
}

function slugifyTitle(str: string): string {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractSeasonAndBaseTitle(rawTitle: string): { baseTitle: string; season: number } {
  const title = String(rawTitle || '').trim();
  if (!title) return { baseTitle: '', season: 1 };

  let season = 1;
  let cleaned = title;

  // Named arc -> season mapping for flagship series on WatchAnimeWorld
  const lower = title.toLowerCase();
  if (lower.includes('solo leveling') && (lower.includes('arise from the shadow') || lower.includes('season 2'))) {
    return { baseTitle: 'Solo Leveling', season: 2 };
  }
  if (lower.includes('demon slayer') || lower.includes('kimetsu no yaiba')) {
    if (lower.includes('hashira training')) return { baseTitle: 'Demon Slayer', season: 4 };
    if (lower.includes('swordsmith village')) return { baseTitle: 'Demon Slayer', season: 3 };
    if (lower.includes('entertainment district') || lower.includes('mugen train')) {
      return { baseTitle: 'Demon Slayer', season: 2 };
    }
    if (lower.includes('infinity castle')) {
      return { baseTitle: 'Demon Slayer Infinity Castle', season: 1 };
    }
  }

  const sMatch =
    cleaned.match(/\bseason\s*(\d+)\b/i) ||
    cleaned.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i) ||
    cleaned.match(/\bs(\d+)\b/i);
  if (sMatch && sMatch[1]) {
    const parsed = parseInt(sMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 20) {
      season = parsed;
    }
  }

  cleaned = cleaned
    .replace(/\bseason\s*\d+\b/gi, '')
    .replace(/\b\d+(?:st|nd|rd|th)\s+season\b/gi, '')
    .replace(/\bpart\s*\d+\b/gi, '')
    .replace(/:\s*$/, '')
    .replace(/\s*-\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Common colon suffix cleanup e.g. "Attack on Titan: The Final Season" -> "Attack on Titan"
  if (lower.includes('attack on titan') && (lower.includes('final season') || lower.includes('season 4'))) {
    return { baseTitle: 'Attack on Titan', season: 4 };
  }
  if (lower.includes('jujutsu kaisen') && (lower.includes('shibuya') || lower.includes('season 2') || lower.includes('2nd season'))) {
    return { baseTitle: 'Jujutsu Kaisen', season: 2 };
  }

  return { baseTitle: cleaned || title, season };
}

function scoreUrlMatch(baseTitle: string, candidateUrl: string): number {
  const urlSlug = candidateUrl
    .replace(/^https?:\/\/[^/]+\/(?:series|movies)\//i, '')
    .replace(/\/+$/, '')
    .replace(/-/g, ' ')
    .toLowerCase();
  const target = baseTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!urlSlug || !target) return 0;
  if (urlSlug === target) return 100;
  if (urlSlug.startsWith(target)) return 85;
  if (target.startsWith(urlSlug)) return 75;
  const targetWords = target.split(' ').filter((w) => w.length > 1);
  const urlWords = new Set(urlSlug.split(' ').filter((w) => w.length > 1));
  if (targetWords.length === 0) return 0;
  let hits = 0;
  for (const w of targetWords) {
    if (urlWords.has(w)) hits++;
  }
  const ratio = hits / targetWords.length;
  // Penalize extra words like "movie" or "ova" when looking for series
  const extraPenalty = Math.max(0, urlWords.size - targetWords.length) * 4;
  return Math.round(ratio * 80) - extraPenalty;
}

async function fetchHtml(url: string, referer?: string, timeoutMs = 8000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.includes('Just a moment...') || text.includes('cf-challenge')) return null;
    return text;
  } catch {
    return null;
  }
}

export async function findWatchAnimeWorldEntry(rawTitle: string): Promise<{
  seriesUrl: string;
  slug: string;
  isMovie: boolean;
  season: number;
} | null> {
  if (!rawTitle || rawTitle.trim().length < 2) return null;
  const { baseTitle, season } = extractSeasonAndBaseTitle(rawTitle);
  const cacheKey = `waw:entry:${slugifyTitle(rawTitle)}`;
  const cached = getCached<{ seriesUrl: string; slug: string; isMovie: boolean; season: number } | null>(cacheKey);
  if (cached !== null) return cached;

  const queries = Array.from(new Set([baseTitle, rawTitle.split(':')[0].trim()].filter((q) => q.length >= 2)));
  const candidates: string[] = [];

  for (const q of queries) {
    const html = await fetchHtml(`${WAW_BASE}/?s=${encodeURIComponent(q)}`, `${WAW_BASE}/`, 7000);
    if (!html) continue;
    const matches = html.match(/https:\/\/watchanimeworld\.one\/(?:series|movies)\/[a-z0-9-]+\/?/gi) || [];
    for (const m of matches) {
      const clean = m.endsWith('/') ? m : `${m}/`;
      if (!candidates.includes(clean)) candidates.push(clean);
    }
    if (candidates.length > 0) break;
  }

  // Fallback direct slug check when search yielded nothing
  if (candidates.length === 0) {
    const directSlug = slugifyTitle(baseTitle);
    if (directSlug) {
      const trySeries = `${WAW_BASE}/series/${directSlug}/`;
      const sHtml = await fetchHtml(trySeries, WAW_BASE, 5000);
      if (sHtml && sHtml.includes('episode/')) {
        candidates.push(trySeries);
      } else {
        const tryMovie = `${WAW_BASE}/movies/${directSlug}/`;
        const mHtml = await fetchHtml(tryMovie, WAW_BASE, 5000);
        if (mHtml && (mHtml.includes('play.zephyrix.org') || mHtml.includes('/dub-player/'))) {
          candidates.push(tryMovie);
        }
      }
    }
  }

  if (candidates.length === 0) {
    setCached(cacheKey, null, 300);
    return null;
  }

  const ranked = candidates
    .map((url) => ({ url, score: scoreUrlMatch(baseTitle, url) }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (!best || best.score < 35) {
    setCached(cacheKey, null, 300);
    return null;
  }

  const isMovie = best.url.includes('/movies/');
  const slug = best.url.replace(/^https?:\/\/[^/]+\/(?:series|movies)\//i, '').replace(/\/+$/, '');
  const result = { seriesUrl: best.url, slug, isMovie, season };
  setCached(cacheKey, result, 1800);
  return result;
}

export async function resolveZephyrixPlaylist(hash: string): Promise<{
  masterM3u8Url: string;
  audioTracks: WawAudioTrack[];
} | null> {
  if (!hash) return null;
  const cacheKey = `waw:zeph:${hash}`;
  const cached = getCached<{ masterM3u8Url: string; audioTracks: WawAudioTrack[] }>(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(`${ZEPH_BASE}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${ZEPH_BASE}/video/${hash}`,
        Origin: ZEPH_BASE,
      },
      body: `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(`${WAW_BASE}/`)}`,
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return null;
    const json: any = await res.json().catch(() => null);
    const masterUrl = json?.securedLink || json?.videoSource;
    if (!masterUrl || typeof masterUrl !== 'string') return null;

    const m3u8Res = await fetch(masterUrl, {
      headers: {
        'User-Agent': UA,
        Referer: `${ZEPH_BASE}/`,
        Origin: ZEPH_BASE,
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!m3u8Res.ok) return null;
    const m3u8Text = await m3u8Res.text();
    if (!m3u8Text.includes('#EXTM3U')) return null;

    const audioTracks: WawAudioTrack[] = [];
    const seenLangs = new Set<string>();
    for (const line of m3u8Text.split('\n')) {
      if (!line.startsWith('#EXT-X-MEDIA:') || !line.includes('TYPE=AUDIO')) continue;
      const rawLang = line.match(/LANGUAGE="([^"]+)"/)?.[1] || '';
      const rawName = line.match(/NAME="([^"]+)"/)?.[1] || '';
      const norm = normalizeWawLang(rawLang, rawName);
      if (!seenLangs.has(norm.lang)) {
        seenLangs.add(norm.lang);
        audioTracks.push(norm);
      }
    }

    const data = { masterM3u8Url: masterUrl, audioTracks };
    setCached(cacheKey, data, 900);
    return data;
  } catch {
    return null;
  }
}

async function resolveDubPlayerEmbeds(dubPlayerPath: string, refererUrl: string): Promise<WawAbyssEmbed[]> {
  if (!dubPlayerPath) return [];
  const fullUrl = dubPlayerPath.startsWith('http') ? dubPlayerPath : `${WAW_BASE}${dubPlayerPath}`;
  const html = await fetchHtml(fullUrl, refererUrl, 7000);
  if (!html) return [];

  const cfgMatch = html.match(/var\s+CONFIG\s*=\s*(\{[\s\S]*?\});/);
  if (!cfgMatch) return [];

  try {
    const cfg = JSON.parse(cfgMatch[1]);
    const prefix = String(cfg?.prefix || 'https://player.abyssplayer.com/');
    const ready = cfg?.ready && typeof cfg.ready === 'object' ? cfg.ready : {};
    const langsMeta = cfg?.lang && typeof cfg.lang === 'object' ? cfg.lang : {};

    const embeds: WawAbyssEmbed[] = [];
    for (const [code, abyssId] of Object.entries(ready)) {
      if (typeof abyssId !== 'string' || !abyssId.trim()) continue;
      const metaName = langsMeta[code]?.name || code;
      const norm = normalizeWawLang(code, metaName);
      embeds.push({
        code: norm.code,
        lang: norm.lang,
        name: norm.name,
        abyssId: abyssId.trim(),
        embedUrl: `${prefix.endsWith('/') ? prefix : `${prefix}/`}${abyssId.trim()}`,
      });
    }
    return embeds;
  } catch {
    return [];
  }
}

export async function getWatchAnimeWorldEpisodeSources(
  title: string,
  episode: number
): Promise<WawEpisodeSources | null> {
  const ep = Math.max(1, Number(episode) || 1);
  const entry = await findWatchAnimeWorldEntry(title);
  if (!entry) return null;

  const cacheKey = `waw:ep:${entry.slug}:s${entry.season}:e${ep}`;
  const cached = getCached<WawEpisodeSources | null>(cacheKey);
  if (cached !== null) return cached;

  const candidateEpUrls = entry.isMovie
    ? [entry.seriesUrl]
    : [
        `${WAW_BASE}/episode/${entry.slug}-${entry.season}x${ep}/`,
        ...(entry.season > 1 ? [`${WAW_BASE}/episode/${entry.slug}-1x${ep}/`] : []),
      ];

  let epHtml: string | null = null;
  let matchedEpUrl = '';
  for (const url of candidateEpUrls) {
    const html = await fetchHtml(url, entry.seriesUrl, 8000);
    if (html && (html.includes('play.zephyrix.org') || html.includes('/dub-player/'))) {
      epHtml = html;
      matchedEpUrl = url;
      break;
    }
  }

  // Fallback: inspect series page for explicit episode link matching number
  if (!epHtml && !entry.isMovie) {
    const sHtml = await fetchHtml(entry.seriesUrl, WAW_BASE, 7000);
    if (sHtml) {
      const epLinks = sHtml.match(/https:\/\/watchanimeworld\.one\/episode\/[^"'<> ]+/gi) || [];
      const epMatch = epLinks.find((u) => new RegExp(`-${entry.season}x${ep}/?$`, 'i').test(u)) ||
        epLinks.find((u) => new RegExp(`x${ep}/?$`, 'i').test(u));
      if (epMatch) {
        epHtml = await fetchHtml(epMatch, entry.seriesUrl, 8000);
        matchedEpUrl = epMatch;
      }
    }
  }

  if (!epHtml) {
    setCached(cacheKey, null, 240);
    return null;
  }

  const zephMatch = epHtml.match(/https:\/\/play\.zephyrix\.org\/video\/([a-zA-Z0-9]+)/i);
  const zephyrixHash = zephMatch?.[1] || null;
  const zephyrixEmbedUrl = zephMatch?.[0] || null;
  const dubPlayerPath = epHtml.match(/data-src="(\/dub-player\/[^"]+)"/i)?.[1] || '';

  const [zephData, abyssEmbeds] = await Promise.all([
    zephyrixHash ? resolveZephyrixPlaylist(zephyrixHash) : Promise.resolve(null),
    dubPlayerPath ? resolveDubPlayerEmbeds(dubPlayerPath, matchedEpUrl) : Promise.resolve([]),
  ]);

  if (!zephData?.masterM3u8Url && abyssEmbeds.length === 0) {
    setCached(cacheKey, null, 240);
    return null;
  }

  const result: WawEpisodeSources = {
    seriesUrl: entry.seriesUrl,
    episodeUrl: matchedEpUrl,
    season: entry.season,
    episode: ep,
    zephyrixHash,
    zephyrixEmbedUrl,
    masterM3u8Url: zephData?.masterM3u8Url || null,
    audioTracks: zephData?.audioTracks || [],
    abyssEmbeds,
  };

  setCached(cacheKey, result, 900);
  return result;
}

export function buildLocalHlsProxyUrl(rawM3u8Url: string, referer: string, preferLang?: string): string {
  const params = new URLSearchParams({
    url: rawM3u8Url,
    ref: referer,
  });
  if (preferLang) params.set('preferLang', preferLang);
  return `/api/anivault/proxy/hls?${params.toString()}`;
}
