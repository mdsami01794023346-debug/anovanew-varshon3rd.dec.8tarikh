import type { Request } from 'express';
import { getMegaPlayStream } from './scrapers/megaplay.ts';
import { getZokoAnimeStream } from './providers/zokoanime.ts';
import { getAnikotoEpisodes, getAnikotoServers, getAnikotoEmbedUrl } from './scrapers/anikoto.ts';
import { getDesidubEpisodes, getDesidubServers, getDesidubStream, findDesidubSlug } from './scrapers/desidub.ts';
import { getSiteIds, searchAnilist } from './utils/mapper.ts';
import { proxiedHlsUrl, proxiedSubtitleUrl } from './routes.ts';
import { emnexResolveStream } from '../emnexAnimeService.ts';

// Known Anime titles that commonly have Hindi / Regional dubs in South Asia
const HINDI_DUBBED_ANIME_KEYWORDS = [
  'naruto', 'dragon ball', 'jujutsu', 'demon slayer', 'chainsaw', 'hero academia',
  'bleach', 'death note', 'punch man', 'spy x family', 'attack on titan', 'shingeki',
  'solo leveling', 'blue lock', 'black clover', 'boruto', 'pokemon', 'pokémon',
  'beyblade', 'shinchan', 'shin-chan', 'doraemon', 'detective conan', 'haikyu',
  'tokyo revengers', 'overlord', 'slime', 'kaiju', 'dandadan', 'wind breaker',
  'mashle', 'hell\'s paradise', 'jigokuraku', 'vinland', 'classroom of the elite',
  'suzume', 'your name', 'spirited away', 'one piece', 'hunter x hunter', 'frieren'
];

export function isHindiDubAvailableForTitle(title: string): boolean {
  if (!title) return false;
  const clean = title.toLowerCase();
  return HINDI_DUBBED_ANIME_KEYWORDS.some(kw => clean.includes(kw));
}

export interface CategorizedServerItem {
  id: string;
  name: string;
  category: 'hls' | 'hindiDub' | 'multiDub' | 'embed';
  provider: string;
  type: 'sub' | 'dub' | 'all';
  lang?: string;
  isAv?: boolean;
  status: 'active' | 'ready' | 'loading' | 'error';
  tag?: string;
}

export interface CategorizedServersResponse {
  animeTitle: string;
  episode: number;
  activeType: 'sub' | 'dub';
  hasHindiDub: boolean;
  hasMultiDub: boolean;
  categories: {
    hls: CategorizedServerItem[];
    hindiDub: CategorizedServerItem[];
    multiDub: CategorizedServerItem[];
    embed: CategorizedServerItem[];
  };
}

