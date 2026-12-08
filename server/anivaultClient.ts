import {
  getWatchAnimeWorldEpisodeSources,
  buildLocalHlsProxyUrl,
} from './watchAnimeWorldService.ts';

// ==========================================
// ANIVAULT RAILWAY BACKEND CLIENT + ANILIST GRAPHQL FALLBACK
// Configured via ANIVAULT_API_URL environment variable
// ==========================================

export function getAniVaultBaseUrl(): string {
  const envUrl = (process.env.ANIVAULT_API_URL || '').trim();
  const base = envUrl || 'https://anivault-api-production-00a3056a.up.railway.app';
  return base.replace(/\/+$/, '');
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<any>>();

function getCache<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCache<T>(key: string, data: T, ttlSec: number): void {
  if (cache.size > 2000) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlSec * 1000 });
}

async function railwayFetchJson<T = any>(
  pathWithQuery: string,
  opts: { timeoutMs?: number; ttlSec?: number; cacheKey?: string } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const ttlSec = opts.ttlSec ?? 0;
  const cacheKey = opts.cacheKey || pathWithQuery;
  if (ttlSec > 0) {
    const cached = getCache<T>(cacheKey);
    if (cached !== null) {
      return { ok: true, status: 200, data: cached };
    }
  }

  const url = `${getAniVaultBaseUrl()}${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12000);

  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AnOvA-Web/2.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed,
        error: parsed?.error || parsed?.message || `HTTP ${res.status}`,
      };
    }

    if (ttlSec > 0 && parsed !== null) {
      setCache(cacheKey, parsed, ttlSec);
    }

    return { ok: true, status: res.status, data: parsed as T };
  } catch (err: any) {
    clearTimeout(timeout);
    return {
      ok: false,
      status: 0,
      data: null,
      error: err?.name === 'AbortError' ? 'Request timed out' : (err?.message || 'Network error'),
    };
  }
}

async function aniListGraphQL<T = any>(
  query: string,
  variables: Record<string, any>,
  opts: { ttlSec?: number; timeoutMs?: number; cacheKey?: string } = {}
): Promise<T | null> {
  const ttlSec = opts.ttlSec ?? 600;
  const cacheKey = opts.cacheKey || `al_gql:${JSON.stringify(variables)}:${query.slice(0, 48)}`;
  if (ttlSec > 0) {
    const cached = getCache<T>(cacheKey);
    if (cached !== null) return cached;
  }

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'AnOvA-Web/2.0',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10000),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    if (!json?.data) return null;
    if (ttlSec > 0) setCache(cacheKey, json.data, ttlSec);
    return json.data as T;
  } catch {
    return null;
  }
}

// Known slug / legacy Kryzox ID -> AniList & MAL pairs
const KNOWN_ID_MAP: Record<string, { anilistId: number; malId: number; title?: string }> = {
  // Legacy Kryzox numeric IDs (only verified non-colliding IDs)
  '1': { anilistId: 21, malId: 21, title: 'One Piece' },
  '6436': { anilistId: 16498, malId: 16498, title: 'Attack on Titan' },
  '15334': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  '11777': { anilistId: 113415, malId: 40748, title: 'JUJUTSU KAISEN' },
  '16262': { anilistId: 151807, malId: 52299, title: 'Solo Leveling' },
  '13508': { anilistId: 127720, malId: 44511, title: 'Chainsaw Man' },
  '16467': { anilistId: 154587, malId: 52991, title: "Frieren: Beyond Journey's End" },
  '238': { anilistId: 269, malId: 269, title: 'Bleach' },
  '8568': { anilistId: 97940, malId: 34572, title: 'Black Clover' },
  '8127': { anilistId: 21519, malId: 32281, title: 'Your Name.' },
  '15358': { anilistId: 140501, malId: 50594, title: 'Suzume' },
  '7678': { anilistId: 20954, malId: 28851, title: 'A Silent Voice' },
  '10832': { anilistId: 106286, malId: 38826, title: 'Weathering With You' },
  '19706': { anilistId: 97940, malId: 34572, title: 'Black Clover' },

  // Curated catalog string slugs
  'your-name': { anilistId: 21519, malId: 32281, title: 'Your Name.' },
  'suzume': { anilistId: 140501, malId: 50594, title: 'Suzume' },
  'weathering-with-you': { anilistId: 106286, malId: 38826, title: 'Weathering With You' },
  'a-silent-voice': { anilistId: 20954, malId: 28851, title: 'A Silent Voice' },
  'jujutsu-kaisen-0': { anilistId: 131573, malId: 48561, title: 'JUJUTSU KAISEN 0' },
  'mugen-train': { anilistId: 112151, malId: 40456, title: 'Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train' },
  'one-piece-film-red': { anilistId: 141902, malId: 50410, title: 'One Piece Film Red' },
  'dragon-ball-super-broly': { anilistId: 101302, malId: 36946, title: 'Dragon Ball Super: Broly' },
  'spirited-away': { anilistId: 199, malId: 199, title: 'Spirited Away' },
  'howls-moving-castle': { anilistId: 431, malId: 431, title: "Howl's Moving Castle" },
  'princess-mononoke': { anilistId: 164, malId: 164, title: 'Princess Mononoke' },
  'the-boy-and-the-heron': { anilistId: 153518, malId: 52211, title: 'The Boy and the Heron' },
  'i-want-to-eat-your-pancreas': { anilistId: 99750, malId: 36098, title: 'I Want to Eat Your Pancreas' },
  '5-centimeters-per-second': { anilistId: 1689, malId: 1689, title: '5 Centimeters per Second' },
  'the-garden-of-words': { anilistId: 16782, malId: 16782, title: 'The Garden of Words' },
  'one-piece': { anilistId: 21, malId: 21, title: 'One Piece' },
  'naruto': { anilistId: 20, malId: 20, title: 'Naruto' },
  'naruto-shippuden': { anilistId: 1735, malId: 1735, title: 'Naruto: Shippuden' },
  'attack-on-titan': { anilistId: 16498, malId: 16498, title: 'Attack on Titan' },
  'demon-slayer': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  'demon-slayer-kimetsu-no-yaiba': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  'kimetsu-no-yaiba': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  'jujutsu-kaisen': { anilistId: 113415, malId: 40748, title: 'JUJUTSU KAISEN' },
  'solo-leveling': { anilistId: 151807, malId: 52299, title: 'Solo Leveling' },
  'chainsaw-man': { anilistId: 127720, malId: 44511, title: 'Chainsaw Man' },
  'chainsaw-man-reze-arc': { anilistId: 172156, malId: 57555, title: 'Chainsaw Man: Reze Arc' },
  'frieren': { anilistId: 154587, malId: 52991, title: "Frieren: Beyond Journey's End" },
  'bleach': { anilistId: 269, malId: 269, title: 'Bleach' },
  'bleach-tybw': { anilistId: 116674, malId: 41467, title: 'Bleach: Thousand-Year Blood War' },
  'black-clover': { anilistId: 97940, malId: 34572, title: 'Black Clover' },
  'death-note': { anilistId: 1535, malId: 1535, title: 'Death Note' },
  'spy-x-family': { anilistId: 140960, malId: 50265, title: 'SPY x FAMILY' },
  'kaiju-no-8': { anilistId: 153288, malId: 52588, title: 'Kaiju No. 8' },
  'dandadan': { anilistId: 171018, malId: 57334, title: 'DAN DA DAN' },
  'blue-lock': { anilistId: 137822, malId: 49596, title: 'BLUELOCK' },
  'fullmetal-alchemist-brotherhood': { anilistId: 5114, malId: 5114, title: 'Fullmetal Alchemist: Brotherhood' },
  'hunter-x-hunter': { anilistId: 11061, malId: 11061, title: 'Hunter x Hunter (2011)' },
  'vinland-saga': { anilistId: 101348, malId: 37521, title: 'Vinland Saga' },
  'code-geass': { anilistId: 1575, malId: 1575, title: 'Code Geass: Lelouch of the Rebellion' },
  'tokyo-ghoul': { anilistId: 20605, malId: 22319, title: 'Tokyo Ghoul' },
  'cowboy-bebop': { anilistId: 1, malId: 1, title: 'Cowboy Bebop' },
  'steins-gate': { anilistId: 9253, malId: 9253, title: 'Steins;Gate' },
  'wind-breaker': { anilistId: 163270, malId: 54900, title: 'Wind Breaker' },
  'oshi-no-ko': { anilistId: 150672, malId: 52034, title: 'Oshi no Ko' },
  'kaguya-sama': { anilistId: 101921, malId: 37999, title: 'Kaguya-sama: Love Is War' },
  'konosuba': { anilistId: 21202, malId: 30831, title: "KonoSuba: God's Blessing on This Wonderful World!" },
  'horimiya': { anilistId: 124080, malId: 42897, title: 'Horimiya' },
  'bocchi-the-rock': { anilistId: 130003, malId: 47917, title: 'Bocchi the Rock!' },
  'another': { anilistId: 11111, malId: 11111, title: 'Another' },
  'parasyte': { anilistId: 20623, malId: 22535, title: 'Parasyte -the maxim-' },
  'monster': { anilistId: 19, malId: 19, title: 'Monster' },
  'cyberpunk-edgerunners': { anilistId: 120377, malId: 42310, title: 'Cyberpunk: Edgerunners' },
  'neon-genesis-evangelion': { anilistId: 30, malId: 30, title: 'Neon Genesis Evangelion' },
  're-zero': { anilistId: 21355, malId: 31240, title: 'Re:ZERO -Starting Life in Another World-' },
  'one-punch-man-season-3': { anilistId: 154388, malId: 52807, title: 'One Punch Man Season 3' },
  'my-hero-academia-final-season': { anilistId: 174070, malId: 59597, title: 'My Hero Academia: Final Season' },
  'jujutsu-kaisen-season-3': { anilistId: 172463, malId: 57658, title: 'Jujutsu Kaisen: Culling Game' },
  'my-hero-academia': { anilistId: 21459, malId: 31964, title: 'My Hero Academia' },
  'one-punch-man': { anilistId: 21087, malId: 30276, title: 'One-Punch Man' },
  'dragon-ball-z': { anilistId: 813, malId: 813, title: 'Dragon Ball Z' },
  'dragon-ball-super': { anilistId: 21175, malId: 30694, title: 'Dragon Ball Super' },
  'haikyu': { anilistId: 20464, malId: 20583, title: 'Haikyu!!' },
  'dr-stone': { anilistId: 105333, malId: 38691, title: 'Dr. STONE' },
  'overlord': { anilistId: 20832, malId: 29803, title: 'Overlord' },
  'that-time-i-got-reincarnated-as-a-slime': { anilistId: 101280, malId: 37430, title: 'That Time I Got Reincarnated as a Slime' },
  'mob-psycho-100': { anilistId: 21507, malId: 32182, title: 'Mob Psycho 100' },
  'sword-art-online': { anilistId: 11757, malId: 11757, title: 'Sword Art Online' },
  'fairy-tail': { anilistId: 6702, malId: 6702, title: 'Fairy Tail' },
};

function normalizeTitleTokens(s?: string | null): string[] {
  if (!s) return [];
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function titlesRoughlyMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return true;
  if (/^unknown$/i.test(a.trim()) || /^unknown$/i.test(b.trim())) return false;
  const ta = normalizeTitleTokens(a);
  const tb = normalizeTitleTokens(b);
  if (ta.length === 0 || tb.length === 0) return true;
  const setB = new Set(tb);
  const overlap = ta.filter((w) => setB.has(w)).length;
  return overlap > 0;
}

function isValidInfoPayload(d: any): boolean {
  if (!d) return false;
  const t = String(d.title || '').trim();
  if (!t || /^unknown$/i.test(t)) {
    return Boolean(d.malId && Object.keys(d.siteIds || {}).length > 0);
  }
  return true;
}

export interface ResolvedAnimeIds {
  anilistId: number | null;
  malId: number | null;
  title: string | null;
  episodeCount: number | null;
  siteIds: Record<string, string>;
}

const AL_MEDIA_FIELDS = `
  id
  idMal
  title {
    english
    romaji
    native
  }
  description(asHtml: false)
  coverImage {
    extraLarge
    large
  }
  bannerImage
  episodes
  duration
  status
  format
  season
  seasonYear
  averageScore
  genres
  studios(isMain: true) {
    nodes {
      name
    }
  }
`;

function mapAniListMediaToCard(m: any) {
  if (!m || !m.id) return null;
  const alId = Number(m.id);
  const malId = m.idMal ? Number(m.idMal) : undefined;
  const poster = m.coverImage?.extraLarge || m.coverImage?.large || '';
  const banner = m.bannerImage || poster;
  const title = m.title?.english || m.title?.romaji || m.title?.native || `Anime #${alId}`;
  const desc = typeof m.description === 'string'
    ? m.description.replace(/<[^>]+>/g, '').trim()
    : '';
  return {
    id: String(alId),
    al_id: alId,
    anilistId: alId,
    mal_id: malId,
    malId,
    title,
    romajiTitle: m.title?.romaji || undefined,
    japaneseTitle: m.title?.native || undefined,
    description: desc,
    poster,
    banner,
    episodes: m.episodes || undefined,
    rating: m.averageScore ? (Number(m.averageScore) / 10).toFixed(1) : undefined,
    format: m.format || 'TV',
    type: m.format === 'MOVIE' ? 'Movie' : (m.format || 'TV'),
    status: m.status || undefined,
    season: m.season && m.seasonYear ? `${m.season} ${m.seasonYear}` : undefined,
    duration: m.duration ? `${m.duration}m` : undefined,
    genres: Array.isArray(m.genres) ? m.genres : [],
    studio: m.studios?.nodes?.[0]?.name || undefined,
    subAvailable: true,
    dubAvailable: true,
    source: 'anivault',
  };
}

