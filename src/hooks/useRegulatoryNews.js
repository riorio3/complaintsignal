import { useState, useEffect, useCallback, useRef } from 'react';
import seedNews from '../data/recentNews.json';

// Only use CORS-safe proxy on client; server/GitHub Actions populates recentNews.json daily
const RSS2JSON_API = 'https://api.rss2json.com/v1/api.json?rss_url=';

const NEWS_CACHE_KEY = 'complaintsignal_news_cache_v2';
const NEWS_CACHE_MAX_AGE_DAYS = 60;

function normalizeUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '').toLowerCase();
  } catch {
    return String(url).split('?')[0].toLowerCase();
  }
}

function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanDescription(raw) {
  const stripped = String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return '';
  const sliced = stripped.slice(0, 200).replace(/\.+$/, '').trim();
  return stripped.length > 200 ? `${sliced}…` : stripped;
}

function inferAgency(item) {
  if (item.agency && item.agency !== 'NEWS') return item.agency;
  const text = `${item.title || ''} ${item.description || ''}`.toLowerCase();
  if (/\b(sec|securities and exchange commission)\b/.test(text) && /\b(sues|charges|enforcement|lawsuit|settlement|order|litigation|fine|penalty|drops|case|approves|etf)\b/.test(text)) {
    return 'SEC';
  }
  if (/\b(doj|department of justice|prosecutors|indict|guilty|sentenced|arrested)\b/.test(text)) {
    return 'DOJ';
  }
  if (/\b(cftc|commodity futures trading)\b/.test(text)) {
    return 'CFTC';
  }
  if (/\b(cfpb|consumer financial protection)\b/.test(text)) {
    return 'CFPB';
  }
  if (/\b(ofac|treasury sanctions|sanctioned)\b/.test(text)) {
    return 'OFAC';
  }
  if (/\b(nyag|attorney general)\b/.test(text)) {
    return 'NYAG';
  }
  if (/\b(ftc|federal trade commission)\b/.test(text)) {
    return 'FTC';
  }
  return item.agency || 'NEWS';
}

function pruneByAge(items) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - NEWS_CACHE_MAX_AGE_DAYS);
  return items.filter((item) => {
    const d = new Date(item.date);
    return !Number.isNaN(d.getTime()) && d >= cutoff;
  });
}

function mergeAndDeduplicateNews(existing, incoming) {
  const seenUrls = new Set();
  const seenTitles = new Set();
  const merged = [];

  for (const rawItem of [...incoming, ...existing]) {
    if (!rawItem?.title) continue;
    const uKey = normalizeUrl(rawItem.url);
    const tKey = normalizeTitle(rawItem.title);
    if ((uKey && seenUrls.has(uKey)) || (tKey && seenTitles.has(tKey))) continue;
    if (uKey) seenUrls.add(uKey);
    if (tKey) seenTitles.add(tKey);

    merged.push({
      ...rawItem,
      description: cleanDescription(rawItem.description),
      inferredAgency: inferAgency(rawItem),
    });
  }

  merged.sort((a, b) => new Date(b.date) - new Date(a.date));
  return merged;
}

function loadSeedNews() {
  return Array.isArray(seedNews) ? pruneByAge(seedNews) : [];
}

function loadCachedNews() {
  try {
    const cached = localStorage.getItem(NEWS_CACHE_KEY);
    if (!cached) return [];
    const parsed = JSON.parse(cached);
    return Array.isArray(parsed) ? pruneByAge(parsed) : [];
  } catch {
    return [];
  }
}

function loadInitialNews() {
  return mergeAndDeduplicateNews(loadCachedNews(), loadSeedNews());
}

function saveCachedNews(items) {
  try {
    localStorage.setItem(NEWS_CACHE_KEY, JSON.stringify(items.slice(0, 300)));
  } catch {
    // ignore quota errors
  }
}

const NEWS_SOURCES = [
  {
    name: 'SEC Press Releases',
    url: 'https://www.sec.gov/news/pressreleases.rss',
    agency: 'SEC',
    filterCrypto: true,
  },
  {
    name: 'Cointelegraph Regulation',
    url: 'https://cointelegraph.com/rss/tag/regulation',
    agency: 'NEWS',
    filterRegulation: true,
  },
  {
    name: 'Decrypt',
    url: 'https://decrypt.co/feed',
    agency: 'NEWS',
    filterRegulation: true,
  },
  {
    name: 'The Block',
    url: 'https://www.theblock.co/rss.xml',
    agency: 'NEWS',
    filterRegulation: true,
  },
];

const CRYPTO_KEYWORDS = [
  'crypto', 'bitcoin', 'digital asset', 'virtual currency', 'blockchain',
  'coinbase', 'binance', 'kraken', 'gemini', 'ftx', 'celsius', 'voyager',
  'defi', 'nft', 'stablecoin', 'crypto exchange', 'digital token',
  'cryptocurrency', 'ethereum', 'ripple', 'tether', 'usdc', 'solana',
];

const REGULATION_KEYWORDS = [
  'sec', 'cftc', 'doj', 'fbi', 'treasury', 'regulation', 'regulatory',
  'lawsuit', 'enforcement', 'fine', 'penalty', 'charged', 'indicted',
  'settlement', 'court', 'judge', 'ruling', 'ban', 'crackdown',
  'investigation', 'subpoena', 'compliance', 'license', 'approved',
  'senator', 'congress', 'bill', 'law', 'legislation', 'hearing', 'hack', 'exploit',
];

function matchesAny(text, keywords) {
  const lower = text.toLowerCase();
  return keywords.some((k) => lower.includes(k));
}

export function useRegulatoryNews(refreshInterval = 300000) {
  const [news, setNews] = useState(() => loadInitialNews());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(() => new Date());
  const cacheRef = useRef(loadInitialNews());

  const fetchNews = useCallback(async () => {
    setLoading(true);
    try {
      const promises = NEWS_SOURCES.map(async (source) => {
        try {
          const response = await fetch(`${RSS2JSON_API}${encodeURIComponent(source.url)}`, {
            signal: AbortSignal.timeout(4000),
          });
          if (!response.ok) return [];
          const data = await response.json();
          const items = data.items || [];
          return items
            .filter((item) => {
              const blob = `${item.title || ''} ${item.description || item.content || ''}`;
              if (source.filterCrypto && !matchesAny(blob, CRYPTO_KEYWORDS)) return false;
              if (source.filterRegulation && !matchesAny(blob, REGULATION_KEYWORDS)) return false;
              return true;
            })
            .map((item) => ({
              title: item.title,
              description: cleanDescription(item.description || item.content || ''),
              date: item.pubDate || item.date_published,
              url: item.link || item.url,
              agency: source.agency,
              source: source.name,
            }));
        } catch {
          return [];
        }
      });

      const results = await Promise.all(promises);
      const freshNews = results.flat();
      if (freshNews.length > 0) {
        const merged = mergeAndDeduplicateNews(cacheRef.current, freshNews);
        cacheRef.current = merged;
        saveCachedNews(merged);
        setNews(merged);
      }
      setLastUpdated(new Date());
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchNews();
  }, [fetchNews]);

  useEffect(() => {
    const interval = setInterval(fetchNews, refreshInterval);
    return () => clearInterval(interval);
  }, [fetchNews, refreshInterval]);

  return { news, loading, error, lastUpdated, refetch: fetchNews };
}