export function buildCategorizedServers(
  title: string,
  episode: number,
  activeType: 'sub' | 'dub' = 'dub'
): CategorizedServersResponse {
  const hasHindi = isHindiDubAvailableForTitle(title);

  // HLS category servers matching reference layout (IMG_1304)
  const hls: CategorizedServerItem[] = [
    { id: 'hls-english-av', name: 'English', category: 'hls', provider: 'anivault-hls', type: 'dub', lang: 'english', isAv: true, status: 'ready' },
    { id: 'hls-megaplay', name: 'MegaPlay', category: 'hls', provider: 'megaplay', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-zokoanime', name: 'ZokoAnime', category: 'hls', provider: 'zokoanime', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-hd1', name: 'Hd-1', category: 'hls', provider: 'hd-1', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-vidstream2', name: 'Vidstream-2', category: 'hls', provider: 'vidstream-2', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-hd2', name: 'Hd-2', category: 'hls', provider: 'hd-2', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-vidplay', name: 'Vidplay', category: 'hls', provider: 'vidplay', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-byfms', name: 'BYFMS', category: 'hls', provider: 'byfms', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-english-zone', name: 'English (Zone)', category: 'hls', provider: 'zone', type: 'dub', lang: 'english', isAv: false, status: 'ready' },
    { id: 'hls-english', name: 'English', category: 'hls', provider: 'english-alt', type: 'dub', lang: 'english', isAv: false, status: 'ready' },
    { id: 'hls-moon', name: 'Moon', category: 'hls', provider: 'moon', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-omega', name: 'Omega', category: 'hls', provider: 'omega', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-nova', name: 'Nova', category: 'hls', provider: 'nova', type: activeType, isAv: false, status: 'ready' },
    { id: 'hls-turbo', name: 'Turbo', category: 'hls', provider: 'turbo', type: activeType, isAv: false, status: 'ready' },
  ];

  // Hindi Dub category servers (DesiDub Anime integration)
  const hindiDub: CategorizedServerItem[] = [
    { id: 'hindi-av', name: 'Hindi', category: 'hindiDub', provider: 'anivault-hindi', type: 'dub', lang: 'hindi', isAv: true, status: 'ready' },
    { id: 'hindi-direct', name: 'Hindi', category: 'hindiDub', provider: 'desidub', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-abyss', name: 'Abyss', category: 'hindiDub', provider: 'abyss', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-vmoly', name: 'VMoly', category: 'hindiDub', provider: 'vidmoly', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-mirror', name: 'Mirror', category: 'hindiDub', provider: 'mirror', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-ruby', name: 'Ruby', category: 'hindiDub', provider: 'ruby', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-vmoly-muse', name: 'VMoly (Muse)', category: 'hindiDub', provider: 'vidmoly-muse', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-mirror-muse', name: 'Mirror (Muse)', category: 'hindiDub', provider: 'mirror-muse', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-abyss-muse', name: 'Abyss (Muse)', category: 'hindiDub', provider: 'abyss-muse', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-filemoon', name: 'FileMoon', category: 'hindiDub', provider: 'filemoon', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
    { id: 'hindi-playerx', name: 'PlayerX', category: 'hindiDub', provider: 'playerx', type: 'dub', lang: 'hindi', isAv: false, status: 'ready' },
  ];

  // Multi Dub regional category servers (Tamil / Telugu)
  const multiDub: CategorizedServerItem[] = [
    { id: 'multi-tamil-av', name: 'Tamil', category: 'multiDub', provider: 'anivault-tamil', type: 'dub', lang: 'tamil', isAv: true, status: 'ready' },
    { id: 'multi-telugu-av', name: 'Telugu', category: 'multiDub', provider: 'anivault-telugu', type: 'dub', lang: 'telugu', isAv: true, status: 'ready' },
  ];

  // Fallback Embed category
  const embed: CategorizedServerItem[] = [
    { id: 'embed-primary', name: 'Main Embed', category: 'embed', provider: 'embed-1', type: activeType, isAv: false, status: 'ready' },
    { id: 'embed-backup', name: 'Backup Embed', category: 'embed', provider: 'embed-2', type: activeType, isAv: false, status: 'ready' },
  ];

  return {
    animeTitle: title,
    episode,
    activeType,
    hasHindiDub: hasHindi,
    hasMultiDub: hasHindi,
    categories: {
      hls,
      hindiDub,
      multiDub,
      embed,
    },
  };
}

async function resolveAnimeIdentifiers(title: string, malId?: number, anilistId?: number): Promise<{ alId: number | null; malId: number | null }> {
  let al = anilistId && Number.isFinite(anilistId) && anilistId > 0 ? anilistId : null;
  let mal = malId && Number.isFinite(malId) && malId > 0 ? malId : null;

  if ((!al || !mal) && title) {
    try {
      const results = await searchAnilist(title);
      if (results && results.length > 0) {
        if (!al && results[0].id) al = Number(results[0].id);
        if (!mal && results[0].malId) mal = Number(results[0].malId);
      }
    } catch {
      // Ignore search failure
    }
  }

  return { alId: al, malId: mal };
}

export async function resolveCategorizedStream(
  req: Request,
  params: {
    serverId: string;
    provider: string;
    category: string;
    lang?: string;
    title: string;
    malId?: number;
    anilistId?: number;
    ep: number;
    type: 'sub' | 'dub';
  }
) {
  const { provider, category, lang, title, ep, type } = params;
  const provLower = (provider || '').toLowerCase();

  // 1. DesiDub Hindi / Multi-Audio Stream Resolution (Strict language isolation)
  if (category === 'hindiDub' || category === 'multiDub' || lang === 'hindi' || lang === 'tamil' || lang === 'telugu') {
    try {
      const slug = await findDesidubSlug(title);
      if (slug) {
        const episodes = await getDesidubEpisodes(slug);
        const targetEp = episodes.find(e => Math.round(e.num) === ep);
        if (targetEp) {
          const servers = await getDesidubServers(targetEp.id);
          if (servers.length > 0) {
            const matchKey = provLower
              .replace('anivault-', '')
              .replace('vidmoly', 'vmoly')
              .replace('-muse', '');
            let chosen =
              servers.find(s => s.name.toLowerCase().includes(matchKey)) ||
              (lang === 'tamil' ? servers.find(s => s.name.toLowerCase().includes('tamil')) : undefined) ||
              (lang === 'telugu' ? servers.find(s => s.name.toLowerCase().includes('telugu')) : undefined) ||
              servers[0];

            if (chosen) {
              const stream = await getDesidubStream(chosen.sourceId);
              if (stream && (stream.m3u8 || stream.mp4 || stream.embedUrl)) {
                const isHls = Boolean(stream.m3u8);
                return {
                  streamUrl: isHls ? proxiedHlsUrl(req, stream.m3u8!, stream.referer) : (stream.embedUrl || stream.mp4),
                  m3u8: stream.m3u8 || null,
                  embedUrl: stream.embedUrl,
                  playbackMode: isHls ? 'hls' : stream.mp4 ? 'mp4' : 'iframe',
                  serverName: chosen.name || `DesiDub (${lang || 'Hindi'})`,
                  provider: 'desidub',
                  subtitles: (stream.subtitles || []).map(s => ({ ...s, url: proxiedSubtitleUrl(req, s.url, stream.referer) })),
                  detectedLanguage: lang || 'hindi',
                };
              }
            }
          }
        }
      }
    } catch (err: any) {
      console.warn(`[CategorizedStreams] DesiDub resolution warning:`, err?.message);
    }

    // Never silently fall back to English/Japanese when user explicitly requested Hindi/Tamil/Telugu
    return {
      unavailable: true,
      error: `${lang ? lang.charAt(0).toUpperCase() + lang.slice(1) : 'Hindi'} dub stream for "${title}" Episode ${ep} is currently unavailable or protected upstream. Please select an HLS server.`,
    };
  }

  // Resolve real AniList / MAL IDs from title if needed
  const { alId, malId } = await resolveAnimeIdentifiers(title, params.malId, params.anilistId);

  // 2. ZokoAnime direct HLS
  if (provLower === 'zokoanime' && (alId || malId)) {
    try {
      const id = alId ? String(alId) : String(malId);
      const idType = alId ? 'anilist' : 'mal';
      const stream = await getZokoAnimeStream(`${idType}::${id}::${ep}::${type}`);
      if (stream && stream.m3u8) {
        return {
          streamUrl: proxiedHlsUrl(req, stream.m3u8, stream.embedUrl),
          m3u8: stream.m3u8,
          playbackMode: 'hls',
          subtitles: (stream.subtitles || []).map(s => ({ ...s, url: proxiedSubtitleUrl(req, s.src, stream.embedUrl) })),
          serverName: 'ZokoAnime',
          provider: 'zokoanime',
          skip: stream.skip,
        };
      }
    } catch (err: any) {
      console.warn(`[CategorizedStreams] ZokoAnime failed:`, err?.message);
    }
  }

  // 3. MegaPlay direct HLS
  if (provLower === 'megaplay' && (malId || alId)) {
    try {
      const stream = await getMegaPlayStream(malId, alId, ep, type);
      if (stream && stream.m3u8) {
        return {
          streamUrl: proxiedHlsUrl(req, stream.m3u8, stream.referer),
          m3u8: stream.m3u8,
          playbackMode: 'hls',
          subtitles: (stream.subtitles || []).map((s: any) => ({ ...s, url: proxiedSubtitleUrl(req, s.url, stream.referer) })),
          serverName: 'MegaPlay',
          provider: 'megaplay',
        };
      }
    } catch (err: any) {
      console.warn(`[CategorizedStreams] MegaPlay failed:`, err?.message);
    }
  }

  // 4. Anikoto Direct Scraper (HD-1, HD-2, Vidstream-2, Vidplay, Kiwi, etc.)
  if (alId) {
    try {
      const siteIds = await getSiteIds(alId, 'anikoto');
      const slug = siteIds?.siteIds?.anikoto;
      if (slug) {
        const eps = await getAnikotoEpisodes(slug);
        const epObj = eps.find(e => Math.round(e.num) === ep);
        if (epObj) {
          const allServers = await getAnikotoServers(epObj.id);
          const matchingType = allServers.filter(s => s.type === type);
          const pool = matchingType.length > 0 ? matchingType : allServers;

          // Match requested server name first, then fall back through candidates
          const sorted = [...pool].sort((a, b) => {
            const aMatch = a.name.toLowerCase().includes(provLower) ? -1 : 1;
            const bMatch = b.name.toLowerCase().includes(provLower) ? -1 : 1;
            return aMatch - bMatch;
          });

          for (const candidate of sorted) {
            const resolved = await getAnikotoEmbedUrl(candidate.sourceId).catch(() => null);
            if (resolved && (resolved.m3u8 || resolved.embedUrl)) {
              const isHls = Boolean(resolved.m3u8);
              return {
                streamUrl: isHls ? proxiedHlsUrl(req, resolved.m3u8!, resolved.referer) : resolved.embedUrl,
                m3u8: resolved.m3u8 || null,
                embedUrl: resolved.embedUrl,
                playbackMode: isHls ? 'hls' : 'iframe',
                serverName: candidate.name || provider,
                provider: 'anikoto',
                subtitles: (resolved.subtitles || []).map((s: any) => ({
                  ...s,
                  url: proxiedSubtitleUrl(req, s.url, resolved.referer),
                })),
              };
            }
          }
        }
      }
    } catch (err: any) {
      console.warn(`[CategorizedStreams] Anikoto failed:`, err?.message);
    }
  }

  // 5. Primary High-Speed HLS Stream via EmnexAnime API
  try {
    const stream = await emnexResolveStream({
      id: String(alId || malId || title),
      episode: ep,
      type,
      provider: provLower.includes('hd-2') || provLower.includes('hd2') ? 'HD-2' : 'HD-1',
    });
    if (stream && stream.hls) {
      return {
        streamUrl: `/api/sdk/proxy?url=${encodeURIComponent(stream.hls)}`,
        m3u8: stream.hls,
        playbackMode: 'hls',
        serverName: stream.provider || provider || 'HLS Primary',
        provider: 'emnex',
        subtitles: (stream.subtitles || []).map((s: any) => ({
          ...s,
          url: s.url?.startsWith('http') ? `/api/sdk/proxy?url=${encodeURIComponent(s.url)}` : s.url,
        })),
        intro: stream.intro,
        outro: stream.outro,
      };
    }
  } catch (err: any) {
    console.warn(`[CategorizedStreams] Emnex HLS resolver notice:`, err?.message);
  }

  // 6. Ultimate fallback: MegaPlay or ZokoAnime for HLS
  if (malId || alId) {
    try {
      const fallback = await getMegaPlayStream(malId, alId, ep, type);
      if (fallback && fallback.m3u8) {
        return {
          streamUrl: proxiedHlsUrl(req, fallback.m3u8, fallback.referer),
          m3u8: fallback.m3u8,
          playbackMode: 'hls',
          serverName: 'MegaPlay Fallback',
          provider: 'megaplay',
          subtitles: (fallback.subtitles || []).map((s: any) => ({ ...s, url: proxiedSubtitleUrl(req, s.url, fallback.referer) })),
        };
      }
    } catch {
      // Ignore
    }
  }

  return null;
}
