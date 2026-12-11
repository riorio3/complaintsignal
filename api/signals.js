// Zero-cost multi-signal aggregator for ComplaintSignal ($0/mo, no API keys)
// Sources:
// 1. Alternative.me Crypto Fear & Greed Index (daily 0-100 sentiment)
// 2. DeFiLlama Hacks API (timestamped exchange/DeFi exploits & $ losses)
// 3. Coinbase & Kraken Statuspages (public Atlassian Statuspage incident logs)

let cache = { data: null, timestamp: 0 };
const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

async function safeJson(url, timeoutMs = 4500) {
  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

function monthKeyFromUnix(sec) {
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');

  if (cache.data && Date.now() - cache.timestamp < CACHE_TTL) {
    return res.json(cache.data);
  }

  const [fngRaw, hacksRaw, cbStatus, krakenStatus] = await Promise.all([
    safeJson('https://api.alternative.me/fng/?limit=0&format=json', 6000),
    safeJson('https://api.llama.fi/hacks', 6000),
    safeJson('https://status.coinbase.com/api/v2/incidents.json'),
    safeJson('https://status.kraken.com/api/v2/incidents.json'),
  ]);

  // 1. Process Fear & Greed Index
  let fearGreedCurrent = null;
  const fearGreedByMonth = {};
  if (Array.isArray(fngRaw?.data) && fngRaw.data.length > 0) {
    const latest = fngRaw.data[0];
    fearGreedCurrent = {
      value: Number(latest.value),
      label: latest.value_classification || 'Neutral',
      timestamp: Number(latest.timestamp) * 1000,
    };

    const buckets = {};
    for (const item of fngRaw.data) {
      const mk = monthKeyFromUnix(Number(item.timestamp));
      const val = Number(item.value);
      if (!mk || Number.isNaN(val)) continue;
      if (!buckets[mk]) buckets[mk] = { sum: 0, count: 0 };
      buckets[mk].sum += val;
      buckets[mk].count += 1;
    }
    for (const [mk, b] of Object.entries(buckets)) {
      fearGreedByMonth[mk] = Math.round(b.sum / b.count);
    }
  }

  // 2. Process DeFiLlama Hacks
  const hacksByMonth = {};
  const hackDetailsByMonth = {};
  let totalHacks12mUsd = 0;
  let recentMajorHacks = [];
  if (Array.isArray(hacksRaw) && hacksRaw.length > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const oneYearAgoSec = nowSec - 365 * 24 * 60 * 60;

    const validHacks = hacksRaw
      .filter((h) => h && h.date && Number(h.amount) > 0)
      .map((h) => ({
        name: h.name || 'Unnamed Protocol',
        dateSec: Number(h.date),
        date: new Date(Number(h.date) * 1000).toISOString().slice(0, 10),
        month: monthKeyFromUnix(Number(h.date)),
        amountUsd: Number(h.amount),
        classification: h.classification || 'Exploit',
        technique: h.technique || 'Security Breach',
        source: h.source || null,
      }));

    const hackGroupsByMonth = {};
    for (const h of validHacks) {
      if (!h.month) continue;
      hacksByMonth[h.month] = (hacksByMonth[h.month] || 0) + h.amountUsd;
      if (h.month >= '2019-01') {
        if (!hackGroupsByMonth[h.month]) hackGroupsByMonth[h.month] = [];
        hackGroupsByMonth[h.month].push(h);
      }
      if (h.dateSec >= oneYearAgoSec) {
        totalHacks12mUsd += h.amountUsd;
      }
    }

    for (const [mk, list] of Object.entries(hackGroupsByMonth)) {
      list.sort((a, b) => b.amountUsd - a.amountUsd);
      hackDetailsByMonth[mk] = {
        count: list.length,
        totalUsd: Math.round(hacksByMonth[mk] || 0),
        top: list.slice(0, 3).map((item) => ({
          name: item.name,
          amountUsd: Math.round(item.amountUsd),
          date: item.date,
          classification: item.classification,
          technique: item.technique,
          source: item.source,
        })),
      };
    }

    // Combine recent significant hacks (>=$15M) and landmark mega-hacks (>=$150M since 2019)
    // so both the latest exploits and historic market-moving hacks appear in the impact ledger
    const recentTop = validHacks
      .filter((h) => h.month >= '2019-01' && h.amountUsd >= 15_000_000)
      .sort((a, b) => b.dateSec - a.dateSec)
      .slice(0, 18);
    const largestTop = validHacks
      .filter((h) => h.month >= '2019-01' && h.amountUsd >= 150_000_000)
      .sort((a, b) => b.amountUsd - a.amountUsd)
      .slice(0, 18);

    const seenHackKeys = new Set();
    recentMajorHacks = [...recentTop, ...largestTop]
      .filter((h) => {
        const key = `${h.name.toLowerCase()}|${h.date}`;
        if (seenHackKeys.has(key)) return false;
        seenHackKeys.add(key);
        return true;
      })
      .sort((a, b) => b.dateSec - a.dateSec);
  }

  // 3. Process Exchange Statuspages (Coinbase + Kraken)
  const parseIncidents = (raw, exchange) => {
    if (!Array.isArray(raw?.incidents)) return [];
    return raw.incidents.slice(0, 6).map((inc) => ({
      exchange,
      name: inc.name,
      impact: inc.impact || 'minor',
      status: inc.status || 'resolved',
      date: (inc.created_at || inc.updated_at || '').slice(0, 10),
      url: inc.shortlink || null,
    }));
  };

  const recentOutages = [
    ...parseIncidents(cbStatus, 'Coinbase'),
    ...parseIncidents(krakenStatus, 'Kraken'),
  ]
    .filter((i) => i.date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 8);

  const payload = {
    updatedAt: Date.now(),
    sourcesLive: {
      fearGreed: Boolean(fearGreedCurrent),
      defiLlamaHacks: Object.keys(hacksByMonth).length > 0,
      exchangeStatus: recentOutages.length > 0,
    },
    fearGreedCurrent,
    fearGreedByMonth,
    hacksByMonth,
    hackDetailsByMonth,
    totalHacks12mUsd: Math.round(totalHacks12mUsd),
    recentMajorHacks,
    recentOutages,
  };

  cache = { data: payload, timestamp: Date.now() };
  return res.json(payload);
}