export async function resolveAnimeIdentifiers(params: {
  id?: string | number | null;
  title?: string | null;
  malId?: number | null;
  anilistId?: number | null;
}): Promise<ResolvedAnimeIds | null> {
  const rawId = params.id !== undefined && params.id !== null ? String(params.id).trim() : '';
  const titleHint = (params.title || '').trim();
  const explicitAl = params.anilistId && Number.isFinite(params.anilistId) && params.anilistId > 0 ? Number(params.anilistId) : null;
  const explicitMal = params.malId && Number.isFinite(params.malId) && params.malId > 0 ? Number(params.malId) : null;

  const cacheKey = `resolve_ids:${rawId}:${explicitAl || ''}:${explicitMal || ''}:${titleHint.toLowerCase()}`;
  const cached = getCache<ResolvedAnimeIds>(cacheKey);
  if (cached) return cached;

  // 1. Check explicit known slug/legacy map first
  const slugKey = rawId.toLowerCase();
  if (rawId && KNOWN_ID_MAP[slugKey]) {
    const known = KNOWN_ID_MAP[slugKey];
    const infoRes = await railwayFetchJson<any>(`/api/info?anilistId=${known.anilistId}`, { ttlSec: 1800 });
    if (infoRes.ok && isValidInfoPayload(infoRes.data)) {
      const resolved: ResolvedAnimeIds = {
        anilistId: infoRes.data.anilistId ?? known.anilistId,
        malId: infoRes.data.malId ?? known.malId,
        title: (infoRes.data.title && infoRes.data.title !== 'Unknown' ? infoRes.data.title : null) || known.title || titleHint || null,
        episodeCount: infoRes.data.episodeCount ?? null,
        siteIds: infoRes.data.siteIds || {},
      };
      setCache(cacheKey, resolved, 1800);
      return resolved;
    }
    const fallbackKnown: ResolvedAnimeIds = {
      anilistId: known.anilistId,
      malId: known.malId,
      title: known.title || titleHint || null,
      episodeCount: null,
      siteIds: {},
    };
    setCache(cacheKey, fallbackKnown, 600);
    return fallbackKnown;
  }

  // 2. If explicit anilistId or malId provided
  if (explicitAl || explicitMal) {
    const qs = explicitAl ? `anilistId=${explicitAl}` : `malId=${explicitMal}`;
    const infoRes = await railwayFetchJson<any>(`/api/info?${qs}`, { ttlSec: 1800 });
    if (infoRes.ok && isValidInfoPayload(infoRes.data)) {
      const resolved: ResolvedAnimeIds = {
        anilistId: infoRes.data.anilistId ?? explicitAl,
        malId: infoRes.data.malId ?? explicitMal,
        title: (infoRes.data.title && infoRes.data.title !== 'Unknown' ? infoRes.data.title : null) || titleHint || null,
        episodeCount: infoRes.data.episodeCount ?? null,
        siteIds: infoRes.data.siteIds || {},
      };
      setCache(cacheKey, resolved, 1800);
      return resolved;
    }
  }

  // 3. If rawId is numeric, try Railway /api/info as AniList ID first (rejecting empty/Unknown payloads), then MAL ID, then AniList GraphQL
  if (rawId && /^\d+$/.test(rawId)) {
    const numId = Number(rawId);
    const alTry = await railwayFetchJson<any>(`/api/info?anilistId=${numId}`, { ttlSec: 1800 });
    if (alTry.ok && isValidInfoPayload(alTry.data)) {
      if (!titleHint || titlesRoughlyMatch(titleHint, alTry.data.title)) {
        const resolved: ResolvedAnimeIds = {
          anilistId: alTry.data.anilistId ?? numId,
          malId: alTry.data.malId ?? null,
          title: (alTry.data.title && alTry.data.title !== 'Unknown' ? alTry.data.title : null) || titleHint || null,
          episodeCount: alTry.data.episodeCount ?? null,
          siteIds: alTry.data.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    // Try as MAL ID (e.g. Frieren MAL ID 52991 or recommendation links passing MAL IDs)
    const malTry = await railwayFetchJson<any>(`/api/info?malId=${numId}`, { ttlSec: 1800 });
    if (malTry.ok && isValidInfoPayload(malTry.data)) {
      const resolved: ResolvedAnimeIds = {
        anilistId: malTry.data.anilistId ?? null,
        malId: malTry.data.malId ?? numId,
        title: (malTry.data.title && malTry.data.title !== 'Unknown' ? malTry.data.title : null) || titleHint || null,
        episodeCount: malTry.data.episodeCount ?? null,
        siteIds: malTry.data.siteIds || {},
      };
      setCache(cacheKey, resolved, 1800);
      return resolved;
    }

    // Try Railway /api/anilist/id?malId=
    const alIdRes = await railwayFetchJson<any>(`/api/anilist/id?malId=${numId}`, { ttlSec: 1800 });
    if (alIdRes.ok && alIdRes.data?.anilistId) {
      const info2 = await railwayFetchJson<any>(`/api/info?anilistId=${alIdRes.data.anilistId}`, { ttlSec: 1800 });
      if (info2.ok && isValidInfoPayload(info2.data)) {
        const resolved: ResolvedAnimeIds = {
          anilistId: info2.data.anilistId ?? alIdRes.data.anilistId,
          malId: info2.data.malId ?? numId,
          title: (info2.data.title && info2.data.title !== 'Unknown' ? info2.data.title : null) || titleHint || null,
          episodeCount: info2.data.episodeCount ?? null,
          siteIds: info2.data.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    // Direct AniList GraphQL lookup (tries id first, then idMal)
    const gqlRes = await aniListGraphQL<any>(
      `query ($id: Int) {
        byAl: Media(id: $id, type: ANIME) { id idMal title { english romaji } episodes }
      }`,
      { id: numId },
      { ttlSec: 1800 }
    );
    if (gqlRes?.byAl?.id) {
      const m = gqlRes.byAl;
      const gTitle = m.title?.english || m.title?.romaji || titleHint || null;
      if (!titleHint || titlesRoughlyMatch(titleHint, gTitle)) {
        const resolved: ResolvedAnimeIds = {
          anilistId: m.id,
          malId: m.idMal || null,
          title: gTitle,
          episodeCount: m.episodes || null,
          siteIds: {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    const gqlMalRes = await aniListGraphQL<any>(
      `query ($idMal: Int) {
        byMal: Media(idMal: $idMal, type: ANIME) { id idMal title { english romaji } episodes }
      }`,
      { idMal: numId },
      { ttlSec: 1800 }
    );
    if (gqlMalRes?.byMal?.id) {
      const m = gqlMalRes.byMal;
      const resolved: ResolvedAnimeIds = {
        anilistId: m.id,
        malId: m.idMal || numId,
        title: m.title?.english || m.title?.romaji || titleHint || null,
        episodeCount: m.episodes || null,
        siteIds: {},
      };
      setCache(cacheKey, resolved, 1800);
      return resolved;
    }
  }

  // 4. Fallback: search Railway + AniList GraphQL by titleHint or cleaned slug
  const searchQuery =
    titleHint ||
    rawId
      .replace(/^(custom|yt-pl|single|movie-yt|toonstream|moviebox|anikoto)-/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();

  if (searchQuery && searchQuery.length >= 2 && !/^\d+$/.test(searchQuery)) {
    const searchRes = await railwayFetchJson<any>(
      `/api/search?q=${encodeURIComponent(searchQuery)}&limit=8`,
      { ttlSec: 900 }
    );
    const list: any[] = searchRes.ok && Array.isArray(searchRes.data?.results) ? searchRes.data.results : [];
    if (list.length > 0) {
      const qNorm = searchQuery.toLowerCase().replace(/[^a-z0-9]/g, '');
      const best =
        list.find((r) => String(r.title || '').toLowerCase().replace(/[^a-z0-9]/g, '') === qNorm) ||
        list.find((r) => titlesRoughlyMatch(searchQuery, r.title)) ||
        list[0];
      if (best && (best.id || best.malId)) {
        const infoQs = best.id ? `anilistId=${best.id}` : `malId=${best.malId}`;
        const infoRes = await railwayFetchJson<any>(`/api/info?${infoQs}`, { ttlSec: 1800 });
        const resolved: ResolvedAnimeIds = {
          anilistId: infoRes.data?.anilistId ?? best.id ?? null,
          malId: infoRes.data?.malId ?? best.malId ?? null,
          title: (infoRes.data?.title && infoRes.data.title !== 'Unknown' ? infoRes.data.title : null) || best.title || searchQuery,
          episodeCount: infoRes.data?.episodeCount ?? best.episodes ?? null,
          siteIds: infoRes.data?.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    const gqlSearch = await aniListGraphQL<any>(
      `query ($search: String) {
        Page(page: 1, perPage: 5) {
          media(search: $search, type: ANIME, sort: POPULARITY_DESC) {
            id idMal title { english romaji } episodes
          }
        }
      }`,
      { search: searchQuery },
      { ttlSec: 900 }
    );
    const mediaList: any[] = gqlSearch?.Page?.media || [];
    if (mediaList.length > 0) {
      const best = mediaList[0];
      const resolved: ResolvedAnimeIds = {
        anilistId: best.id,
        malId: best.idMal || null,
        title: best.title?.english || best.title?.romaji || searchQuery,
        episodeCount: best.episodes || null,
        siteIds: {},
      };
      setCache(cacheKey, resolved, 900);
      return resolved;
    }
  }

  return null;
}

export async function aniVaultGetHealth() {
  return railwayFetchJson<any>('/api/health', { timeoutMs: 6000, ttlSec: 30 });
}

export async function aniVaultSearch(q: string, limit: number = 20) {
  const clean = (q || '').trim();
  if (!clean) return [];

  const [res, gqlRes] = await Promise.all([
    railwayFetchJson<any>(
      `/api/search?q=${encodeURIComponent(clean)}&limit=${Math.min(50, Math.max(1, limit))}`,
      { ttlSec: 300, timeoutMs: 9000 }
    ),
    aniListGraphQL<any>(
      `query ($search: String, $perPage: Int) {
        Page(page: 1, perPage: $perPage) {
          media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
            ${AL_MEDIA_FIELDS}
          }
        }
      }`,
      { search: clean, perPage: Math.min(30, Math.max(1, limit)) },
      { ttlSec: 300, timeoutMs: 8000 }
    ),
  ]);

  const gqlCards: any[] = Array.isArray(gqlRes?.Page?.media)
    ? gqlRes.Page.media.map(mapAniListMediaToCard).filter(Boolean)
    : [];
  const gqlByAlId = new Map<number, any>(gqlCards.map((c) => [Number(c.al_id), c]));

  if (res.ok && Array.isArray(res.data?.results) && res.data.results.length > 0) {
    const railwayCards = res.data.results.map((r: any) => {
      const alId = r.id ? Number(r.id) : undefined;
      const malId = r.malId ? Number(r.malId) : undefined;
      const gqlMatch = alId ? gqlByAlId.get(alId) : undefined;
      return {
        id: String(alId || malId || ''),
        al_id: alId,
        anilistId: alId,
        mal_id: malId ?? gqlMatch?.malId,
        malId: malId ?? gqlMatch?.malId,
        title: gqlMatch?.title || r.title || 'Unknown Title',
        poster: gqlMatch?.poster || r.coverImage || '',
        banner: gqlMatch?.banner || r.bannerImage || r.coverImage || '',
        description: gqlMatch?.description || '',
        genres: gqlMatch?.genres || [],
        rating: gqlMatch?.rating || undefined,
        episodes: r.episodes || gqlMatch?.episodes || undefined,
        status: r.status || gqlMatch?.status || undefined,
        format: r.format || gqlMatch?.format || undefined,
        type: r.format === 'MOVIE' ? 'Movie' : (r.format || gqlMatch?.type || 'TV'),
        source: 'anivault',
      };
    });

    // Merge unique additional AniList matches at the tail
    const seenIds = new Set(railwayCards.map((c: any) => String(c.id)));
    for (const c of gqlCards) {
      if (!seenIds.has(String(c.id))) {
        seenIds.add(String(c.id));
        railwayCards.push(c);
      }
    }
    return railwayCards;
  }

  if (gqlCards.length > 0) {
    return gqlCards;
  }

  // Fallback to Railway MAL search
  const malRes = await railwayFetchJson<any>(
    `/api/mal/search?q=${encodeURIComponent(clean)}&limit=${Math.min(25, Math.max(1, limit))}`,
    { ttlSec: 300 }
  );
  if (malRes.ok && Array.isArray(malRes.data?.data)) {
    return malRes.data.data.map((m: any) => ({
      id: String(m.malId),
      mal_id: Number(m.malId),
      malId: Number(m.malId),
      title: m.title || 'Unknown Title',
      poster: m.image || '',
      banner: m.image || '',
      episodes: m.episodes || undefined,
      rating: m.score ? String(m.score) : undefined,
      type: m.type || 'TV',
      format: m.type || 'TV',
      source: 'anivault',
    }));
  }

  return [];
}

function extractAniListIdFromImageUrl(url?: string | null): number | null {
  if (!url) return null;
  const m = String(url).match(/\/(?:bx|banner\/)(\d+)(?:-|\/|\.)/i);
  if (m && m[1]) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

export async function aniVaultGetCatalogue() {
  const [seasonRes, bannersRes] = await Promise.all([
    railwayFetchJson<any>('/api/anilist/season', { ttlSec: 600 }),
    railwayFetchJson<any>('/api/anilist/top-banners?limit=200', { ttlSec: 1800 }),
  ]);

  const bannersMap: Record<string, string> = bannersRes.ok && bannersRes.data?.data ? bannersRes.data.data : {};
  const media: any[] = seasonRes.ok && Array.isArray(seasonRes.data?.media) ? seasonRes.data.media : [];

  const seasonalItems = media.map((m: any) => {
    const malId = m.idMal ? Number(m.idMal) : undefined;
    const extractedAlId =
      m.id ||
      extractAniListIdFromImageUrl(m.coverImage?.extraLarge || m.coverImage?.large) ||
      extractAniListIdFromImageUrl(m.bannerImage) ||
      undefined;
    const poster = m.coverImage?.extraLarge || m.coverImage?.large || '';
    const banner = (malId && bannersMap[String(malId)]) || m.bannerImage || poster;
    const title = m.title?.english || m.title?.romaji || 'Untitled Anime';
    return {
      id: String(extractedAlId || malId || ''),
      al_id: extractedAlId,
      anilistId: extractedAlId,
      mal_id: malId,
      malId: malId,
      title,
      romajiTitle: m.title?.romaji,
      description: m.description || '',
      poster,
      banner,
      genres: Array.isArray(m.genres) ? m.genres : [],
      episodes: m.episodes || undefined,
      rating: m.averageScore ? (Number(m.averageScore) / 10).toFixed(1) : undefined,
      format: m.format || 'TV',
      type: m.format === 'MOVIE' ? 'Movie' : (m.format || 'TV'),
      status: m.status || 'RELEASING',
      source: 'anivault',
    };
  }).filter((item: any) => Boolean(item.id));

  return {
    season: seasonRes.data?.season || null,
    seasonYear: seasonRes.data?.seasonYear || null,
    seasonal: seasonalItems,
    banners: bannersMap,
  };
}

// ==========================================
// ANILIST GRAPHQL BACKED CATALOGUES (Replaces dead api.emnexanime.site HTTP 530)
// ==========================================

export async function aniVaultGetTrending(page: number = 1, perPage: number = 24) {
  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, sort: TRENDING_DESC) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage },
    { ttlSec: 600 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetPopular(page: number = 1, perPage: number = 24) {
  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage },
    { ttlSec: 600 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetRecent(page: number = 1, perPage: number = 24) {
  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, status: RELEASING, sort: [UPDATED_AT_DESC, POPULARITY_DESC]) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage },
    { ttlSec: 300 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetSeasonal(season?: string, year?: number, page: number = 1) {
  const now = new Date();
  const month = now.getMonth() + 1;
  const computedSeason =
    season?.toUpperCase() ||
    (month <= 3 ? 'WINTER' : month <= 6 ? 'SPRING' : month <= 9 ? 'SUMMER' : 'FALL');
  const computedYear = year || now.getFullYear();

  const data = await aniListGraphQL<any>(
    `query ($page: Int, $season: MediaSeason, $year: Int) {
      Page(page: $page, perPage: 24) {
        media(type: ANIME, isAdult: false, season: $season, seasonYear: $year, sort: POPULARITY_DESC) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, season: computedSeason, year: computedYear },
    { ttlSec: 900 }
  );
  const items = (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
  if (items.length > 0) return items;
  const cat = await aniVaultGetCatalogue();
  return cat.seasonal || [];
}

export async function aniVaultGetGenre(genre: string, page: number = 1) {
  const clean = genre.trim();
  const isFormatMovie = /^movie/i.test(clean);
  const data = await aniListGraphQL<any>(
    isFormatMovie
      ? `query ($page: Int) {
          Page(page: $page, perPage: 24) {
            media(type: ANIME, isAdult: false, format: MOVIE, sort: POPULARITY_DESC) {
              ${AL_MEDIA_FIELDS}
            }
          }
        }`
      : `query ($page: Int, $genre: String) {
          Page(page: $page, perPage: 24) {
            media(type: ANIME, isAdult: false, genre: $genre, sort: POPULARITY_DESC) {
              ${AL_MEDIA_FIELDS}
            }
          }
        }`,
    isFormatMovie ? { page } : { page, genre: clean },
    { ttlSec: 600 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetGenres(): Promise<string[]> {
  const data = await aniListGraphQL<any>(
    `query { GenreCollection }`,
    {},
    { ttlSec: 86400, cacheKey: 'al_genre_collection' }
  );
  const list: string[] = Array.isArray(data?.GenreCollection)
    ? data.GenreCollection.filter((g: string) => g && g !== 'Hentai')
    : [];
  if (list.length > 0) return list;
  return [
    'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy',
    'Horror', 'Mecha', 'Music', 'Mystery', 'Psychological',
    'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
  ];
}

export async function aniVaultGetHome() {
  const cached = getCache<any>('anivault_home_payload');
  if (cached) return cached;

  const data = await aniListGraphQL<any>(
    `query {
      trending: Page(page: 1, perPage: 16) {
        media(type: ANIME, isAdult: false, sort: TRENDING_DESC) { ${AL_MEDIA_FIELDS} }
      }
      popular: Page(page: 1, perPage: 16) {
        media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ${AL_MEDIA_FIELDS} }
      }
      topAiring: Page(page: 1, perPage: 16) {
        media(type: ANIME, isAdult: false, status: RELEASING, sort: SCORE_DESC) { ${AL_MEDIA_FIELDS} }
      }
      latest: Page(page: 1, perPage: 16) {
        media(type: ANIME, isAdult: false, status: RELEASING, sort: UPDATED_AT_DESC) { ${AL_MEDIA_FIELDS} }
      }
      completed: Page(page: 1, perPage: 16) {
        media(type: ANIME, isAdult: false, status: FINISHED, sort: SCORE_DESC) { ${AL_MEDIA_FIELDS} }
      }
    }`,
    {},
    { ttlSec: 600, timeoutMs: 12000, cacheKey: 'al_home_query' }
  );

  const mapList = (arr: any[]) => (Array.isArray(arr) ? arr.map(mapAniListMediaToCard).filter(Boolean) : []);
  const trending = mapList(data?.trending?.media);
  const mostPopular = mapList(data?.popular?.media);
  const topAiringAll = mapList(data?.topAiring?.media);
  const latestEpisode = mapList(data?.latest?.media);
  const completedAnimes = mapList(data?.completed?.media);

  const payload = {
    spotlight: trending.slice(0, 6),
    trending,
    mostPopular,
    latestEpisode,
    completedAnimes,
    topAiring: { all: topAiringAll, dub: topAiringAll },
  };
  setCache('anivault_home_payload', payload, 600);
  return payload;
}

export async function aniVaultGetSchedule() {
  const nowSec = Math.floor(Date.now() / 1000);
  const endSec = nowSec + 7 * 86400;
  const data = await aniListGraphQL<any>(
    `query ($start: Int, $end: Int) {
      Page(page: 1, perPage: 40) {
        airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
          airingAt
          episode
          media {
            id
            idMal
            isAdult
            title { english romaji }
            coverImage { extraLarge large }
            format
          }
        }
      }
    }`,
    { start: nowSec, end: endSec },
    { ttlSec: 900 }
  );
  const schedules: any[] = data?.Page?.airingSchedules || [];
  return schedules
    .filter((s) => s?.media && !s.media.isAdult)
    .map((s) => ({
      id: String(s.media.id),
      al_id: s.media.id,
      mal_id: s.media.idMal,
      title: s.media.title?.english || s.media.title?.romaji || 'Anime',
      poster: s.media.coverImage?.extraLarge || s.media.coverImage?.large || '',
      episode: s.episode,
      airingAt: s.airingAt,
      time: new Date(s.airingAt * 1000).toISOString(),
      source: 'anivault',
    }));
}

export async function aniVaultGetAnimeSeasons(rawId: string) {
  const resolved = await resolveAnimeIdentifiers({ id: rawId });
  const alId = resolved?.anilistId;
  if (!alId) return [];
  const data = await aniListGraphQL<any>(
    `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        relations {
          edges {
            relationType
            node {
              id
              idMal
              title { english romaji }
              coverImage { extraLarge large }
              format
              episodes
              status
            }
          }
        }
      }
    }`,
    { id: alId },
    { ttlSec: 1800 }
  );
  const edges: any[] = data?.Media?.relations?.edges || [];
  const validRel = new Set(['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'PARENT', 'ALTERNATIVE']);
  return edges
    .filter((e) => validRel.has(e.relationType) && e.node?.id)
    .map((e) => ({
      id: String(e.node.id),
      al_id: e.node.id,
      mal_id: e.node.idMal,
      title: e.node.title?.english || e.node.title?.romaji || `Anime #${e.node.id}`,
      poster: e.node.coverImage?.extraLarge || e.node.coverImage?.large || '',
      format: e.node.format || 'TV',
      episodes: e.node.episodes || undefined,
      relation: e.relationType,
    }));
}

export async function aniVaultGetAnimeDetails(rawId: string, titleHint?: string) {
  const resolved = await resolveAnimeIdentifiers({ id: rawId, title: titleHint });
  if (!resolved || (!resolved.malId && !resolved.anilistId)) {
    return null;
  }

  const malId = resolved.malId;
  const alId = resolved.anilistId;

  const [animeRes, bannersRes, recRes, gqlDetails] = await Promise.all([
    malId ? railwayFetchJson<any>(`/api/anime?malId=${malId}`, { ttlSec: 900 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    railwayFetchJson<any>('/api/anilist/top-banners?limit=200', { ttlSec: 1800 }),
    malId ? railwayFetchJson<any>(`/api/mal/anime/${malId}/recommendations`, { ttlSec: 1800 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    alId
      ? aniListGraphQL<any>(
          `query ($id: Int) {
            Media(id: $id, type: ANIME) {
              ${AL_MEDIA_FIELDS}
              recommendations(page: 1, perPage: 12, sort: RATING_DESC) {
                nodes {
                  mediaRecommendation {
                    id
                    idMal
                    title { english romaji }
                    coverImage { extraLarge large }
                    format
                    episodes
                    averageScore
                  }
                }
              }
            }
          }`,
          { id: alId },
          { ttlSec: 1800 }
        )
      : Promise.resolve(null),
  ]);

  const d = animeRes.ok && animeRes.data?.data ? animeRes.data.data : null;
  const gqlMedia = gqlDetails?.Media || null;
  const bannersMap: Record<string, string> = bannersRes.ok && bannersRes.data?.data ? bannersRes.data.data : {};

  let alArtwork: any = null;
  if ((!d || !d.poster) && !gqlMedia?.coverImage && malId) {
    const alArtRes = await railwayFetchJson<any>(`/api/anilist/anime?malId=${malId}`, { ttlSec: 900 });
    if (alArtRes.ok) alArtwork = alArtRes.data;
  }

  const poster =
    gqlMedia?.coverImage?.extraLarge ||
    gqlMedia?.coverImage?.large ||
    d?.poster ||
    alArtwork?.poster ||
    '';
  const topBanner = malId ? bannersMap[String(malId)] : undefined;
  const banner = topBanner || gqlMedia?.bannerImage || d?.cover || alArtwork?.cover || poster;
  const gqlTitle = gqlMedia?.title?.english || gqlMedia?.title?.romaji;
  const displayTitle =
    d?.titleEnglish ||
    d?.title ||
    gqlTitle ||
    (resolved.title && resolved.title !== 'Unknown' ? resolved.title : null) ||
    titleHint ||
    `Anime #${rawId}`;

  // Prefer AniList recommendations (which have genuine AniList IDs) and merge MAL recs cleanly
  const gqlRecNodes: any[] = gqlMedia?.recommendations?.nodes || [];
  let recommendations: any[] = gqlRecNodes
    .map((n: any) => n?.mediaRecommendation)
    .filter((m: any) => m?.id)
    .slice(0, 12)
    .map((m: any) => ({
      id: String(m.id),
      al_id: m.id,
      anilistId: m.id,
      mal_id: m.idMal || undefined,
      malId: m.idMal || undefined,
      title: m.title?.english || m.title?.romaji || 'Recommended Anime',
      poster: m.coverImage?.extraLarge || m.coverImage?.large || '',
      banner: m.coverImage?.extraLarge || m.coverImage?.large || '',
      type: m.format === 'MOVIE' ? 'Movie' : (m.format || 'TV'),
      episodes: m.episodes || undefined,
      rating: m.averageScore ? (Number(m.averageScore) / 10).toFixed(1) : undefined,
      source: 'anivault',
    }));

  if (recommendations.length === 0 && recRes.ok && Array.isArray(recRes.data?.data)) {
    recommendations = recRes.data.data.slice(0, 12).map((r: any) => ({
      id: String(r.animeId),
      mal_id: Number(r.animeId),
      malId: Number(r.animeId),
      title: r.title,
      poster: r.image,
      banner: r.image,
      source: 'anivault',
    }));
  }

  const cleanDesc =
    d?.synopsis ||
    (typeof gqlMedia?.description === 'string' ? gqlMedia.description.replace(/<[^>]+>/g, '').trim() : '') ||
    '';

  return {
    id: String(alId || malId || rawId),
    al_id: alId || undefined,
    anilistId: alId || undefined,
    mal_id: malId || gqlMedia?.idMal || undefined,
    malId: malId || gqlMedia?.idMal || undefined,
    title: displayTitle,
    romajiTitle: d?.title || gqlMedia?.title?.romaji || undefined,
    japaneseTitle: d?.titleJapanese || gqlMedia?.title?.native || undefined,
    description: cleanDesc,
    poster,
    banner,
    logo: d?.logo || undefined,
    type: d?.type || (gqlMedia?.format === 'MOVIE' ? 'Movie' : gqlMedia?.format) || 'TV',
    format: d?.type || gqlMedia?.format || 'TV',
    episodes: d?.episodes || resolved.episodeCount || gqlMedia?.episodes || undefined,
    status: d?.status || gqlMedia?.status || undefined,
    released: d?.aired || undefined,
    season: d?.premiered || (gqlMedia?.season && gqlMedia?.seasonYear ? `${gqlMedia.season} ${gqlMedia.seasonYear}` : undefined),
    duration: d?.duration || (gqlMedia?.duration ? `${gqlMedia.duration}m` : undefined),
    rating: d?.score ? String(d.score) : (gqlMedia?.averageScore ? (Number(gqlMedia.averageScore) / 10).toFixed(1) : undefined),
    genres: Array.isArray(d?.genres) && d.genres.length > 0 ? d.genres : (Array.isArray(gqlMedia?.genres) ? gqlMedia.genres : []),
    studio: (Array.isArray(d?.studios) && d.studios[0]) || gqlMedia?.studios?.nodes?.[0]?.name || undefined,
    streamingPlatforms: Array.isArray(d?.streamingPlatforms) ? d.streamingPlatforms : [],
    siteIds: resolved.siteIds,
    recommendations,
    subAvailable: true,
    dubAvailable: true,
    source: 'anivault',
  };
}

export async function aniVaultGetEpisodes(rawId: string, titleHint?: string) {
  const resolved = await resolveAnimeIdentifiers({ id: rawId, title: titleHint });
  if (!resolved || (!resolved.malId && !resolved.anilistId)) {
    return [];
  }

  const idParam = resolved.anilistId ? `anilistId=${resolved.anilistId}` : `malId=${resolved.malId}`;
  const malId = resolved.malId;

  const [anikotoRes, megaplayRes, malEpRes, alEpRes] = await Promise.all([
    railwayFetchJson<any>(`/api/episodes?${idParam}&source=anikoto`, { ttlSec: 600, timeoutMs: 12000 }),
    railwayFetchJson<any>(`/api/episodes?${idParam}&source=megaplay`, { ttlSec: 600, timeoutMs: 10000 }),
    malId ? railwayFetchJson<any>(`/api/mal/anime/${malId}/episodes?page=1`, { ttlSec: 900, timeoutMs: 10000 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    malId ? railwayFetchJson<any>(`/api/anilist/episodes?malId=${malId}`, { ttlSec: 900, timeoutMs: 10000 }) : Promise.resolve({ ok: false, status: 404, data: null }),
  ]);

  const anikotoEps: any[] = anikotoRes.ok && Array.isArray(anikotoRes.data?.episodes) ? anikotoRes.data.episodes : [];
  const megaplayEps: any[] = megaplayRes.ok && Array.isArray(megaplayRes.data?.episodes) ? megaplayRes.data.episodes : [];
  const malEps: any[] = malEpRes.ok && Array.isArray(malEpRes.data?.data) ? malEpRes.data.data : [];
  const alEps: any[] = alEpRes.ok && Array.isArray(alEpRes.data?.episodes) ? alEpRes.data.episodes : [];

  const malByNum = new Map<number, any>();
  for (const m of malEps) {
    const num = Number(m.malId ?? m.episode ?? m.number);
    if (Number.isFinite(num) && num > 0) malByNum.set(num, m);
  }

  const alThumbByNum = new Map<number, { title?: string; thumbnail?: string }>();
  for (const a of alEps) {
    const match = String(a.title || '').match(/(?:Episode|Ep\.?)\s*(\d+)/i);
    if (match && match[1]) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > 0) {
        const cleanTitle = String(a.title).replace(/^Episode\s*\d+\s*[-–:]\s*/i, '').trim();
        alThumbByNum.set(num, { title: cleanTitle || a.title, thumbnail: a.thumbnail });
      }
    }
  }

  const baseList = anikotoEps.length > 0 ? anikotoEps : megaplayEps;
  if (baseList.length === 0 && malEps.length > 0) {
    return malEps.map((m: any, idx: number) => {
      const num = Number(m.malId || idx + 1);
      const alInfo = alThumbByNum.get(num);
      return {
        id: `${resolved.anilistId || malId}-ep-${num}`,
        number: num,
        episodeNumber: num,
        title: m.title || alInfo?.title || `Episode ${num}`,
        thumbnail: alInfo?.thumbnail || '',
        aired: m.aired || undefined,
        filler: Boolean(m.filler),
        recap: Boolean(m.recap),
      };
    });
  }

  return baseList.map((ep: any, idx: number) => {
    const num = Number(ep.num ?? ep.number ?? idx + 1);
    const malInfo = malByNum.get(num);
    const alInfo = alThumbByNum.get(num);
    return {
      id: ep.id || `${resolved.anilistId || malId}-ep-${num}`,
      number: num,
      episodeNumber: num,
      title: malInfo?.title || alInfo?.title || ep.title || `Episode ${num}`,
      thumbnail: alInfo?.thumbnail || '',
      aired: malInfo?.aired || undefined,
      filler: Boolean(malInfo?.filler),
      recap: Boolean(malInfo?.recap),
    };
  });
}

// Strict 3-language server model (SUB, ENGLISH DUB, HINDI DUB — NO MULTI-AUDIO)
export interface CategorizedServerItem {
  id: string;
  name: string;
  category: 'sub' | 'englishDub' | 'hindiDub';
  provider: string;
  railwaySource?: 'anikoto' | 'megaplay' | 'desidub' | 'zokoanime' | 'watchanimeworld';
  railwayServerName?: string;
  type: 'sub' | 'dub';
  lang: 'japanese' | 'english' | 'hindi';
  playbackType: 'hls' | 'iframe' | 'mp4';
  isAv?: boolean;
  status: 'active' | 'ready' | 'loading' | 'error';
  tag?: string;
}

function cleanAnikotoServerName(rawName: string): string {
  return String(rawName || 'Server')
    .replace(/\s*\((sub|dub)\)\s*/gi, '')
    .trim();
}

function isBrokenAnikotoServer(cleanName: string): boolean {
  const lower = cleanName.toLowerCase();
  // Kiwi Stream consistently returns HTTP 502 from Railway Anikoto strict extractor
  return lower.includes('kiwi');
}

export async function aniVaultGetCategorizedServers(params: {
  id?: string;
  title?: string;
  ep: number;
  type: 'sub' | 'dub';
  malId?: number;
  anilistId?: number;
}) {
  const ep = Math.max(1, Number(params.ep) || 1);
  const activeType: 'sub' | 'dub' = params.type === 'dub' ? 'dub' : 'sub';

  const resolved = await resolveAnimeIdentifiers({
    id: params.id,
    title: params.title,
    malId: params.malId,
    anilistId: params.anilistId,
  });

  const alId = resolved?.anilistId ?? params.anilistId ?? null;
  const malId = resolved?.malId ?? params.malId ?? null;
  const animeTitle = (resolved?.title && resolved.title !== 'Unknown' ? resolved.title : null) || params.title || 'Anime Stream';

  if (!alId && !malId) {
    return {
      animeTitle,
      anilistId: null,
      malId: null,
      episode: ep,
      activeType,
      hasSub: false,
      hasEnglishDub: false,
      hasDub: false,
      hasHindiDub: false,
      hindiStatus: 'Could not map anime to AniList or MAL ID for server lookup.',
      categories: { sub: [], englishDub: [], hindiDub: [] },
    };
  }

  const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;

  // Probe genuine SUB, ENGLISH DUB, and HINDI DUB providers in parallel (no Multi-Audio, no dead Emnex, no failing AnimeHeaven)
  const [
    anikotoSub,
    anikotoDub,
    megaplaySub,
    megaplayDub,
    zokoSub,
    zokoDub,
    desidubDub,
    wawSources,
  ] = await Promise.all([
    railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=sub&source=anikoto`, { ttlSec: 180, timeoutMs: 9000 }),
    railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=anikoto`, { ttlSec: 180, timeoutMs: 9000 }),
    railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=sub&source=megaplay`, { ttlSec: 180, timeoutMs: 8000 }),
    railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=megaplay`, { ttlSec: 180, timeoutMs: 8000 }),
    railwayFetchJson<any>(`/api/watch?${idParam}&ep=${ep}&type=sub&source=zokoanime`, { ttlSec: 300, timeoutMs: 6500 }),
    railwayFetchJson<any>(`/api/watch?${idParam}&ep=${ep}&type=dub&source=zokoanime`, { ttlSec: 300, timeoutMs: 6500 }),
    railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=desidub`, { ttlSec: 120, timeoutMs: 3500 }),
    Promise.race([
      getWatchAnimeWorldEpisodeSources(animeTitle, ep),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8500)),
    ]).catch(() => null),
  ]);

  const sub: CategorizedServerItem[] = [];
  const englishDub: CategorizedServerItem[] = [];
  const hindiDub: CategorizedServerItem[] = [];

  const wawTracks = wawSources?.audioTracks || [];
  const wawAbyss = wawSources?.abyssEmbeds || [];

  // ------------------ 1. SUB SERVERS (Japanese Audio + Subtitles) ------------------
  const mpSubList: any[] = megaplaySub.ok && Array.isArray(megaplaySub.data?.servers) ? megaplaySub.data.servers : [];
  if (mpSubList.length > 0) {
    sub.push({
      id: 'megaplay-sub',
      name: 'MegaPlay',
      category: 'sub',
      provider: 'megaplay',
      railwaySource: 'megaplay',
      railwayServerName: mpSubList[0].name || 'MegaPlay',
      type: 'sub',
      lang: 'japanese',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: 'HLS',
    });
  }

  if (zokoSub.ok && zokoSub.data?.m3u8) {
    sub.push({
      id: 'zokoanime-sub',
      name: 'ZokoAnime',
      category: 'sub',
      provider: 'zokoanime:japanese',
      railwaySource: 'zokoanime',
      railwayServerName: 'ZokoAnime',
      type: 'sub',
      lang: 'japanese',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: 'HLS',
    });
  }

  if (wawSources?.masterM3u8Url && wawTracks.some((t) => t.lang === 'japanese')) {
    sub.push({
      id: 'zephyrix-japanese',
      name: 'Zephyrix (Japanese)',
      category: 'sub',
      provider: 'zephyrix:japanese',
      railwaySource: 'watchanimeworld',
      railwayServerName: 'Zephyrix Japanese',
      type: 'sub',
      lang: 'japanese',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: '1080p HLS',
    });
  }

  const anikotoSubList: any[] = anikotoSub.ok && Array.isArray(anikotoSub.data?.servers) ? anikotoSub.data.servers : [];
  const seenSubNames = new Set<string>();
  for (const s of anikotoSubList) {
    const cleanName = cleanAnikotoServerName(s.name);
    if (!cleanName || isBrokenAnikotoServer(cleanName) || seenSubNames.has(cleanName.toLowerCase())) continue;
    seenSubNames.add(cleanName.toLowerCase());
    const idSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    sub.push({
      id: `anikoto-${idSlug}-sub`,
      name: cleanName,
      category: 'sub',
      provider: `anikoto:${cleanName}`,
      railwaySource: 'anikoto',
      railwayServerName: s.name,
      type: 'sub',
      lang: 'japanese',
      playbackType: 'hls',
      isAv: cleanName.toLowerCase() === 'hd-1' || cleanName.toLowerCase() === 'vidstream-2',
      status: 'ready',
      tag: 'AniVault',
    });
  }

  const abyssJpn = wawAbyss.find((a) => a.lang === 'japanese');
  if (abyssJpn) {
    sub.push({
      id: 'abyss-japanese',
      name: 'Abyss (Japanese)',
      category: 'sub',
      provider: 'abyss:japanese',
      railwaySource: 'watchanimeworld',
      railwayServerName: 'Abyss Japanese',
      type: 'sub',
      lang: 'japanese',
      playbackType: 'iframe',
      isAv: false,
      status: 'ready',
      tag: 'Embed',
    });
  }

  // ------------------ 2. ENGLISH DUB SERVERS ------------------
  const mpDubList: any[] = megaplayDub.ok && Array.isArray(megaplayDub.data?.servers) ? megaplayDub.data.servers : [];
  if (mpDubList.length > 0) {
    englishDub.push({
      id: 'megaplay-dub',
      name: 'MegaPlay',
      category: 'englishDub',
      provider: 'megaplay',
      railwaySource: 'megaplay',
      railwayServerName: mpDubList[0].name || 'MegaPlay',
      type: 'dub',
      lang: 'english',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: 'HLS',
    });
  }

  if (zokoDub.ok && zokoDub.data?.m3u8) {
    englishDub.push({
      id: 'zokoanime-dub',
      name: 'ZokoAnime',
      category: 'englishDub',
      provider: 'zokoanime:english',
      railwaySource: 'zokoanime',
      railwayServerName: 'ZokoAnime',
      type: 'dub',
      lang: 'english',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: 'HLS',
    });
  }

  if (wawSources?.masterM3u8Url && wawTracks.some((t) => t.lang === 'english')) {
    englishDub.push({
      id: 'zephyrix-english',
      name: 'Zephyrix (English)',
      category: 'englishDub',
      provider: 'zephyrix:english',
      railwaySource: 'watchanimeworld',
      railwayServerName: 'Zephyrix English',
      type: 'dub',
      lang: 'english',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: '1080p HLS',
    });
  }

  const anikotoDubList: any[] = anikotoDub.ok && Array.isArray(anikotoDub.data?.servers) ? anikotoDub.data.servers : [];
  const seenDubNames = new Set<string>();
  for (const s of anikotoDubList) {
    const cleanName = cleanAnikotoServerName(s.name);
    if (!cleanName || isBrokenAnikotoServer(cleanName) || seenDubNames.has(cleanName.toLowerCase())) continue;
    seenDubNames.add(cleanName.toLowerCase());
    const idSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    englishDub.push({
      id: `anikoto-${idSlug}-dub`,
      name: cleanName,
      category: 'englishDub',
      provider: `anikoto:${cleanName}`,
      railwaySource: 'anikoto',
      railwayServerName: s.name,
      type: 'dub',
      lang: 'english',
      playbackType: 'hls',
      isAv: cleanName.toLowerCase() === 'hd-1' || cleanName.toLowerCase() === 'vidstream-2',
      status: 'ready',
      tag: 'AniVault',
    });
  }

  const abyssEng = wawAbyss.find((a) => a.lang === 'english');
  if (abyssEng) {
    englishDub.push({
      id: 'abyss-english',
      name: 'Abyss (English)',
      category: 'englishDub',
      provider: 'abyss:english',
      railwaySource: 'watchanimeworld',
      railwayServerName: 'Abyss English',
      type: 'dub',
      lang: 'english',
      playbackType: 'iframe',
      isAv: false,
      status: 'ready',
      tag: 'Embed',
    });
  }

  // ------------------ 3. HINDI DUB SERVERS (Strict Hindi Only, Never Fake) ------------------
  if (wawSources?.masterM3u8Url && wawTracks.some((t) => t.lang === 'hindi')) {
    hindiDub.push({
      id: 'zephyrix-hindi',
      name: 'Hindi (Zephyrix)',
      category: 'hindiDub',
      provider: 'zephyrix:hindi',
      railwaySource: 'watchanimeworld',
      railwayServerName: 'Zephyrix Hindi',
      type: 'dub',
      lang: 'hindi',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: '1080p HLS',
    });
  }

  const abyssHindi = wawAbyss.find((a) => a.lang === 'hindi');
  if (abyssHindi) {
    hindiDub.push({
      id: 'abyss-hindi',
      name: 'Abyss (Hindi)',
      category: 'hindiDub',
      provider: 'abyss:hindi',
      railwaySource: 'watchanimeworld',
      railwayServerName: 'Abyss Hindi',
      type: 'dub',
      lang: 'hindi',
      playbackType: 'iframe',
      isAv: false,
      status: 'ready',
      tag: 'Embed',
    });
  }

  // Only include Railway DesiDub servers that are strictly Hindi (skip multi-regional or blocked 403/404)
  const desidubList: any[] = desidubDub.ok && Array.isArray(desidubDub.data?.servers) ? desidubDub.data.servers : [];
  for (const s of desidubList) {
    const sName = String(s.name || '').trim();
    if (!sName) continue;
    const lowerName = sName.toLowerCase();
    if (
      lowerName.includes('tamil') ||
      lowerName.includes('telugu') ||
      lowerName.includes('kannada') ||
      lowerName.includes('malayalam') ||
      lowerName.includes('bengali')
    ) {
      continue;
    }
    hindiDub.push({
      id: `desidub-${lowerName.replace(/[^a-z0-9]+/g, '-')}`,
      name: sName,
      category: 'hindiDub',
      provider: `desidub:${sName}`,
      railwaySource: 'desidub',
      railwayServerName: sName,
      type: 'dub',
      lang: 'hindi',
      playbackType: 'hls',
      isAv: true,
      status: 'ready',
      tag: 'DesiDub',
    });
  }

  let hindiStatus: string | null = null;
  if (hindiDub.length === 0) {
    const ddErr = desidubDub.error ? `DesiDub: ${desidubDub.error}` : 'DesiDub upstream unavailable';
    hindiStatus = `No verified Hindi Dub source available for Episode ${ep} (${ddErr}).`;
  }

  return {
    animeTitle,
    anilistId: alId,
    malId,
    episode: ep,
    activeType,
    hasSub: sub.length > 0,
    hasEnglishDub: englishDub.length > 0,
    hasDub: englishDub.length > 0 || hindiDub.length > 0,
    hasHindiDub: hindiDub.length > 0,
    hindiStatus,
    categories: {
      sub,
      englishDub,
      hindiDub,
    },
  };
}

export async function aniVaultResolveServerStream(params: {
  id?: string;
  serverId?: string;
  provider?: string;
  category?: string;
  lang?: string;
  title?: string;
  malId?: number;
  anilistId?: number;
  ep: number;
  type: 'sub' | 'dub';
}) {
  const ep = Math.max(1, Number(params.ep) || 1);
  const category = String(params.category || '').trim();

  // Enforce strict language matching based on category & lang
  const requestedLang = (params.lang || (category === 'hindiDub' ? 'hindi' : category === 'englishDub' ? 'english' : category === 'sub' ? 'japanese' : '')).toLowerCase();
  const type: 'sub' | 'dub' =
    category === 'sub' || requestedLang === 'japanese'
      ? 'sub'
      : (category === 'englishDub' || category === 'hindiDub' || requestedLang === 'hindi' || requestedLang === 'english' || params.type === 'dub'
          ? 'dub'
          : 'sub');

  const resolved = await resolveAnimeIdentifiers({
    id: params.id,
    title: params.title,
    malId: params.malId,
    anilistId: params.anilistId,
  });

  const alId = resolved?.anilistId ?? params.anilistId ?? null;
  const malId = resolved?.malId ?? params.malId ?? null;
  const animeTitle = (resolved?.title && resolved.title !== 'Unknown' ? resolved.title : null) || params.title || '';
  const rawServerId = String(params.serverId || '').trim().toLowerCase();
  let provRaw = String(params.provider || '').trim();

  if (!provRaw && rawServerId) {
    if (rawServerId.startsWith('zephyrix-')) {
      provRaw = `zephyrix:${rawServerId.slice(9)}`;
    } else if (rawServerId.startsWith('abyss-')) {
      provRaw = `abyss:${rawServerId.replace(/^abyss-/, '')}`;
    } else if (rawServerId.startsWith('zokoanime-')) {
      const suffix = rawServerId.slice(10);
      provRaw = suffix === 'dub' ? 'zokoanime:english' : suffix === 'sub' ? 'zokoanime:japanese' : `zokoanime:${suffix}`;
    } else if (rawServerId.startsWith('desidub')) {
      provRaw = 'desidub';
    } else if (rawServerId.startsWith('megaplay')) {
      provRaw = 'megaplay';
    } else if (rawServerId.startsWith('anikoto-')) {
      provRaw = `anikoto:${rawServerId.slice(8).replace(/-(sub|dub)$/, '')}`;
    }
  }

  // 1. Strict Hindi isolation — NEVER return SUB or English Dub under Hindi Dub
  if (category === 'hindiDub' || requestedLang === 'hindi' || provRaw === 'zephyrix:hindi' || provRaw === 'abyss:hindi' || provRaw.startsWith('desidub') || rawServerId.startsWith('desidub')) {
    if (provRaw.startsWith('abyss:')) {
      const waw = await getWatchAnimeWorldEpisodeSources(animeTitle, ep);
      const abyssMatch = waw?.abyssEmbeds.find((a) => a.lang === 'hindi');
      if (abyssMatch?.embedUrl) {
        return {
          streamUrl: abyssMatch.embedUrl,
          embedUrl: abyssMatch.embedUrl,
          playbackMode: 'iframe',
          serverName: 'Abyss (Hindi)',
          provider: 'abyss:hindi',
          subtitles: [],
          detectedLanguage: 'hindi',
        };
      }
      return {
        unavailable: true,
        error: `Abyss (Hindi) embed is unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
      };
    }

    if (provRaw.startsWith('zephyrix:')) {
      const waw = await getWatchAnimeWorldEpisodeSources(animeTitle, ep);
      if (waw?.masterM3u8Url && waw.audioTracks.some((t) => t.lang === 'hindi')) {
        return {
          streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', 'hindi'),
          m3u8: waw.masterM3u8Url,
          embedUrl: waw.zephyrixEmbedUrl,
          playbackMode: 'hls',
          serverName: 'Hindi (Zephyrix)',
          provider: 'zephyrix:hindi',
          subtitles: [],
          detectedLanguage: 'hindi',
        };
      }
      return {
        unavailable: true,
        error: `Hindi (Zephyrix) track is unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
      };
    }

    if (provRaw.startsWith('desidub') || rawServerId.startsWith('desidub')) {
      if (!alId && !malId) {
        return { unavailable: true, error: 'Could not resolve anime ID for DesiDub lookup.' };
      }
      const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;
      const serverName = provRaw.includes(':') ? provRaw.split(':').slice(1).join(':') : '';
      const srvParam = serverName ? `&server=${encodeURIComponent(serverName)}` : '';
      const watchRes = await railwayFetchJson<any>(
        `/api/watch?${idParam}&ep=${ep}&type=dub&source=desidub${srvParam}`,
        { timeoutMs: 8000 }
      );
      if (watchRes.ok && watchRes.data && (watchRes.data.hlsProxyUrl || watchRes.data.mp4ProxyUrl || watchRes.data.m3u8 || watchRes.data.embedUrl)) {
        const d = watchRes.data;
        const streamUrl = d.hlsProxyUrl || d.mp4ProxyUrl || d.streamUrl || d.m3u8 || d.embedUrl;
        return {
          streamUrl,
          m3u8: d.m3u8 || null,
          embedUrl: d.embedUrl || null,
          playbackMode: d.playbackMode || (d.hlsProxyUrl || d.m3u8 ? 'hls' : d.mp4ProxyUrl ? 'mp4' : 'iframe'),
          serverName: d.server || serverName || 'DesiDub',
          provider: `desidub:${d.server || serverName || 'Hindi'}`,
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          detectedLanguage: 'hindi',
        };
      }
      return {
        unavailable: true,
        error: watchRes.error || `DesiDub Hindi stream unavailable for Episode ${ep}.`,
      };
    }

    // Generic Hindi request fallback: try Zephyrix Hindi -> Abyss Hindi -> DesiDub
    const waw = await getWatchAnimeWorldEpisodeSources(animeTitle, ep);
    if (waw?.masterM3u8Url && waw.audioTracks.some((t) => t.lang === 'hindi')) {
      return {
        streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', 'hindi'),
        m3u8: waw.masterM3u8Url,
        embedUrl: waw.zephyrixEmbedUrl,
        playbackMode: 'hls',
        serverName: 'Hindi (Zephyrix)',
        provider: 'zephyrix:hindi',
        subtitles: [],
        detectedLanguage: 'hindi',
      };
    }
    const abyssMatch = waw?.abyssEmbeds.find((a) => a.lang === 'hindi');
    if (abyssMatch?.embedUrl) {
      return {
        streamUrl: abyssMatch.embedUrl,
        embedUrl: abyssMatch.embedUrl,
        playbackMode: 'iframe',
        serverName: 'Abyss (Hindi)',
        provider: 'abyss:hindi',
        subtitles: [],
        detectedLanguage: 'hindi',
      };
    }
    return {
      unavailable: true,
      error: `Hindi Dub is not available for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 2. WatchAnimeWorld Zephyrix 1080p HLS (Japanese SUB or English DUB)
  if (provRaw.startsWith('zephyrix:')) {
    const reqLang = (provRaw.split(':')[1] || (type === 'dub' ? 'english' : 'japanese')).toLowerCase();
    const waw = await getWatchAnimeWorldEpisodeSources(animeTitle, ep);
    if (waw?.masterM3u8Url && waw.audioTracks.some((t) => t.lang === reqLang)) {
      return {
        streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', reqLang),
        m3u8: waw.masterM3u8Url,
        embedUrl: waw.zephyrixEmbedUrl,
        playbackMode: 'hls',
        serverName: `Zephyrix (${reqLang.charAt(0).toUpperCase() + reqLang.slice(1)})`,
        provider: `zephyrix:${reqLang}`,
        subtitles: [],
        detectedLanguage: reqLang,
      };
    }
    return {
      unavailable: true,
      error: `Zephyrix (${reqLang}) stream unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 3. WatchAnimeWorld Abyss Embed (Japanese SUB or English DUB)
  if (provRaw.startsWith('abyss:')) {
    const reqLang = (provRaw.split(':')[1] || (type === 'dub' ? 'english' : 'japanese')).toLowerCase();
    const waw = await getWatchAnimeWorldEpisodeSources(animeTitle, ep);
    const match = waw?.abyssEmbeds.find((a) => a.lang === reqLang);
    if (match?.embedUrl) {
      return {
        streamUrl: match.embedUrl,
        embedUrl: match.embedUrl,
        playbackMode: 'iframe',
        serverName: `Abyss (${match.name})`,
        provider: `abyss:${reqLang}`,
        subtitles: [],
        detectedLanguage: match.lang,
      };
    }
    return {
      unavailable: true,
      error: `Abyss (${reqLang}) embed is unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 4. Railway ZokoAnime HLS (Japanese SUB or English DUB)
  if (provRaw === 'zokoanime' || provRaw.startsWith('zokoanime:')) {
    if (!alId && !malId) {
      return { unavailable: true, error: 'Could not map anime ID for ZokoAnime.' };
    }
    const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;
    const preferLang = type === 'dub' ? 'english' : 'japanese';
    const zokoRes = await railwayFetchJson<any>(
      `/api/watch?${idParam}&ep=${ep}&type=${type}&source=zokoanime`,
      { timeoutMs: 12000 }
    );
    if (zokoRes.ok && zokoRes.data && (zokoRes.data.hlsProxyUrl || zokoRes.data.m3u8)) {
      const d = zokoRes.data;
      const streamUrl = d.m3u8
        ? buildLocalHlsProxyUrl(d.m3u8, d.embedUrl || 'https://zokoanime.video/', preferLang)
        : (d.hlsProxyUrl || d.m3u8);
      return {
        streamUrl,
        m3u8: d.m3u8 || null,
        embedUrl: d.embedUrl || null,
        playbackMode: 'hls',
        serverName: 'ZokoAnime',
        provider: `zokoanime:${preferLang}`,
        subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
        intro: d.skip?.intro || d.intro || null,
        outro: d.skip?.outro || d.outro || null,
        detectedLanguage: preferLang,
      };
    }
    return {
      unavailable: true,
      error: zokoRes.error || `ZokoAnime (${type.toUpperCase()}) stream unavailable for Episode ${ep}.`,
    };
  }

  if (!alId && !malId) {
    return {
      unavailable: true,
      error: `Could not map "${animeTitle || params.id || 'anime'}" to AniList or MAL ID.`,
    };
  }

  const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;
  const isExplicitServerRequest = Boolean(params.serverId);

  let source: 'anikoto' | 'megaplay' = 'megaplay';
  let serverName = '';

  if (!provRaw || provRaw === 'megaplay') {
    source = 'megaplay';
  } else if (provRaw.startsWith('anikoto:')) {
    source = 'anikoto';
    serverName = provRaw.split(':').slice(1).join(':');
  } else {
    source = 'anikoto';
    serverName = provRaw;
  }

  const srvParam = serverName
    ? `&server=${encodeURIComponent(serverName)}${isExplicitServerRequest ? '&strict=1' : ''}`
    : '';
  const watchRes = await railwayFetchJson<any>(
    `/api/watch?${idParam}&ep=${ep}&type=${type}&source=${source}${srvParam}`,
    { timeoutMs: 14000 }
  );

  const preferLang = type === 'dub' ? 'english' : 'japanese';
  const formatResolvedHlsUrl = (d: any): string => {
    const rawHls = d.hlsProxyUrl
      ? (d.hlsProxyUrl.startsWith('http')
          ? d.hlsProxyUrl
          : `${getAniVaultBaseUrl()}${d.hlsProxyUrl.startsWith('/') ? '' : '/'}${d.hlsProxyUrl}`)
      : (d.m3u8 || '');
    if (rawHls && (d.playbackMode === 'hls' || d.hlsProxyUrl || d.m3u8) && d.playbackMode !== 'mp4' && d.playbackMode !== 'iframe') {
      return buildLocalHlsProxyUrl(rawHls, d.hlsProxyUrl ? '' : (d.embedUrl || ''), preferLang);
    }
    return d.mp4ProxyUrl || d.streamUrl || d.embedUrl || rawHls;
  };

  if (watchRes.ok && watchRes.data) {
    const d = watchRes.data;
    const rawCandidate = d.hlsProxyUrl || d.mp4ProxyUrl || d.streamUrl || d.m3u8 || d.embedUrl;
    if (rawCandidate) {
      const streamUrl = formatResolvedHlsUrl(d);
      return {
        streamUrl,
        m3u8: d.m3u8 || null,
        mp4: d.mp4ProxyUrl || d.mp4 || null,
        embedUrl: d.embedUrl || null,
        playbackMode: d.playbackMode || (d.hlsProxyUrl || d.m3u8 ? 'hls' : d.mp4ProxyUrl || d.mp4 ? 'mp4' : 'iframe'),
        serverName: d.server || serverName || source,
        provider: source === 'anikoto' && (d.server || serverName) ? `anikoto:${d.server || serverName}` : source,
        availableServers: d.availableServers || [],
        subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
        intro: d.intro || null,
        outro: d.outro || null,
        detectedLanguage: preferLang,
      };
    }
  }

  // Only perform automatic cross-source fallback if this was a generic auto-pick (NOT an explicit server button click!)
  if (!isExplicitServerRequest) {
    const fallbackSource = source === 'megaplay' ? 'anikoto' : 'megaplay';
    const fbRes = await railwayFetchJson<any>(
      `/api/watch?${idParam}&ep=${ep}&type=${type}&source=${fallbackSource}`,
      { timeoutMs: 12000 }
    );
    if (fbRes.ok && fbRes.data) {
      const d = fbRes.data;
      const rawCandidate = d.hlsProxyUrl || d.mp4ProxyUrl || d.streamUrl || d.m3u8 || d.embedUrl;
      if (rawCandidate) {
        const streamUrl = formatResolvedHlsUrl(d);
        return {
          streamUrl,
          m3u8: d.m3u8 || null,
          mp4: d.mp4ProxyUrl || d.mp4 || null,
          embedUrl: d.embedUrl || null,
          playbackMode: d.playbackMode || (d.hlsProxyUrl || d.m3u8 ? 'hls' : d.mp4ProxyUrl || d.mp4 ? 'mp4' : 'iframe'),
          serverName: d.server || fallbackSource,
          provider: fallbackSource === 'anikoto' && d.server ? `anikoto:${d.server}` : fallbackSource,
          availableServers: d.availableServers || [],
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          intro: d.intro || null,
          outro: d.outro || null,
          detectedLanguage: preferLang,
        };
      }
    }
  }

  return {
    unavailable: true,
    error: watchRes.error || `${serverName || source} (${type === 'dub' ? 'English Dub' : 'Sub'}) failed to resolve a stream for Episode ${ep}.`,
  };
}
