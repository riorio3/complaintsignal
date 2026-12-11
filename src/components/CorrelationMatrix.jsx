import { useState, useMemo, useEffect } from 'react';
import regulatoryActions from '../data/regulatoryActions.json';
import marketEvents from '../data/marketEvents.json';
import aiClassifications from '../data/classifications.json';
import { formatCalendarDate, isFraudComplaint } from '../utils/dataProcessing';

const BADGE_CLASS = {
  HACK: 'cs-cat-hack',
  ENFORCEMENT: 'cs-cat-enforcement',
  POLICY: 'cs-cat-policy',
  OUTAGE: 'cs-cat-outage',
  MACRO: 'cs-cat-macro',
};

const FILTER_OPTIONS = [
  { key: 'ALL', label: 'All Signals' },
  { key: 'HACK', label: 'Hacks' },
  { key: 'ENFORCEMENT', label: 'Enforcement' },
  { key: 'POLICY', label: 'Policy / ETF' },
  { key: 'OUTAGE', label: 'Outages' },
  { key: 'MACRO', label: 'Macro / Crash' },
];

const INITIAL_ROWS = 10;

function formatUsdCompact(amount) {
  if (!amount) return '$0';
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${Math.round(amount / 1_000_000)}M`;
  return `$${Math.round(amount / 1_000)}K`;
}

function addDaysIso(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function shiftMonth(monthKey, deltaMonths) {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 7);
}

function findNearestDailyPrice(dailyPrices, targetIso, maxOffset = 3) {
  if (!dailyPrices) return null;
  if (dailyPrices[targetIso]) return dailyPrices[targetIso];
  for (let offset = 1; offset <= maxOffset; offset++) {
    const plus = dailyPrices[addDaysIso(targetIso, offset)];
    if (plus) return plus;
    const minus = dailyPrices[addDaysIso(targetIso, -offset)];
    if (minus) return minus;
  }
  return null;
}

function computePearson(pairs) {
  if (pairs.length < 3) return null;
  const n = pairs.length;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sx2 = 0;
  let sy2 = 0;
  for (const [x, y] of pairs) {
    sx += x;
    sy += y;
    sxy += x * y;
    sx2 += x * x;
    sy2 += y * y;
  }
  const denom = Math.sqrt((n * sx2 - sx * sx) * (n * sy2 - sy * sy));
  if (!denom || Number.isNaN(denom)) return null;
  return (n * sxy - sx * sy) / denom;
}

/**
 * Compute real BTC price move around an event date:
 * - Prefers exact 7-day move (T → T+7d) from live CoinGecko daily prices when inside the 365-day window.
 * - Falls back cleanly to monthly BTC move from historical priceData (nextMonth vs eventMonth for late-month
 *   events >= day 18, or eventMonth vs prevMonth for earlier events).
 */
function computeRealBtcMove(isoDate, dailyPrices, monthlyPriceMap) {
  if (!isoDate || isoDate.length < 10) return { pct: null, windowLabel: 'N/A' };

  const p0 = findNearestDailyPrice(dailyPrices, isoDate, 2);
  const p7 = p0 ? findNearestDailyPrice(dailyPrices, addDaysIso(isoDate, 7), 2) : null;
  if (p0 && p7) {
    const pct = Number((((p7 - p0) / p0) * 100).toFixed(1));
    return { pct, windowLabel: '7D live' };
  }

  const mk = isoDate.slice(0, 7);
  const day = Number(isoDate.slice(8, 10)) || 15;
  const cur = monthlyPriceMap.get(mk);
  const prev = monthlyPriceMap.get(shiftMonth(mk, -1));
  const next = monthlyPriceMap.get(shiftMonth(mk, 1));

  if (day >= 18 && cur && next) {
    return { pct: Number((((next - cur) / cur) * 100).toFixed(1)), windowLabel: 'Next-mo' };
  }
  if (cur && prev) {
    return { pct: Number((((cur - prev) / prev) * 100).toFixed(1)), windowLabel: 'Monthly' };
  }
  if (cur && next) {
    return { pct: Number((((next - cur) / cur) * 100).toFixed(1)), windowLabel: 'Next-mo' };
  }
  return { pct: null, windowLabel: 'N/A' };
}

/**
 * Compute real 30-day CFPB complaint volume change after an event date [T, T+30d)
 * compared against the preceding 30-day baseline [T-30d, T) using exact daily counts.
 */
function computeRealComplaintMove(isoDate, dailyCountMap, latestYmd) {
  if (!isoDate || isoDate.length < 10 || !latestYmd) {
    return { pct: null, display: 'N/A', before: 0, after: 0, pending: false };
  }

  const eventMs = Date.parse(`${isoDate}T12:00:00Z`);
  const latestMs = Date.parse(`${latestYmd}T12:00:00Z`);
  const elapsedDays = Math.floor((latestMs - eventMs) / (24 * 60 * 60 * 1000));

  // Within CFPB's ~15-day company review lag window, 30D post-event volume isn't finalized yet
  if (elapsedDays < 14) {
    return { pct: null, display: 'CFPB lag', before: 0, after: 0, pending: true };
  }

  const windowDays = Math.min(30, Math.max(14, elapsedDays));
  let before = 0;
  let after = 0;
  for (let i = 1; i <= windowDays; i++) {
    before += dailyCountMap.get(addDaysIso(isoDate, -i)) || 0;
  }
  for (let i = 0; i < windowDays; i++) {
    after += dailyCountMap.get(addDaysIso(isoDate, i)) || 0;
  }

  if (before === 0) {
    return { pct: null, display: after > 0 ? `${after} filings` : 'N/A', before, after, pending: false };
  }

  const pct = Math.round(((after - before) / before) * 100);
  const sign = pct > 0 ? '+' : '';
  return {
    pct,
    display: `${sign}${pct}%`,
    before,
    after,
    windowDays,
    pending: false,
  };
}

export function CorrelationMatrix({
  correlation,
  signals,
  rawData = [],
  priceData = [],
  dailyPrices = {},
  filters = {},
  latestDate = null,
}) {
  const [filterType, setFilterType] = useState('ALL');
  const [showAllRows, setShowAllRows] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState(null);

  useEffect(() => {
    if (!selectedEvent) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setSelectedEvent(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedEvent]);

  // Pre-index daily complaint counts and monthly price map once in O(N)
  const { dailyCountMap, monthlyPriceMap, latestYmd, sentimentFraudR } = useMemo(() => {
    const dCounts = new Map();
    const fraudByMonth = new Map();
    let newest = latestDate ? String(latestDate).slice(0, 10) : '';

    for (const c of rawData) {
      const ymd = (c.date_received || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
      dCounts.set(ymd, (dCounts.get(ymd) || 0) + 1);
      if (ymd > newest) newest = ymd;
      if (isFraudComplaint(c, aiClassifications)) {
        const mk = ymd.slice(0, 7);
        fraudByMonth.set(mk, (fraudByMonth.get(mk) || 0) + 1);
      }
    }

    const pMap = new Map();
    for (const p of priceData) {
      if (p.month && p.price > 0) pMap.set(p.month, p.price);
    }

    // Live Pearson r between monthly Fear & Greed sentiment and monthly fraud filings
    const fngMap = signals?.fearGreedByMonth || {};
    const pairs = [];
    const latestMonth = newest ? newest.slice(0, 7) : '';
    const latestDay = newest ? Number(newest.slice(8, 10)) : 31;
    for (const [mk, fCount] of fraudByMonth.entries()) {
      if (mk === latestMonth && latestDay < 25) continue;
      const fngVal = fngMap[mk];
      if (typeof fngVal === 'number' && fCount > 0) {
        pairs.push([fngVal, fCount]);
      }
    }

    return {
      dailyCountMap: dCounts,
      monthlyPriceMap: pMap,
      latestYmd: newest,
      sentimentFraudR: computePearson(pairs),
    };
  }, [rawData, priceData, signals?.fearGreedByMonth, latestDate]);

  // Build unified, 100% real data-driven event ledger from ALL sources:
  // 1. Live DeFiLlama major hacks (both recentMajorHacks & landmark monthly hacks >= $150M)
  // 2. All official SEC/DOJ/CFTC/CFPB/FTC/NYAG/OFAC enforcement actions
  // 3. All Policy/ETF & Macro/Crash milestones from marketEvents.json
  // 4. All live Coinbase & Kraken statuspage outages
  const { allRows, categoryCounts, summaryStats } = useMemo(() => {
    const rows = [];
    const seenKeys = new Set();

    const pushRow = (row) => {
      const key = `${row.type}|${row.date}|${row.event.toLowerCase().slice(0, 28)}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      const btcRes = computeRealBtcMove(row.date, dailyPrices, monthlyPriceMap);
      const compRes = computeRealComplaintMove(row.date, dailyCountMap, latestYmd);

      rows.push({
        ...row,
        btcMove: btcRes.pct,
        btcWindow: btcRes.windowLabel,
        compMovePct: compRes.pct,
        compMove: compRes.display,
        compBefore: compRes.before,
        compAfter: compRes.after,
        compWindowDays: compRes.windowDays || 30,
        compPending: compRes.pending,
      });
    };

    // 1. HACKS — merge live recentMajorHacks + landmark exploits from hackDetailsByMonth
    const hackCandidates = [];
    if (Array.isArray(signals?.recentMajorHacks)) {
      hackCandidates.push(...signals.recentMajorHacks);
    }
    if (signals?.hackDetailsByMonth) {
      for (const entry of Object.values(signals.hackDetailsByMonth)) {
        for (const h of entry?.top || []) {
          if (h.amountUsd >= 150_000_000) {
            hackCandidates.push(h);
          }
        }
      }
    }

    const seenHacks = new Set();
    const dedupedHacks = hackCandidates
      .filter((h) => h && h.name && h.date && h.amountUsd >= 15_000_000)
      .filter((h) => {
        const k = `${h.name.toLowerCase()}|${h.date}`;
        if (seenHacks.has(k)) return false;
        seenHacks.add(k);
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    for (const h of dedupedHacks) {
      const lossStr = formatUsdCompact(h.amountUsd);
      const vector = [h.technique, h.classification].filter((v) => v && v !== 'Unknown').join(' · ');
      const titleBase = /exploit|hack|drain/i.test(h.name) ? h.name : `${h.name} Exploit`;
      pushRow({
        id: `hack-${h.date}-${h.name}`,
        event: `${titleBase} (${lossStr})`,
        date: h.date,
        type: 'HACK',
        amountUsd: h.amountUsd,
        link: vector ? `${vector} — tracked live via DeFiLlama` : `Crypto security exploit (${lossStr}) tracked via DeFiLlama`,
        source: signals?.sourcesLive?.defiLlamaHacks ? 'DeFiLlama Hacks (Live)' : 'DeFiLlama Hacks',
        url: h.source || 'https://defillama.com/hacks',
        detail: `${h.name} suffered a ${lossStr} exploit on ${formatCalendarDate(h.date)}${
          vector ? ` (${vector})` : ''
        }. Comparing BTC price and CFPB consumer filings around this date shows how major security breaches spill into market drawdowns and exchange withdrawal complaints.`,
      });
    }

    // 2. ENFORCEMENT — all official federal/state actions from regulatoryActions.json
    const enfDates = new Set();
    for (const act of regulatoryActions) {
      enfDates.add(`${act.date.slice(0, 7)}|${act.target.toLowerCase()}`);
      pushRow({
        id: `enf-${act.date}-${act.agency}-${act.target}`,
        event: `${act.agency} vs. ${act.target}: ${act.action}`,
        date: act.date,
        type: 'ENFORCEMENT',
        link: act.description,
        source: `${act.agency} Official`,
        url: act.url || null,
        detail: `${act.agency} (${act.action}) targeting ${act.target} on ${formatCalendarDate(act.date)}: ${act.description}.`,
      });
    }

    // 3. POLICY / ETF, REGULATORY MILESTONES & MACRO / CRASH EVENTS from marketEvents.json
    const POLICY_KEYWORDS = /etf|legislation|legal tender|election|inauguration|paypal|tesla buys/i;
    for (const ev of marketEvents) {
      if (!ev.date) continue;
      // Skip duplicates already represented verbatim in regulatoryActions.json
      const mk = ev.date.slice(0, 7);
      if (
        ev.type === 'regulatory' &&
        (ev.event.includes('SEC Sues') || ev.event.includes('Binance $4.3B'))
      ) {
        continue;
      }

      let mappedType = null;
      if (ev.type === 'regulatory') {
        mappedType = /legislation/i.test(ev.event)
          ? 'POLICY'
          : /tax/i.test(ev.event)
            ? 'MACRO'
            : 'ENFORCEMENT';
      } else if (ev.type === 'positive' && POLICY_KEYWORDS.test(ev.event)) {
        mappedType = 'POLICY';
      } else if (ev.type === 'crash' || /halving/i.test(ev.event)) {
        mappedType = 'MACRO';
      }

      if (!mappedType) continue;
      if (mappedType === 'ENFORCEMENT' && enfDates.has(`${mk}|${ev.event.toLowerCase()}`)) continue;

      pushRow({
        id: `ev-${ev.date}-${ev.event}`,
        event: ev.event,
        date: ev.date,
        type: mappedType,
        link: ev.impact || ev.description,
        source: mappedType === 'POLICY' ? 'SEC / Federal Policy' : mappedType === 'ENFORCEMENT' ? 'SEC / Regulatory' : 'Market Catalyst Log',
        url: null,
        detail: `${ev.description} Observed consumer impact: ${ev.impact}`,
      });
    }

    // 4. OUTAGES — all live Coinbase & Kraken Statuspage incidents
    if (Array.isArray(signals?.recentOutages)) {
      for (const inc of signals.recentOutages) {
        if (!inc.date || !inc.name) continue;
        pushRow({
          id: `outage-${inc.date}-${inc.exchange}-${inc.name}`,
          event: `${inc.exchange} Incident: ${inc.name}`,
          date: inc.date,
          type: 'OUTAGE',
          link: `Impact: ${inc.impact} (${inc.status}) — tied to login & transfer friction`,
          source: `${inc.exchange} Statuspage (Live)`,
          url: inc.url || null,
          detail: `Public Atlassian Statuspage incident logged by ${inc.exchange} on ${formatCalendarDate(
            inc.date
          )}: "${inc.name}" (impact: ${inc.impact}, status: ${inc.status}).`,
        });
      }
    }

    // Synchronize ledger with active global date range filter
    const fromYmd = filters?.dateFrom || null;
    const toYmd = filters?.dateTo || null;
    const dateFiltered = rows
      .filter((r) => (!fromYmd || r.date >= fromYmd) && (!toYmd || r.date <= toYmd))
      .sort((a, b) => b.date.localeCompare(a.date));

    const effectiveRows = dateFiltered.length > 0 ? dateFiltered : rows.sort((a, b) => b.date.localeCompare(a.date));

    const counts = { ALL: effectiveRows.length, HACK: 0, ENFORCEMENT: 0, POLICY: 0, OUTAGE: 0, MACRO: 0 };
    for (const r of effectiveRows) {
      if (counts[r.type] !== undefined) counts[r.type] += 1;
    }

    // Compute live summary stats across the active events
    const majorHacks = effectiveRows.filter(
      (r) => r.type === 'HACK' && (r.amountUsd || 0) >= 100_000_000 && r.btcMove !== null
    );
    const avgHackBtc =
      majorHacks.length > 0
        ? Number((majorHacks.reduce((s, r) => s + r.btcMove, 0) / majorHacks.length).toFixed(1))
        : null;
    const majorHackComps = majorHacks.filter((r) => r.compMovePct !== null);
    const avgHackComp =
      majorHackComps.length > 0
        ? Math.round(majorHackComps.reduce((s, r) => s + r.compMovePct, 0) / majorHackComps.length)
        : null;

    const enfMoves = effectiveRows.filter((r) => r.type === 'ENFORCEMENT' && r.btcMove !== null);
    const polMoves = effectiveRows.filter((r) => r.type === 'POLICY' && r.btcMove !== null);
    const avgEnfBtc =
      enfMoves.length > 0
        ? Number((enfMoves.reduce((s, r) => s + r.btcMove, 0) / enfMoves.length).toFixed(1))
        : null;
    const avgPolBtc =
      polMoves.length > 0
        ? Number((polMoves.reduce((s, r) => s + r.btcMove, 0) / polMoves.length).toFixed(1))
        : null;

    return {
      allRows: effectiveRows,
      categoryCounts: counts,
      summaryStats: {
        majorHackCount: majorHacks.length,
        avgHackBtc,
        avgHackComp,
        enfCount: enfMoves.length,
        polCount: polMoves.length,
        avgEnfBtc,
        avgPolBtc,
      },
    };
  }, [signals, dailyPrices, monthlyPriceMap, dailyCountMap, latestYmd, filters?.dateFrom, filters?.dateTo]);

  const visibleRows = useMemo(
    () => allRows.filter((r) => filterType === 'ALL' || r.type === filterType),
    [allRows, filterType]
  );

  const displayedRows = showAllRows ? visibleRows : visibleRows.slice(0, INITIAL_ROWS);

  const rStr =
    correlation !== null && correlation !== undefined
      ? `${correlation >= 0 ? '+' : ''}${correlation.toFixed(2)}`
      : '—';

  const sentRStr =
    sentimentFraudR !== null
      ? `${sentimentFraudR >= 0 ? '+' : ''}${sentimentFraudR.toFixed(2)}`
      : '—';

  const hackStatStr =
    summaryStats.avgHackBtc !== null
      ? `${summaryStats.avgHackBtc >= 0 ? '+' : ''}${summaryStats.avgHackBtc}% BTC`
      : '—';

  const enfVsPolStr =
    summaryStats.avgEnfBtc !== null && summaryStats.avgPolBtc !== null
      ? `${summaryStats.avgEnfBtc >= 0 ? '+' : ''}${summaryStats.avgEnfBtc}% / ${
          summaryStats.avgPolBtc >= 0 ? '+' : ''
        }${summaryStats.avgPolBtc}%`
      : summaryStats.avgEnfBtc !== null
        ? `${summaryStats.avgEnfBtc >= 0 ? '+' : ''}${summaryStats.avgEnfBtc}% BTC`
        : '—';

  return (
    <section className="cs-section-card" aria-label="BTC Price Correlation and Catalyst Impact Matrix">
      <div className="cs-section-head-row">
        <div className="cs-section-title-inline">
          <h2 className="cs-section-heading">What Actually Moves BTC &amp; Complaints?</h2>
          <span className="cs-section-meta">
            Computed live across {allRows.length} tracked events &amp; {rawData.length.toLocaleString()} CFPB filings
          </span>
        </div>
      </div>

      <div className="cs-corr-grid">
        <article className="cs-corr-card">
          <div>
            <div className="cs-corr-card-top">
              <span className="cs-corr-card-label">BTC Price ↔ Complaints</span>
              <span className="cs-corr-tag blue">Live Pearson r</span>
            </div>
            <div className="cs-corr-stat">r = {rStr}</div>
            <p className="cs-corr-explain">
              Monthly correlation between BTC price and CFPB filings in the active timeframe as rallies and crashes drive withdrawal surges.
            </p>
          </div>
          <div className="cs-corr-source-foot">CFPB API + Coinbase / CoinGecko</div>
        </article>

        <article className="cs-corr-card">
          <div>
            <div className="cs-corr-card-top">
              <span className="cs-corr-card-label">Major Hacks ↔ BTC Move</span>
              <span className="cs-corr-tag pink">{summaryStats.majorHackCount} ≥$100M</span>
            </div>
            <div className="cs-corr-stat">{hackStatStr}</div>
            <p className="cs-corr-explain">
              Average BTC move across {summaryStats.majorHackCount} tracked ≥$100M exploits
              {summaryStats.avgHackComp !== null
                ? `, paired with ${summaryStats.avgHackComp >= 0 ? '+' : ''}${summaryStats.avgHackComp}% avg 30D CFPB filing change.`
                : ' tracked live via DeFiLlama.'}
            </p>
          </div>
          <div className="cs-corr-source-foot">DeFiLlama Hacks API + CFPB</div>
        </article>

        <article className="cs-corr-card">
          <div>
            <div className="cs-corr-card-top">
              <span className="cs-corr-card-label">Enforcement vs. Policy</span>
              <span className="cs-corr-tag">Avg BTC move</span>
            </div>
            <div className="cs-corr-stat">{enfVsPolStr}</div>
            <p className="cs-corr-explain">
              Average BTC move around {summaryStats.enfCount} federal/state enforcement actions vs. {summaryStats.polCount} pro-crypto policy &amp; ETF milestones.
            </p>
          </div>
          <div className="cs-corr-source-foot">SEC, DOJ, CFTC, CFPB + Policy Log</div>
        </article>

        <article className="cs-corr-card">
          <div>
            <div className="cs-corr-card-top">
              <span className="cs-corr-card-label">Sentiment ↔ Fraud Filings</span>
              <span className="cs-corr-tag mint">Monthly r</span>
            </div>
            <div className="cs-corr-stat">r = {sentRStr}</div>
            <p className="cs-corr-explain">
              Live correlation between monthly Fear &amp; Greed sentiment and CFPB fraud/scam filings across the selected window.
            </p>
          </div>
          <div className="cs-corr-source-foot">Alternative.me F&amp;G + CFPB Fraud</div>
        </article>
      </div>

      <div className="cs-impact-subhead">
        <div>
          <div className="cs-impact-subhead-title">Event-to-Price &amp; Complaint Impact Ledger</div>
          <div className="cs-section-meta" style={{ marginTop: 2 }}>
            Every tracked hack, federal action, policy milestone, outage, and macro shock matched to real BTC &amp; 30D CFPB shifts · Click any row
          </div>
        </div>
        <div className="cs-agency-pills" style={{ marginTop: 0 }}>
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`cs-agency-pill${filterType === opt.key ? ' active' : ''}`}
              onClick={() => {
                setFilterType(opt.key);
                setShowAllRows(false);
              }}
            >
              {opt.label} ({categoryCounts[opt.key] || 0})
            </button>
          ))}
        </div>
      </div>

      <div className="cs-table-scroll">
        <table className="cs-leaderboard">
          <thead>
            <tr>
              <th>Catalyst Event</th>
              <th>Type</th>
              <th>BTC Move</th>
              <th>30D Complaints</th>
              <th>Observed Connection</th>
              <th>Free Feed</th>
            </tr>
          </thead>
          <tbody>
            {displayedRows.map((ev) => {
              const hasBtc = ev.btcMove !== null && ev.btcMove !== undefined;
              const isPos = hasBtc && ev.btcMove >= 0;
              const compUp = ev.compMovePct !== null && ev.compMovePct > 0;
              const compDown = ev.compMovePct !== null && ev.compMovePct < 0;
              return (
                <tr key={ev.id} onClick={() => setSelectedEvent(ev)}>
                  <td>
                    <div className="cs-co-name">{ev.event}</div>
                    <div className="cs-co-legal">{formatCalendarDate(ev.date)}</div>
                  </td>
                  <td>
                    <span className={`cs-cat-pill ${BADGE_CLASS[ev.type] || 'cs-cat-macro'}`}>
                      {ev.type}
                    </span>
                  </td>
                  <td>
                    {hasBtc ? (
                      <div>
                        <span className={`cs-trend-cell ${isPos ? 'cs-trend-down' : 'cs-trend-up'}`}>
                          {isPos ? '+' : ''}{ev.btcMove}%
                        </span>
                        <div className="cs-co-legal">{ev.btcWindow}</div>
                      </div>
                    ) : (
                      <span style={{ color: 'var(--ink-muted)' }}>—</span>
                    )}
                  </td>
                  <td>
                    {ev.compPending ? (
                      <span className="cs-week-prelim-badge">CFPB lag</span>
                    ) : (
                      <span
                        className={`cs-trend-cell ${
                          compUp ? 'cs-trend-up' : compDown ? 'cs-trend-down' : ''
                        }`}
                      >
                        {ev.compMove}
                      </span>
                    )}
                  </td>
                  <td style={{ color: 'var(--ink-secondary)' }}>{ev.link}</td>
                  <td style={{ color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}>{ev.source}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {visibleRows.length > INITIAL_ROWS && (
        <button
          type="button"
          className="cs-show-more-btn"
          onClick={() => setShowAllRows((prev) => !prev)}
        >
          {showAllRows
            ? 'Show fewer events'
            : `Show all (${visibleRows.length - INITIAL_ROWS} more events)`}
        </button>
      )}

      {selectedEvent && (
        <div
          className="cs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="impactModalTitle"
          onClick={() => setSelectedEvent(null)}
        >
          <div className="cs-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="cs-modal-head">
              <div>
                <h3 id="impactModalTitle" className="cs-modal-title">{selectedEvent.event}</h3>
                <div className="cs-modal-sub">
                  {selectedEvent.type} · {formatCalendarDate(selectedEvent.date)} · Source: {selectedEvent.source}
                </div>
              </div>
              <button
                type="button"
                className="cs-modal-close"
                aria-label="Close modal"
                onClick={() => setSelectedEvent(null)}
              >
                Esc ✕
              </button>
            </div>
            <div className="cs-modal-body">
              <div className="cs-modal-metrics">
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">BTC Move ({selectedEvent.btcWindow})</div>
                  <div className="cs-modal-metric-val">
                    {selectedEvent.btcMove !== null
                      ? `${selectedEvent.btcMove >= 0 ? '+' : ''}${selectedEvent.btcMove}%`
                      : '—'}
                  </div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">
                    {selectedEvent.compPending
                      ? 'CFPB Window'
                      : `${selectedEvent.compWindowDays}D Complaints`}
                  </div>
                  <div className="cs-modal-metric-val">{selectedEvent.compMove}</div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Pre → Post Filings</div>
                  <div className="cs-modal-metric-val" style={{ fontSize: 13 }}>
                    {selectedEvent.compPending
                      ? 'Pending (~15d lag)'
                      : `${selectedEvent.compBefore.toLocaleString()} → ${selectedEvent.compAfter.toLocaleString()}`}
                  </div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Category</div>
                  <div className="cs-modal-metric-val" style={{ fontSize: 13 }}>{selectedEvent.type}</div>
                </div>
              </div>
              <div className="cs-complaint-item">
                <div className="cs-complaint-meta">
                  <span><strong>Observed Signal Link</strong></span>
                  <span>
                    {selectedEvent.url ? (
                      <a
                        className="cs-read-link"
                        href={selectedEvent.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Source Record ↗
                      </a>
                    ) : (
                      selectedEvent.source
                    )}
                  </span>
                </div>
                <p className="cs-complaint-text">{selectedEvent.detail}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
