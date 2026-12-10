#!/usr/bin/env node

/**
 * Regulatory News & Official Enforcement Fetcher
 *
 * Fetches official federal feeds (SEC, CFTC, CFPB, FTC) plus regulatory crypto news
 * via rss2json + feed2json, deduplicates cleanly by normalized URL & title,
 * and merges into src/data/recentNews.json (pruned to 60 days).
 */

const fs = require('fs');
const path = require('path');

const RSS2JSON_API = 'https://api.rss2json.com/v1/api.json?rss_url=';
const FEED2JSON_API = 'https://feed2json.org/convert?url=';
const OUTPUT_FILE = path.join(__dirname, '..', 'src', 'data', 'recentNews.json');
const MAX_AGE_DAYS = 60;

const NEWS_SOURCES = [
  { name: 'SEC Press Releases', url: 'https://www.sec.gov/news/pressreleases.rss', agency: 'SEC', filterCrypto: true },
  { name: 'SEC Litigation Releases', url: 'https://www.sec.gov/rss/litigation/litreleases.xml', agency: 'SEC', filterCrypto: true },
  { name: 'CFTC Enforcement', url: 'https://www.cftc.gov/RSS/RSSENF/rssenf.xml', agency: 'CFTC', filterCrypto: true },
  { name: 'CFPB Newsroom', url: 'https://www.consumerfinance.gov/about-us/newsroom/feed/', agency: 'CFPB', filterCrypto: true },
  { name: 'FTC Press Releases', url: 'https://www.ftc.gov/feeds/press-release.xml', agency: 'FTC', filterCrypto: true },
  { name: 'Cointelegraph Regulation', url: 'https://cointelegraph.com/rss/tag/regulation', agency: 'NEWS', filterRegulation: true },
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', agency: 'NEWS', filterRegulation: true },
  { name: 'Decrypt', url: 'https://decrypt.co/feed', agency: 'NEWS', filterRegulation: true },
  { name: 'The Block', url: 'https://www.theblock.co/rss.xml', agency: 'NEWS', filterRegulation: true },
  { name: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/feed', agency: 'NEWS', filterRegulation: true },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', agency: 'NEWS', filterRegulation: true },
  { name: 'CryptoSlate', url: 'https://cryptoslate.com/feed/', agency: 'NEWS', filterRegulation: true },
  { name: 'Bitcoin.com News', url: 'https://news.bitcoin.com/feed/', agency: 'NEWS', filterRegulation: true },
];

const CRYPTO_KEYWORDS = [
  'crypto', 'bitcoin', 'digital asset', 'virtual currency', 'blockchain',
  'coinbase', 'binance', 'kraken', 'gemini', 'ftx', 'celsius', 'voyager',
  'defi', 'nft', 'stablecoin', 'crypto exchange', 'digital token',
  'crypto trading', 'crypto asset', 'virtual asset', 'web3',
  'cryptocurrency', 'ethereum', 'ripple', 'tether', 'usdc',
  'solana', 'cardano', 'dogecoin',
];

const REGULATION_KEYWORDS = [
  'sec', 'cftc', 'doj', 'fbi', 'treasury', 'regulation', 'regulatory',
  'lawsuit', 'enforcement', 'fine', 'penalty', 'charged', 'indicted',
  'settlement', 'court', 'judge', 'ruling', 'ban', 'crackdown',
  'investigation', 'subpoena', 'compliance', 'license', 'approved',
  'senator', 'congress', 'bill', 'law', 'legislation', 'hearing', 'hack', 'exploit',
];

const matchesAny = (text, keywords) => {
  const t = text.toLowerCase();
  return keywords.some((k) => t.includes(k));
};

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
  return String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function cleanDescription(raw) {
  const stripped = String(raw || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const sliced = stripped.slice(0, 200).replace(/\.+$/, '').trim();
  return stripped.length > 200 ? `${sliced}…` : stripped;
}

async function fetchProxy(proxyUrl, source) {
  try {
    const res = await fetch(proxyUrl + encodeURIComponent(source.url));
    if (!res.ok) return [];
    const data = await res.json();
    const items = data.items || [];
    return items
      .filter((item) => {
        const title = item.title || '';
        const desc = item.description || item.content || '';
        const blob = `${title} ${desc}`;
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
      }))
      .filter((item) => item.date && !Number.isNaN(new Date(item.date).getTime()));
  } catch {
    return [];
  }
}

function loadExisting() {
  try {
    const raw = fs.readFileSync(OUTPUT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mergeAndPrune(existing, incoming) {
  const seenUrls = new Set();
  const seenTitles = new Set();
  const deduped = [];
  for (const item of [...incoming, ...existing]) {
    if (!item?.title) continue;
    const uKey = normalizeUrl(item.url);
    const tKey = normalizeTitle(item.title);
    if ((uKey && seenUrls.has(uKey)) || (tKey && seenTitles.has(tKey))) continue;
    if (uKey) seenUrls.add(uKey);
    if (tKey) seenTitles.add(tKey);
    deduped.push({ ...item, description: cleanDescription(item.description) });
  }
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - MAX_AGE_DAYS);
  return deduped
    .filter((item) => new Date(item.date) >= cutoff)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

async function main() {
  console.log(`Fetching ${NEWS_SOURCES.length} sources via rss2json + feed2json...`);
  const fresh = [];
  for (const source of NEWS_SOURCES) {
    const [a, b] = await Promise.all([
      fetchProxy(RSS2JSON_API, source),
      fetchProxy(FEED2JSON_API, source),
    ]);
    console.log(`  ${source.name}: rss2json=${a.length}, feed2json=${b.length}`);
    fresh.push(...a, ...b);
  }

  const existing = loadExisting();
  const merged = mergeAndPrune(existing, fresh);

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(merged, null, 2) + '\n');

  const dates = merged.map((i) => new Date(i.date).toISOString().slice(0, 10));
  const uniqueDays = new Set(dates).size;
  console.log(`\nWrote ${merged.length} items (${uniqueDays} unique days) to ${path.relative(process.cwd(), OUTPUT_FILE)}`);
  console.log(`Date range: ${dates[dates.length - 1]} -> ${dates[0]}`);
}

main().catch((err) => {
  console.error('fetch-news failed:', err);
  process.exit(1);
});
