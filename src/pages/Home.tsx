// @ts-nocheck
import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Anime } from '../types';
import { COMPREHENSIVE_ANIME_CATALOG } from '../data/animeDatabase';
import { HeroBanner } from '../components/HeroBanner';
import { AnimeCard } from '../components/AnimeCard';
import { Top10Ranked } from '../components/Top10Ranked';
import { api, brokenAnimesSet, sanitizePosterUrl, hasCategory, matchGenre, parseAnimeGenres } from '../lib/api';
import { useAppStore } from '../store';
import { Play, RotateCcw, ChevronLeft, ChevronRight, ArrowRight, Search as SearchIcon, X, Sparkles, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { HeroBannerSkeleton } from '../components/Skeletons';

const ALPHABET_LIST = ['#', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'];

const mapAnime = (a: any): Anime => {
  if (!a) return a;
  const title = a.titles?.english || a.titles?.romaji || a.title || 'Anime Series';
  const id = String(a.id || '');
  const poster = sanitizePosterUrl(a.images?.poster || a.poster, title, id);
  const banner = a.images?.banner || a.banner || a.images?.poster || a.poster || poster;
  return {
    ...a,
    id,
    poster,
    banner,
    title
  };
};

const isBrokenAnime = (anime: any): boolean => {
  if (!anime) return true;
  const idStr = String(anime.id || '');
  if (String(anime.title || '').startsWith('Image ')) {
    return true;
  }
  if (idStr === 'yt-pl-PLxSscENEp7JgVHy1m2-yD5jbgOGDyqSLc' || idStr.includes('PLxSscENEp7JgVHy1m2-yD5jbgOGDyqSLc') || brokenAnimesSet.has(idStr)) {
    return true;
  }
  if (!anime.title || anime.title === 'Unknown Title') {
    return true;
  }
  return false;
};

// Check if anime is strictly a cartoon
const CARTOON_KEYWORDS = [
  'ben 10', 'ben10', 'transformers', 'the loud house', 'loud house', 'avatar: the last airbender',
  'avatar the last airbender', 'the legend of korra', 'legend of korra', 'korra', 'teen titans',
  'generator rex', 'gravity falls', 'adventure time', 'regular show', 'phineas and ferb',
  'rick and morty', 'doraemon', 'shin-chan', 'shin chan', 'shinchan', 'ninja hattori', 'oggy',
  'tom and jerry', 'courage the cowardly dog', 'chhota bheem', 'motu patlu', 'roll no 21',
  'dexter', 'powerpuff girls', 'johnny bravo', 'samurai jack', 'spongebob', 'sponge bob',
  'scooby-doo', 'scooby doo', 'we bare bears', 'gumball', 'arcane', 'invincible',
  'batman', 'spider-man', 'spiderman', 'superman', 'justice league', 'x-men'
];

const isCartoonItem = (a: any): boolean => {
  if (!a) return false;
  if (a.isCartoon === true || a.type === 'Cartoon' || a.format === 'CARTOON') return true;
  if (a.categories && (a.categories.cartoon === true || a.categories.cartoons === true || a.categories['just-in-cartoons'] === true)) return true;
  if (Array.isArray(a.genres) && a.genres.some((g: string) => {
    const s = String(g).toLowerCase();
    return s.includes('cartoon') || s.includes('western animation');
  })) return true;
  const title = (a.title || a.name || '').toLowerCase();
  const idStr = (String(a.id || '')).toLowerCase();
  return CARTOON_KEYWORDS.some(kw => title.includes(kw) || idStr.includes(kw.replace(/\s+/g, '-')) || idStr.includes(kw.replace(/\s+/g, '')));
};

// Check if anime is an actual movie
const isStrictMovie = (a: any): boolean => {
  if (!a) return false;
  const typeStr = String(a.type || a.format || '').toLowerCase();
  if (typeStr === 'movie' || typeStr === 'film') return true;
  if (a.categories?.movies === true || a.categories?.movie === true) return true;
  if (Array.isArray(a.genres) && a.genres.some((g: string) => String(g).toLowerCase() === 'movie' || String(g).toLowerCase() === 'film')) return true;
  return false;
};

// Canonical key generator for strict deduplication
const getAnimeCanonicalKey = (a: any): string => {
  if (!a) return '';
  const rawTitle = String(a.title || a.name || '').trim();
  const seasonMatch = rawTitle.match(/(?:season|s)\s*(\d+)/i);
  const seasonPart = seasonMatch ? `_s${seasonMatch[1]}` : '';
  const cleanTitle = rawTitle
    .toLowerCase()
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\bthe\s+movie\b/gi, '')
    .replace(/\bmovie\b/gi, '')
    .replace(/season\s*\d+|s\d+/gi, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
  const idKey = String(a.id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return cleanTitle && cleanTitle.length >= 3 ? `${cleanTitle}${seasonPart}` : idKey;
};

// Strictly deduplicate any anime array by unique ID and canonical title key
const deduplicateAnimes = (list: any[]): Anime[] => {
  if (!Array.isArray(list)) return [];
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const result: Anime[] = [];
  for (const raw of list) {
    if (!raw) continue;
    const a = mapAnime(raw);
    if (!a || !a.id || isBrokenAnime(a)) continue;
    const normId = String(a.id).trim().toLowerCase();
    const titleKey = getAnimeCanonicalKey(a);

    if (seenIds.has(normId)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;

    seenIds.add(normId);
    if (titleKey) seenTitles.add(titleKey);
    result.push(a);
  }
  return result;
};

interface DynamicSectionData {
  id: string;
  title: string;
  link: string;
  items: Anime[];
  displayOrder?: number;
}

interface HomeSectionRowProps {
  id: string;
  title: string;
  link: string;
  items: Anime[];
  loading?: boolean;
}

function HomeSectionRow({ id, title, link, items, loading = false }: HomeSectionRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(true);

  const handleScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setShowLeftArrow(scrollLeft > 10);
      setShowRightArrow(scrollLeft < scrollWidth - clientWidth - 10);
    }
  };

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const { scrollLeft, clientWidth } = scrollRef.current;
      const amount = clientWidth * 0.75;
      scrollRef.current.scrollTo({
        left: direction === 'left' ? scrollLeft - amount : scrollLeft + amount,
        behavior: 'smooth'
      });
    }
  };

  if (!loading && (!items || items.length === 0)) {
    return null;
  }

  return (
    <div id={`sec-${id}`} className="py-4 border-b border-blue-500/15 relative group">
      {/* Section Header */}
      <div className="flex items-center justify-between mb-3 px-1">
        <h2 className="text-base sm:text-lg font-bold text-white tracking-tight flex items-center gap-2">
          {title}
        </h2>
        <Link 
          to={link}
          className="text-xs text-[#00d2ff] hover:text-white font-semibold uppercase tracking-wider transition-colors flex items-center gap-1 group/btn"
        >
          <span>View All</span>
          <ArrowRight size={14} className="group-hover/btn:translate-x-0.5 transition-transform" />
        </Link>
      </div>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="flex gap-3 sm:gap-3.5 pb-2 overflow-hidden">
          {Array.from({ length: 7 }).map((_, i) => (
            <div 
              key={i} 
              className="w-[118px] xs:w-[128px] sm:w-[145px] md:w-[160px] shrink-0 animate-pulse bg-[#0c1427] border border-white/[0.08] rounded-xl sm:rounded-2xl aspect-[10/14.5] flex flex-col justify-end p-2.5"
            >
              <div className="w-3/4 h-2.5 bg-white/10 rounded mb-1.5" />
              <div className="w-1/2 h-2 bg-white/5 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <div className="relative">
          {/* Scroll Navigation Buttons */}
          {showLeftArrow && (
            <button
              onClick={() => scroll('left')}
              aria-label="Scroll left"
              className="absolute left-1 top-1/2 -translate-y-1/2 z-30 bg-[#0c1427]/90 hover:bg-[#13203c] text-white p-2 rounded-full border border-white/20 opacity-0 group-hover:opacity-100 transition-all duration-200 shadow-xl cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>
          )}
          {showRightArrow && (
            <button
              onClick={() => scroll('right')}
              aria-label="Scroll right"
              className="absolute right-1 top-1/2 -translate-y-1/2 z-30 bg-[#0c1427]/90 hover:bg-[#13203c] text-white p-2 rounded-full border border-white/20 opacity-0 group-hover:opacity-100 transition-all duration-200 shadow-xl cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>
          )}

          {/* Horizontal Anime Card Row (strictly deduplicated, no repeating cards) */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="flex gap-3 sm:gap-3.5 overflow-x-auto scrollbar-none scroll-smooth pb-2 touch-pan-x"
          >
            {items.map((anime, index) => (
              <div
                key={`${id}-${anime.id || 'card'}-${index}`}
                className="w-[118px] xs:w-[128px] sm:w-[145px] md:w-[160px] shrink-0"
              >
                <AnimeCard anime={anime} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function Home() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [trendingHero, setTrendingHero] = useState<Anime[]>([]);
  
  // Section data states
  const [top10Anime, setTop10Anime] = useState<Anime[]>([]);
  const [justInCartoonsAnime, setJustInCartoonsAnime] = useState<Anime[]>([]);
  const [mustWatchFilmsAnime, setMustWatchFilmsAnime] = useState<Anime[]>([]);
  const [dynamicSectionsList, setDynamicSectionsList] = useState<DynamicSectionData[]>([]);
  const [multiSourceSections, setMultiSourceSections] = useState<DynamicSectionData[]>([]);
  
  // All loaded anime catalogue for instant A-Z lookup
  const [allCatalogAnime, setAllCatalogAnime] = useState<Anime[]>([]);

  // Quick A to Z State
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [azSearchQuery, setAzSearchQuery] = useState('');
  const [liveAzResults, setLiveAzResults] = useState<Anime[]>([]);
  const [azLoading, setAzLoading] = useState(false);
  const letterResultsRef = useRef<HTMLDivElement>(null);

  const isCwMovedRef = useRef(false);
  const cwStartPosRef = useRef({ x: 0, y: 0 });

  const handleCwTouchStart = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      cwStartPosRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      isCwMovedRef.current = false;
    }
  };

  const handleCwTouchMove = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      const dx = Math.abs(e.touches[0].clientX - cwStartPosRef.current.x);
      const dy = Math.abs(e.touches[0].clientY - cwStartPosRef.current.y);
      if (dx > 6 || dy > 6) {
        isCwMovedRef.current = true;
      }
    }
  };

  const handleCwClick = (e: React.MouseEvent) => {
    if (isCwMovedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      isCwMovedRef.current = false;
    }
  };

  const { watchHistory } = useAppStore();
  const continueWatchingList = Object.values(watchHistory || {})
    .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 6);

  // Main data loader with strict per-section deduplication and dynamic categories
  const loadHomeData = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Fetch Anime SDK + custom DB home feeds
      const homeData = await api.home(true).catch(() => null);

      // Filter to ensure no broken or placeholder items are used
      const isValidHomeItem = (a: any) => {
        if (!a || !a.id || isBrokenAnime(a)) return false;
        if (String(a.title || '').startsWith('Image ') || a.title === 'Unknown Title') return false;
        return true;
      };

      const tsHomeTrending = (homeData?.data?.trending || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomePopular = (homeData?.data?.mostPopular || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeRecent = (homeData?.data?.newAdded || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeUpdated = (homeData?.data?.latestEpisode || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeCompleted = (homeData?.data?.completedAnimes || []).map(mapAnime).filter(isValidHomeItem);

      // Curated anime catalog items fallback metadata
      const curatedAnime = COMPREHENSIVE_ANIME_CATALOG.map(mapAnime).filter(isValidHomeItem);

      // Extract raw lists combining official Anime SDK items and curated fallback
      const rawTrendingList = deduplicateAnimes([
        ...tsHomeTrending,
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (a.categories?.trending || a.categories?.popular || parseFloat(a.rating || '0') >= 8.5)),
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a))
      ]).filter(a => !isCartoonItem(a) && !isStrictMovie(a));

      const rawPopularList = deduplicateAnimes([
        ...tsHomePopular,
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (a.categories?.popular || a.categories?.favorite || parseFloat(a.rating || '0') >= 8.7)),
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a))
      ]).filter(a => !isCartoonItem(a) && !isStrictMovie(a));

      const rawRecentList = deduplicateAnimes([
        ...tsHomeRecent,
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (a.season_year === 2024 || a.season_year === 2025 || a.categories?.recent || a.categories?.latest)),
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a))
      ]).filter(a => !isCartoonItem(a) && !isStrictMovie(a));

      const rawUpdatedList = deduplicateAnimes([
        ...tsHomeUpdated,
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && a.status === 'Ongoing'),
        ...curatedAnime.filter(a => !isCartoonItem(a) && !isStrictMovie(a))
      ]).filter(a => !isCartoonItem(a) && !isStrictMovie(a));

      const rawMoviesList = deduplicateAnimes([
        ...tsHomeCompleted.filter(isStrictMovie),
        ...curatedAnime.filter(a => !isCartoonItem(a) && isStrictMovie(a))
      ]).filter(a => !isCartoonItem(a) && isStrictMovie(a));

      // Build cartoons pool
      const rawCartoonsList = deduplicateAnimes([
        ...tsHomeTrending.filter(isCartoonItem),
        ...tsHomePopular.filter(isCartoonItem),
        ...curatedAnime.filter(isCartoonItem)
      ]);

      // Build must-watch films pool
      const rawMustWatchFilmsList = deduplicateAnimes([
        ...rawMoviesList.filter(a => !isCartoonItem(a) && isStrictMovie(a)),
        ...curatedAnime.filter(a => !isCartoonItem(a) && isStrictMovie(a) && parseFloat(a.rating || '0') >= 8.7)
      ]);

      // Collect complete catalog for A-Z lookup
      const fullCatalogMap = new Map<string, Anime>();
      
      curatedAnime.forEach(c => {
        if (!isBrokenAnime(c)) {
          fullCatalogMap.set(String(c.id).toLowerCase(), c);
        }
      });

      [...rawTrendingList, ...rawPopularList, ...rawRecentList, ...rawUpdatedList, ...rawMoviesList, ...rawCartoonsList].forEach(a => {
        if (a && a.id && a.title && !isBrokenAnime(a)) {
          fullCatalogMap.set(String(a.id).toLowerCase(), a);
        }
      });

      setAllCatalogAnime(Array.from(fullCatalogMap.values()));

      // =========================================================================
      // DEDUPLICATION & SECTION POPULATION PIPELINE
      // Strictly guarantees all cards within a section are 100% unique,
      // and cards do NOT repeat identically across different categories!
      // =========================================================================

      const pageUsedAnimeKeys = new Set<string>();

      const pickUniqueSectionItems = (
        candidates: Anime[],
        count: number,
        fallbackPool: Anime[] = [],
        prioritizeUnused: boolean = true
      ): Anime[] => {
        const selected: Anime[] = [];
        const localSectionIds = new Set<string>();
        const localSectionKeys = new Set<string>();

        const registerItem = (item: Anime) => {
          const key = getAnimeCanonicalKey(item);
          const idKey = String(item.id).trim().toLowerCase();
          const rawTitle = String(item.title || item.name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

          selected.push(item);
          localSectionKeys.add(key);
          localSectionIds.add(idKey);
          pageUsedAnimeKeys.add(key);
          pageUsedAnimeKeys.add(idKey);
          if (rawTitle) pageUsedAnimeKeys.add(rawTitle);
        };

        const isItemAlreadyUsed = (item: Anime): boolean => {
          const key = getAnimeCanonicalKey(item);
          const idKey = String(item.id).trim().toLowerCase();
          const rawTitle = String(item.title || item.name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

          if (localSectionKeys.has(key) || localSectionIds.has(idKey)) return true;
          if (prioritizeUnused && (pageUsedAnimeKeys.has(key) || pageUsedAnimeKeys.has(idKey) || (rawTitle && pageUsedAnimeKeys.has(rawTitle)))) return true;
          return false;
        };

        // 1. Pick from candidate pool prioritizing items not yet shown on the page
        for (const item of candidates) {
          if (!item || !item.id || isBrokenAnime(item)) continue;
          if (isItemAlreadyUsed(item)) continue;

          registerItem(item);
          if (selected.length >= count) break;
        }

        // 2. If short, pick from category fallback pool prioritizing items not yet shown on page
        if (selected.length < count && fallbackPool.length > 0) {
          for (const item of fallbackPool) {
            if (!item || !item.id || isBrokenAnime(item)) continue;
            if (isItemAlreadyUsed(item)) continue;

            registerItem(item);
            if (selected.length >= count) break;
          }
        }

        // 3. If STILL short, draw strictly unused items from COMPREHENSIVE_ANIME_CATALOG that have NEVER been shown on the page!
        if (selected.length < count) {
          for (const raw of COMPREHENSIVE_ANIME_CATALOG) {
            if (isCartoonItem(raw) || isStrictMovie(raw)) continue;
            const item = mapAnime(raw);
            if (!item || !item.id || isBrokenAnime(item)) continue;
            if (isItemAlreadyUsed(item)) continue;

            registerItem(item);
            if (selected.length >= count) break;
          }
        }

        return selected;
      };

      // 0. Hero Spotlight (Top 7 unique anime, excluding cartoons and movies)
      const heroCandidates = deduplicateAnimes([
        ...rawTrendingList,
        ...rawPopularList,
        ...COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
      ]).filter(a => !isCartoonItem(a) && !isStrictMovie(a) && !isBrokenAnime(a));
      const heroList = heroCandidates.slice(0, 7);
      setTrendingHero(heroList);

      // 1. 🏆 TOP 10 TODAY (10 unique top-ranked anime, excluding cartoons and movies)
      const topPool = deduplicateAnimes([
        ...rawTrendingList,
        ...rawPopularList,
        ...COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && parseFloat(a.rating || '0') >= 8.6).map(mapAnime)
      ]).filter(a => !isCartoonItem(a) && !isStrictMovie(a) && !isBrokenAnime(a));
      const top10Selected = pickUniqueSectionItems(
        topPool, 
        10, 
        COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
      );
      setTop10Anime(top10Selected);

      // 2. 🎨 Just In Cartoons (Strictly cartoons only, 100% deduplicated)
      const cartoonsItems = deduplicateAnimes(rawCartoonsList.filter(isCartoonItem));
      const cartoonsSelected = pickUniqueSectionItems(cartoonsItems, 14);
      setJustInCartoonsAnime(cartoonsSelected);

      // 3. 🍿 Must Watch Anime Films (Masterpiece movies only, strictly deduplicated)
      const mustWatchFilmsItems = deduplicateAnimes(
        rawMustWatchFilmsList.filter(a => !isCartoonItem(a) && isStrictMovie(a))
      );
      const mustWatchFilmsSelected = pickUniqueSectionItems(
        mustWatchFilmsItems, 
        12, 
        COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && isStrictMovie(a)).map(mapAnime)
      );
      setMustWatchFilmsAnime(mustWatchFilmsSelected);

      // =========================================================================
      // DYNAMIC CATEGORIES & DATABASE SECTIONS PIPELINE
      // Uses all dynamic sections from database/API and distinct standard thematic sections
      // =========================================================================
      const dynamicSections: DynamicSectionData[] = [];
      const addedSectionSlugs = new Set<string>();

      // Check if backend returned dynamicSections
      if (homeData && Array.isArray(homeData.dynamicSections) && homeData.dynamicSections.length > 0) {
        for (const sec of homeData.dynamicSections) {
          if (sec.visible === false || sec.status === 'draft') continue;
          
          const slug = (sec.slug || sec.id || '').toLowerCase().trim();
          if (slug === 'top10' || slug === 'cartoons' || slug === 'just-in-cartoons') continue;

          let secPool: Anime[] = [];
          if (Array.isArray(sec.animes) && sec.animes.length > 0) {
            secPool = deduplicateAnimes(sec.animes.filter(a => !isCartoonItem(a)));
          }

          // Fallback or augment from catalog based on category slug/name if needed
          const matchedFromCatalog = COMPREHENSIVE_ANIME_CATALOG.filter(a => {
            if (isCartoonItem(a)) return false;
            if (hasCategory(a, sec.slug) || hasCategory(a, sec.name) || hasCategory(a, sec.id)) return true;
            if (sec.name && matchGenre(sec.name, parseAnimeGenres(a.genres))) return true;
            if (sec.slug && matchGenre(sec.slug, parseAnimeGenres(a.genres))) return true;
            return false;
          }).map(mapAnime);

          const secSelected = pickUniqueSectionItems(secPool, sec.numCards || 14, matchedFromCatalog);

          // Only display section if it has at least 3 unique cards never seen elsewhere on page
          if (secSelected.length >= 3) {
            addedSectionSlugs.add(slug);
            let link = `/search?genre=${encodeURIComponent(sec.name || sec.slug)}`;
            if (slug.includes('movie')) link = '/search?type=MOVIE';
            else if (slug.includes('hindi')) link = '/search?genre=Hindi+Dubbed';
            else if (slug.includes('popular') || slug.includes('favorite')) link = '/search?sort=popularity';
            else if (slug.includes('latest') || slug.includes('recent')) link = '/search?sort=latest';

            dynamicSections.push({
              id: sec.id || slug,
              title: sec.name || sec.title || (slug.charAt(0).toUpperCase() + slug.slice(1)),
              link,
              items: secSelected,
              displayOrder: Number(sec.displayOrder || 99)
            });
          }
        }
      }

      // Standard distinct thematic anime sections (Each covers a unique theme/genre with zero card overlap)
      const standardSectionConfigs = [
        {
          id: 'new-arrivals',
          slug: 'recentlyadded',
          title: '🆕 New Anime Arrivals & Seasonal',
          link: '/search?sort=latest',
          pool: deduplicateAnimes([
            ...rawRecentList,
            ...rawUpdatedList,
            ...COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (a.season_year === 2024 || a.season_year === 2025 || a.categories?.recent || a.categories?.latest)).map(mapAnime)
          ]),
          fallback: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
        },
        {
          id: 'action-shounen',
          slug: 'action',
          title: '⚡ Trending Action & Shounen Hits',
          link: '/search?genre=Action',
          pool: deduplicateAnimes([
            ...COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (matchGenre('Action', parseAnimeGenres(a.genres)) || matchGenre('Shounen', parseAnimeGenres(a.genres)))).map(mapAnime),
            ...rawPopularList
          ]),
          fallback: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
        },
        {
          id: 'hindi-dubbed',
          slug: 'hindi-dubbed',
          title: '🎙️ Hindi Dubbed Anime',
          link: '/search?genre=Hindi+Dubbed',
          pool: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (a.hindiAvailable || a.categories?.['hindi-dubbed'] || a.dubAvailable)).map(mapAnime),
          fallback: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
        },
        {
          id: 'fantasy-supernatural',
          slug: 'fantasy',
          title: '🔮 Fantasy & Supernatural',
          link: '/search?genre=Fantasy',
          pool: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (matchGenre('Fantasy', parseAnimeGenres(a.genres)) || matchGenre('Supernatural', parseAnimeGenres(a.genres)) || matchGenre('Isekai', parseAnimeGenres(a.genres)))).map(mapAnime),
          fallback: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
        },
        {
          id: 'romance-drama',
          slug: 'romance',
          title: '💖 Romance & Drama Favorites',
          link: '/search?genre=Romance',
          pool: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a) && (matchGenre('Romance', parseAnimeGenres(a.genres)) || matchGenre('Drama', parseAnimeGenres(a.genres)))).map(mapAnime),
          fallback: COMPREHENSIVE_ANIME_CATALOG.filter(a => !isCartoonItem(a) && !isStrictMovie(a)).map(mapAnime)
        }
      ];

      for (const std of standardSectionConfigs) {
        if (!addedSectionSlugs.has(std.slug.toLowerCase()) && !addedSectionSlugs.has(std.id.toLowerCase())) {
          const items = pickUniqueSectionItems(
            deduplicateAnimes(std.pool),
            12,
            std.fallback || []
          );
          if (items.length >= 3) {
            dynamicSections.push({
              id: std.id,
              title: std.title,
              link: std.link,
              items: items,
              displayOrder: dynamicSections.length + 10
            });
          }
        }
      }

      setDynamicSectionsList(dynamicSections);

    } catch (e) {
      console.error("Failed to load home data:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHomeData();

    const handleUpdate = () => {
      loadHomeData();
    };
    window.addEventListener('anova_anime_updated', handleUpdate);
    window.addEventListener('anova_content_settings_changed', handleUpdate);
    return () => {
      window.removeEventListener('anova_anime_updated', handleUpdate);
      window.removeEventListener('anova_content_settings_changed', handleUpdate);
    };
  }, [loadHomeData]);

  // Asynchronously query live API and providers when a letter or search keyword is activated
  useEffect(() => {
    const activeQuery = (selectedLetter === '#' ? '0' : selectedLetter) || azSearchQuery.trim();
    if (!activeQuery) {
      setLiveAzResults([]);
      setAzLoading(false);
      return;
    }

    let isMounted = true;
    setAzLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.search(activeQuery, 1, {});
        if (isMounted && res && Array.isArray(res.data)) {
          const mapped = res.data.map(mapAnime).filter(a => !isBrokenAnime(a));
          setLiveAzResults(mapped);
        }
      } catch (err) {
        console.error("Live A-Z search failed:", err);
      } finally {
        if (isMounted) setAzLoading(false);
      }
    }, 200);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [selectedLetter, azSearchQuery]);

  // Load additional Anime SDK genre rows independently and asynchronously
  useEffect(() => {
    let active = true;

    const fetchSdkGenreRows = async () => {
      const sdkCategories = [
        { id: 'action', title: '⚡ Top Action Anime' },
        { id: 'fantasy', title: '🌀 Fantasy & Isekai' },
        { id: 'romance', title: '🌸 Romance Favorites' },
        { id: 'sci-fi', title: '🚀 Sci-Fi Adventures' }
      ];

      const settled = await Promise.allSettled(
        sdkCategories.map(async (cat) => {
          const res = await fetch(`/api/emnex/category/${encodeURIComponent(cat.id)}`);
          if (!res.ok) return null;
          const json = await res.json();
          const allItems = Array.isArray(json?.data) ? json.data : [];
          const mapped: Anime[] = allItems.slice(0, 14).map(mapAnime);
          if (mapped.length < 3) return null;

          return {
            id: `emnex-${cat.id}-row`,
            title: cat.title,
            link: `/search?genre=${encodeURIComponent(cat.id)}`,
            items: mapped
          };
        })
      );

      if (active) {
        const loaded: DynamicSectionData[] = [];
        settled.forEach(r => {
          if (r.status === 'fulfilled' && r.value) {
            loaded.push(r.value);
          }
        });
        setMultiSourceSections(loaded);
      }
    };

    fetchSdkGenreRows();

    return () => {
      active = false;
    };
  }, []);

  // Filter anime for the Quick A to Z Navigation
  const filteredLetterAnime = useMemo(() => {
    if (!selectedLetter && !azSearchQuery.trim()) {
      return [];
    }

    // Merge base pre-loaded catalog and dynamic live search results
    const combined = [...allCatalogAnime, ...liveAzResults];
    let results = combined;

    if (selectedLetter) {
      if (selectedLetter === '#') {
        results = results.filter(a => {
          const t = (a.title || '').trim();
          return !/^[a-zA-Z]/i.test(t);
        });
      } else {
        const targetLetter = selectedLetter.toUpperCase();
        results = results.filter(a => {
          const t = (a.title || '').trim().toUpperCase();
          return t.startsWith(targetLetter) || t.includes(targetLetter);
        });
      }
    }

    if (azSearchQuery.trim()) {
      const q = azSearchQuery.trim().toLowerCase();
      results = results.filter(a => {
        const t = (a.title || '').toLowerCase();
        return t.includes(q);
      });
    }

    // Deduplicate and ensure pristine poster
    const unique = Array.from(new Map(results.map(a => [
      String(a.id).toLowerCase(), 
      {
        ...a,
        poster: sanitizePosterUrl(a.poster, a.title, a.id)
      }
    ])).values());

    return unique;
  }, [selectedLetter, azSearchQuery, allCatalogAnime, liveAzResults]);

  const handleLetterClick = (letter: string) => {
    if (selectedLetter === letter) {
      setSelectedLetter(null);
    } else {
      setSelectedLetter(letter);
      setAzSearchQuery('');
      setTimeout(() => {
        if (letterResultsRef.current) {
          letterResultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 100);
    }
  };

  if (loading && trendingHero.length === 0) {
    return (
      <div className="pb-24 min-h-screen bg-[#0a0a12]">
        <HeroBannerSkeleton />
      </div>
    );
  }

  return (
    <div className="pb-20 min-h-screen bg-[#0a0a12]">
      {/* Hero Spotlight Banner */}
      <HeroBanner trending={trendingHero} />
      
      {/* Main Home Sections Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4 mt-6 relative z-10">
        
        {/* CONTINUE WATCHING (if user has active history) */}
        {continueWatchingList.length > 0 && (
          <div className="py-4 border-b border-blue-500/20">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base md:text-lg font-bold text-white tracking-tight flex items-center gap-2 uppercase">
                <RotateCcw size={16} className="text-[#00d2ff]" />
                <span>Continue Watching</span>
              </h2>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {continueWatchingList.map((item: any) => (
                <Link 
                  key={item.animeId} 
                  to={`/watch/${item.animeId}?ep=${item.episode}`}
                  onTouchStart={handleCwTouchStart}
                  onTouchMove={handleCwTouchMove}
                  onClick={handleCwClick}
                  className="flex gap-3.5 bg-[#0d1630] p-2.5 rounded-2xl border border-blue-500/20 hover:border-[#00d2ff]/60 hover:shadow-[0_0_20px_rgba(0,210,255,0.35)] transition-all duration-300 group touch-action-manipulation shadow-md"
                >
                  <div className="w-16 h-20 relative overflow-hidden rounded-xl shrink-0 bg-[#060a14]">
                    <img 
                      src={sanitizePosterUrl(item.animePoster, item.animeTitle, item.animeId)} 
                      alt={item.animeTitle} 
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" 
                    />
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <Play fill="white" size={14} className="text-white" />
                    </div>
                  </div>
                  <div className="flex-1 flex flex-col justify-between py-1">
                    <div>
                      <h3 className="font-semibold text-xs sm:text-sm text-white line-clamp-1 group-hover:text-[#00d2ff] transition-colors">{item.animeTitle}</h3>
                      <p className="text-[11px] text-zinc-400 mt-0.5">Episode {item.episode}</p>
                    </div>
                    <div className="w-full bg-[#060a14] rounded-full h-1">
                      <div 
                        className="bg-gradient-to-r from-[#0066ff] to-[#00d2ff] h-1 rounded-full shadow-[0_0_8px_#00d2ff]" 
                        style={{ width: item.duration > 0 ? `${(item.time / item.duration) * 100}%` : '40%' }}
                      />
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* 1. 🏆 TOP 10 TODAY */}
        <Top10Ranked animes={top10Anime} />

        {/* 2. 🎨 Just In Cartoons (Strictly Cartoons, deduplicated) */}
        {justInCartoonsAnime.length > 0 && (
          <HomeSectionRow
            id="just-in-cartoons"
            title="🎨 Just In Cartoons"
            link="/search?genre=Cartoons"
            items={justInCartoonsAnime}
            loading={loading}
          />
        )}

        {/* 3. 🍿 Must Watch Anime Films */}
        {mustWatchFilmsAnime.length > 0 && (
          <HomeSectionRow
            id="must-watch-films"
            title="🍿 Must Watch Anime Films"
            link="/search?type=MOVIE&sort=popularity"
            items={mustWatchFilmsAnime}
            loading={loading}
          />
        )}

        {/* Dynamic Category Sections Stream (Populated dynamically from database/API) */}
        {dynamicSectionsList.map((section) => (
          <HomeSectionRow
            key={section.id}
            id={section.id}
            title={section.title}
            link={section.link}
            items={section.items}
            loading={loading}
          />
        ))}

        {/* Multi-Source Rows (Anime Indo, Animekompi, Samehadaku, Anoboy) */}
        {multiSourceSections.map((section) => (
          <HomeSectionRow
            key={section.id}
            id={section.id}
            title={section.title}
            link={section.link}
            items={section.items}
            loading={false}
          />
        ))}

        {/* ========================================================================= */}
        {/* QUICK A TO Z NAVIGATION (Reference Image Exact Match) */}
        {/* ========================================================================= */}
        <div className="pt-8 pb-10 border-t border-blue-500/20">
          <div className="text-center max-w-2xl mx-auto mb-6">
            <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center justify-center gap-2">
              <Sparkles size={20} className="text-[#00d2ff]" />
              <span>Quick A to Z Navigation</span>
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1">
              Select any letter to instantly filter anime titles or search alphabetically
            </p>
          </div>

          {/* Quick Search Input Box */}
          <div className="max-w-md mx-auto mb-6 relative">
            <div className="relative flex items-center">
              <SearchIcon size={16} className="absolute left-4 text-[#00d2ff]/80 pointer-events-none" />
              <input
                type="text"
                value={azSearchQuery}
                onChange={(e) => {
                  setAzSearchQuery(e.target.value);
                  if (e.target.value.trim() && selectedLetter) {
                    setSelectedLetter(null);
                  }
                }}
                placeholder="Search anime title or letter..."
                className="w-full bg-[#0d1630] border border-blue-500/30 rounded-xl pl-11 pr-10 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-[#00d2ff] focus:ring-1 focus:ring-[#00d2ff] shadow-inner transition-all"
              />
              {azSearchQuery && (
                <button 
                  onClick={() => setAzSearchQuery('')}
                  className="absolute right-3 text-zinc-400 hover:text-white p-1 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Alphabet Letter Grid */}
          <div className="grid grid-cols-7 sm:grid-cols-9 md:grid-cols-14 gap-2 sm:gap-2.5 max-w-4xl mx-auto px-2">
            {ALPHABET_LIST.map((letter) => {
              const isSelected = selectedLetter === letter;
              return (
                <button
                  key={letter}
                  onClick={() => handleLetterClick(letter)}
                  className={`py-3 sm:py-3.5 rounded-xl font-bold text-sm sm:text-base flex items-center justify-center transition-all duration-200 cursor-pointer shadow-md ${
                    isSelected
                      ? 'bg-[#00d2ff] text-[#060a14] font-black shadow-[0_0_20px_rgba(0,210,255,0.7)] scale-105 ring-2 ring-white/50'
                      : 'bg-[#0d1630] hover:bg-[#162344] text-zinc-200 hover:text-white border border-blue-500/25 hover:border-[#00d2ff]/60 hover:shadow-[0_0_12px_rgba(0,210,255,0.3)] active:scale-95'
                  }`}
                >
                  {letter}
                </button>
              );
            })}
          </div>

          {/* Instant A-Z Results Display */}
          {(selectedLetter || azSearchQuery.trim()) && (
            <div ref={letterResultsRef} className="mt-8 bg-[#091124] border border-blue-500/30 rounded-2xl p-4 sm:p-6 shadow-[0_0_30px_rgba(0,102,255,0.15)]">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-blue-500/20 mb-5">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-[#00d2ff] text-[#060a14] font-black text-base flex items-center justify-center shadow-[0_0_12px_#00d2ff]">
                    {selectedLetter || azSearchQuery.charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <span>{selectedLetter ? `Anime starting with "${selectedLetter}"` : `Results for "${azSearchQuery}"`}</span>
                      {azLoading && <Loader2 size={14} className="animate-spin text-[#00d2ff]" />}
                    </h3>
                    <p className="text-xs text-zinc-400">
                      {filteredLetterAnime.length} title{filteredLetterAnime.length !== 1 ? 's' : ''} found
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                  <button
                    onClick={() => {
                      const queryParam = selectedLetter ? (selectedLetter === '#' ? '0' : selectedLetter) : azSearchQuery;
                      navigate(`/search?q=${encodeURIComponent(queryParam)}`);
                    }}
                    className="text-xs bg-[#0066ff] hover:bg-[#0052cc] text-white font-semibold px-4 py-2 rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>View in Full Search</span>
                    <ArrowRight size={14} />
                  </button>
                  <button
                    onClick={() => {
                      setSelectedLetter(null);
                      setAzSearchQuery('');
                    }}
                    className="text-xs text-zinc-400 hover:text-white px-2 py-1.5 transition-colors cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {filteredLetterAnime.length === 0 ? (
                <div className="py-10 text-center text-zinc-400 text-sm">
                  {azLoading ? (
                    <div className="flex flex-col items-center gap-2">
                      <Loader2 size={24} className="animate-spin text-[#00d2ff]" />
                      <span>Searching anime database...</span>
                    </div>
                  ) : (
                    <>
                      No anime found starting with <strong className="text-white">"{selectedLetter || azSearchQuery}"</strong> in the immediate catalog.
                      <div className="mt-3">
                        <button
                          onClick={() => navigate(`/search?q=${encodeURIComponent(selectedLetter || azSearchQuery)}`)}
                          className="text-xs text-[#00d2ff] hover:underline cursor-pointer"
                        >
                          Search the global server database for "{selectedLetter || azSearchQuery}" →
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5 sm:gap-4">
                  {filteredLetterAnime.slice(0, 30).map((anime, index) => (
                    <div key={`az-${anime.id || 'anime'}-${index}`} className="w-full">
                      <AnimeCard anime={anime} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>

      </div>
    </div>
  );
}
export default Home;
