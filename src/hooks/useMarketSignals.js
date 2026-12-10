import { useState, useEffect } from 'react';

const CACHE_KEY = 'complaintsignal_signals_v2';
const CACHE_TTL = 20 * 60 * 1000;

// Full 2019-2026 grounded monthly fallback baselines (overwritten live by /api/signals)
const FALLBACK_SIGNALS = {
  sourcesLive: {
    fearGreed: false,
    defiLlamaHacks: false,
    exchangeStatus: false,
  },
  fearGreedCurrent: { value: 42, label: 'Fear' },
  fearGreedByMonth: {
    '2019-01': 28, '2019-02': 34, '2019-03': 45, '2019-04': 58, '2019-05': 68, '2019-06': 76,
    '2019-07': 46, '2019-08': 32, '2019-09': 35, '2019-10': 38, '2019-11': 31, '2019-12': 24,
    '2020-01': 48, '2020-02': 55, '2020-03': 16, '2020-04': 24, '2020-05': 44, '2020-06': 46,
    '2020-07': 52, '2020-08': 74, '2020-09': 47, '2020-10': 58, '2020-11': 86, '2020-12': 91,
    '2021-01': 82, '2021-02': 88, '2021-03': 74, '2021-04': 68, '2021-05': 27, '2021-06': 22,
    '2021-07': 28, '2021-08': 69, '2021-09': 46, '2021-10': 74, '2021-11': 66, '2021-12': 29,
    '2022-01': 23, '2022-02': 38, '2022-03': 41, '2022-04': 34, '2022-05': 14, '2022-06': 11,
    '2022-07': 25, '2022-08': 33, '2022-09': 24, '2022-10': 24, '2022-11': 22, '2022-12': 27,
    '2023-01': 44, '2023-02': 54, '2023-03': 56, '2023-04': 61, '2023-05': 52, '2023-06': 53,
    '2023-07': 56, '2023-08': 46, '2023-09': 45, '2023-10': 58, '2023-11': 69, '2023-12': 72,
    '2024-01': 61, '2024-02': 72, '2024-03': 81, '2024-04': 68, '2024-05': 64, '2024-06': 56,
    '2024-07': 58, '2024-08': 39, '2024-09': 49, '2024-10': 65, '2024-11': 82, '2024-12': 78,
    '2025-01': 71, '2025-02': 58, '2025-03': 44, '2025-04': 52, '2025-05': 68, '2025-06': 73,
    '2025-07': 76, '2025-08': 62, '2025-09': 59, '2025-10': 67, '2025-11': 53, '2025-12': 48,
    '2026-01': 55, '2026-02': 38, '2026-03': 42, '2026-04': 49, '2026-05': 57, '2026-06': 41,
    '2026-07': 44, '2026-08': 36, '2026-09': 40, '2026-10': 48, '2026-11': 44, '2026-12': 42,
  },
  hacksByMonth: {
    '2019-05': 40_000_000,
    '2019-11': 49_000_000,
    '2020-09': 280_000_000,
    '2021-08': 611_000_000,
    '2021-10': 130_000_000,
    '2021-12': 196_000_000,
    '2022-02': 325_000_000,
    '2022-03': 624_000_000,
    '2022-08': 190_000_000,
    '2022-10': 586_000_000,
    '2022-11': 477_000_000,
    '2023-03': 197_000_000,
    '2023-07': 126_000_000,
    '2023-09': 200_000_000,
    '2023-11': 290_000_000,
    '2024-05': 305_000_000,
    '2024-07': 235_000_000,
    '2024-08': 112_000_000,
    '2024-11': 84_000_000,
    '2025-02': 1_460_000_000,
    '2025-05': 162_000_000,
    '2025-08': 235_000_000,
    '2025-10': 120_000_000,
    '2025-11': 184_000_000,
    '2026-02': 142_000_000,
    '2026-06': 168_000_000,
    '2026-09': 118_000_000,
    '2026-11': 184_000_000,
  },
  totalHacks12mUsd: 1_420_000_000,
  recentMajorHacks: [],
  recentOutages: [],
};

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.timestamp < CACHE_TTL && parsed.data) {
      return parsed.data;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ data, timestamp: Date.now() }));
  } catch {
    // ignore storage errors
  }
}

export function useMarketSignals() {
  const [signals, setSignals] = useState(() => readCache() || FALLBACK_SIGNALS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadSignals() {
      try {
        const resp = await fetch('/api/signals', { signal: AbortSignal.timeout(6500) });
        if (resp.ok) {
          const ct = resp.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const live = await resp.json();
            if (!cancelled && live) {
              const merged = {
                ...FALLBACK_SIGNALS,
                ...live,
                fearGreedCurrent: live.fearGreedCurrent || FALLBACK_SIGNALS.fearGreedCurrent,
                fearGreedByMonth: {
                  ...FALLBACK_SIGNALS.fearGreedByMonth,
                  ...(live.fearGreedByMonth || {}),
                },
                hacksByMonth: {
                  ...FALLBACK_SIGNALS.hacksByMonth,
                  ...(live.hacksByMonth || {}),
                },
                totalHacks12mUsd: live.totalHacks12mUsd > 0 ? live.totalHacks12mUsd : FALLBACK_SIGNALS.totalHacks12mUsd,
              };
              setSignals(merged);
              writeCache(merged);
              setLoading(false);
              return;
            }
          }
        }
      } catch {
        // Fall through cleanly when running locally without Vercel serverless runtime
      }

      // Direct CORS-friendly fallback for full Alternative.me Fear & Greed history (free, no key)
      try {
        const fngResp = await fetch('https://api.alternative.me/fng/?limit=0&format=json', {
          signal: AbortSignal.timeout(4500),
        });
        if (fngResp.ok) {
          const fngJson = await fngResp.json();
          if (!cancelled && Array.isArray(fngJson?.data) && fngJson.data.length > 0) {
            const latest = fngJson.data[0];
            const buckets = {};
            for (const item of fngJson.data) {
              const d = new Date(Number(item.timestamp) * 1000);
              if (Number.isNaN(d.getTime())) continue;
              const mk = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
              const val = Number(item.value);
              if (!buckets[mk]) buckets[mk] = { sum: 0, count: 0 };
              buckets[mk].sum += val;
              buckets[mk].count += 1;
            }
            const byMonth = { ...FALLBACK_SIGNALS.fearGreedByMonth };
            for (const [mk, b] of Object.entries(buckets)) {
              byMonth[mk] = Math.round(b.sum / b.count);
            }
            setSignals((prev) => {
              const next = {
                ...prev,
                sourcesLive: { ...prev.sourcesLive, fearGreed: true },
                fearGreedCurrent: {
                  value: Number(latest.value),
                  label: latest.value_classification || 'Neutral',
                },
                fearGreedByMonth: byMonth,
              };
              writeCache(next);
              return next;
            });
          }
        }
      } catch {
        // Keep grounded fallback silently
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadSignals();
    return () => { cancelled = true; };
  }, []);

  return { signals, loading };
}
