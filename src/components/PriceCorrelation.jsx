import { useMemo, useState, useEffect } from 'react';
import { format, parseISO } from 'date-fns';
import marketEvents from '../data/marketEvents.json';
import regulatoryActions from '../data/regulatoryActions.json';

function computePearson(pairs) {
  if (pairs.length < 3) return null;
  const n = pairs.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  let sumY2 = 0;
  for (const [x, y] of pairs) {
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumX2 += x * x;
    sumY2 += y * y;
  }
  const denom = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
  if (!denom || Number.isNaN(denom)) return null;
  return (n * sumXY - sumX * sumY) / denom;
}

function formatUsdCompact(amount) {
  if (!amount) return '$0';
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${Math.round(amount / 1_000_000)}M`;
  return `$${Math.round(amount / 1_000)}K`;
}

function formatShortDate(iso) {
  if (!iso) return '';
  try {
    return format(parseISO(iso), 'MMM d');
  } catch {
    return iso;
  }
}

function getSentimentMeta(val) {
  if (val >= 75) {
    return {
      label: 'Extreme Greed',
      note: 'Retail euphoria typically precedes scam & onboarding spikes by 7–14 days.',
    };
  }
  if (val >= 55) {
    return {
      label: 'Greed',
      note: 'Elevated retail momentum driving higher trading volume & support load.',
    };
  }
  if (val <= 25) {
    return {
      label: 'Extreme Fear',
      note: 'Panic drawdowns often trigger withdrawal delays, freezes & loss filings.',
    };
  }
  if (val <= 40) {
    return {
      label: 'Fear',
      note: 'Risk-off sentiment with heightened liquidation & account-access inquiries.',
    };
  }
  return {
    label: 'Neutral',
    note: 'Balanced market sentiment with steady baseline exchange activity.',
  };
}

function inferPolicyAgency(ev) {
  const txt = `${ev.event || ''} ${ev.description || ''}`;
  if (/\bSEC\b/i.test(txt)) return 'SEC';
  if (/\bDOJ\b/i.test(txt)) return 'DOJ';
  if (/\bCFTC\b/i.test(txt)) return 'CFTC';
  if (/\bCFPB\b/i.test(txt)) return 'CFPB';
  if (/\bIRS\b|\btax\b/i.test(txt)) return 'IRS';
  if (/\bCongress\b|\blegislation\b|\bbill\b/i.test(txt)) return 'Congress';
  return 'Policy';
}

// Ranked landmark events across 2019-2026 (higher priority gets picked first when spacing pins)
const LANDMARK_PRIORITY = [
  'FTX Collapse Begins',
  'Bitcoin ETF Approved',
  'Bitcoin Hits $110K ATH',
  'Luna/UST Collapse',
  'SEC Sues Coinbase',
  'Bitcoin Breaks $100K',
  'Bitcoin Hits $69K ATH',
  'COVID Black Thursday',
  'Major Exchange Hack',
  'Stablecoin Legislation Passed',
  'Solana ETF Approved',
  '2026 Tax Season Begins',
  'Binance $4.3B Settlement',
  'Trump Election Victory',
  'China Crypto Crackdown',
];

const CHART_RANGES = [
  { label: 'All', value: 'all' },
  { label: '5Y', value: '5y' },
  { label: '2Y', value: '2y' },
  { label: '1Y', value: '1y' },
  { label: '6M', value: '6m' },
];

export function PriceCorrelation({
  trendData,
  priceData,
  currentPrice,
  signals,
  filters,
  latestDate,
  timeRange,
  onTimeRangeChange,
  onCorrelationComputed,
}) {
  const [activeLayers, setActiveLayers] = useState({
    complaints: true,
    sentiment: true,
    hacks: true,
    enforcement: true,
  });
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [pinnedIdx, setPinnedIdx] = useState(null);
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 600
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 600);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (pinnedIdx === null) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setPinnedIdx(null);
        setHoveredIdx(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pinnedIdx]);

  const toggleLayer = (key) => {
    setActiveLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Group ALL market events by YYYY-MM so every highlighted month surfaces full context
  const eventsByMonth = useMemo(() => {
    const map = {};
    for (const ev of marketEvents) {
      const mk = ev.date?.slice(0, 7);
      if (!mk) continue;
      if (!map[mk]) map[mk] = [];
      map[mk].push(ev);
    }
    return map;
  }, []);

  // Group detailed regulatory enforcement & policy actions by YYYY-MM (deduped against marketEvents)
  const enforcementDetailsByMonth = useMemo(() => {
    const map = {};
    for (const act of regulatoryActions) {
      const mk = act.date?.slice(0, 7);
      if (!mk) continue;
      if (!map[mk]) map[mk] = [];
      map[mk].push({
        agency: act.agency,
        target: act.target,
        action: act.action,
        description: act.description,
        date: act.date,
        url: act.url || null,
        fromEvent: false,
      });
    }
    for (const ev of marketEvents) {
      if (ev.type === 'regulatory') {
        const mk = ev.date?.slice(0, 7);
        if (!mk) continue;
        if (!map[mk] || map[mk].length === 0) {
          map[mk] = [
            {
              agency: inferPolicyAgency(ev),
              target: ev.event,
              action: 'Policy / Regulatory',
              description: ev.description,
              date: ev.date,
              url: null,
              fromEvent: true,
            },
          ];
        }
      }
    }
    return map;
  }, []);

  // Build unified monthly series STRICTLY synchronized with the active timeframe filter
  const { series, correlation, catalysts, hacksInRangeUsd, enfInRangeCount } = useMemo(() => {
    const compMap = new Map();
    for (const t of trendData || []) {
      compMap.set(t.month, t.count);
    }

    const priceMap = new Map();
    for (const p of priceData || []) {
      priceMap.set(p.month, p.price);
    }

    const fromMonth = filters?.dateFrom ? filters.dateFrom.slice(0, 7) : '2019-01';
    const toMonth = filters?.dateTo ? filters.dateTo.slice(0, 7) : null;

    // Union of complaint months and price months within the exact selected timeframe
    const displayMonths = Array.from(new Set([...compMap.keys(), ...priceMap.keys()]))
      .filter((m) => m >= '2019-01' && priceMap.has(m))
      .filter((m) => m >= fromMonth && (!toMonth || m <= toMonth))
      .sort();

    const latestYmd = latestDate ? String(latestDate).slice(0, 10) : '';
    const isTrailingPartial = (m, idx, c) => {
      if (idx !== displayMonths.length - 1 || displayMonths.length <= 4) return false;
      if (latestYmd && latestYmd.startsWith(m) && Number(latestYmd.slice(8, 10)) < 25) return true;
      return c > 0 && c < 25;
    };

    // Exclude partial final MTD month from correlation math if we have enough full months
    const overlapPairs = [];
    displayMonths.forEach((m, idx) => {
      const p = priceMap.get(m);
      const c = compMap.get(m);
      if (p > 0 && c > 0 && !isTrailingPartial(m, idx, c)) {
        overlapPairs.push([p, c]);
      }
    });
    const r = computePearson(overlapPairs);

    const fngMap = signals?.fearGreedByMonth || {};
    const hacksMap = signals?.hacksByMonth || {};
    const hackDetailsMap = signals?.hackDetailsByMonth || {};

    // Pick up to 6 well-spaced landmark catalysts inside the active window
    const minSpacing = Math.max(2, Math.floor(displayMonths.length / 8));
    const candidateEvents = [];
    const seenMonths = new Set();
    for (const title of LANDMARK_PRIORITY) {
      const ev = marketEvents.find((e) => e.event === title);
      if (!ev) continue;
      const mk = ev.date?.slice(0, 7);
      const idx = displayMonths.indexOf(mk);
      if (idx === -1 || seenMonths.has(mk)) continue;
      candidateEvents.push({ idx, mk, ev });
      seenMonths.add(mk);
    }
    if (candidateEvents.length < 4) {
      for (const ev of marketEvents) {
        const mk = ev.date?.slice(0, 7);
        const idx = displayMonths.indexOf(mk);
        if (idx === -1 || seenMonths.has(mk)) continue;
        candidateEvents.push({ idx, mk, ev });
        seenMonths.add(mk);
      }
    }

    const chosen = [];
    for (const cand of candidateEvents) {
      if (chosen.length >= 6) break;
      if (chosen.every((c) => Math.abs(c.idx - cand.idx) >= minSpacing)) {
        chosen.push(cand);
      }
    }
    chosen.sort((a, b) => a.idx - b.idx);

    const catalystByMonth = new Map();
    chosen.forEach((c, order) => {
      catalystByMonth.set(c.mk, { num: order + 1, ...c.ev });
    });

    let hacksSum = 0;
    let enfSum = 0;

    const built = displayMonths.map((mk, idx) => {
      const btc = priceMap.get(mk) || 0;
      const vol = compMap.get(mk) || 0;
      const fng = fngMap[mk] ?? 50;
      const hackUsd = hacksMap[mk] || 0;
      const hackInfo = hackDetailsMap[mk] || null;
      const enforcementItems = enforcementDetailsByMonth[mk] || [];
      const enf = enforcementItems.length;
      const monthEvents = eventsByMonth[mk] || [];
      const cat = catalystByMonth.get(mk) || null;
      const isPartial = isTrailingPartial(mk, idx, vol);

      hacksSum += hackUsd;
      enfSum += enf;

      let shortLabel = mk;
      try {
        shortLabel = format(parseISO(`${mk}-01`), "MMM ''yy");
      } catch {
        // fallback
      }
      return {
        month: mk,
        label: shortLabel,
        yearLabel: `'${mk.slice(2, 4)}`,
        btc,
        vol,
        fng,
        hackUsd,
        hackInfo,
        enf,
        enforcementItems,
        monthEvents,
        catalyst: cat,
        isPartial,
      };
    });

    const catList = [];
    built.forEach((d, idx) => {
      if (d.catalyst) {
        catList.push({ idx, ...d.catalyst });
      }
    });

    return {
      series: built,
      correlation: r,
      catalysts: catList,
      hacksInRangeUsd: hacksSum,
      enfInRangeCount: enfSum,
    };
  }, [trendData, priceData, signals, enforcementDetailsByMonth, eventsByMonth, filters?.dateFrom, filters?.dateTo, latestDate]);

  useEffect(() => {
    if (onCorrelationComputed) {
      onCorrelationComputed(correlation);
    }
  }, [correlation, onCorrelationComputed]);

  // Responsive SVG chart dimensions & dynamic scales
  const W = isMobile ? 420 : 1048;
  const H = isMobile ? 260 : 340;
  const padL = isMobile ? 40 : 56;
  const padR = isMobile ? 42 : 66;
  const padT = isMobile ? 24 : 28;
  const padB = isMobile ? 28 : 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const axisFontSize = isMobile ? 9.5 : 11;
  const headerFontSize = isMobile ? 9 : 10;

  const btcPrices = series.map((d) => d.btc).filter((v) => v > 0);
  const rawMaxBtc = btcPrices.length > 0 ? Math.max(...btcPrices) : 120000;
  const rawMinBtc = btcPrices.length > 0 ? Math.min(...btcPrices) : 0;
  const maxBtc = Math.ceil(rawMaxBtc / 20000) * 20000;
  const minBtc =
    rawMinBtc < 15000 ? 0 : Math.max(0, Math.floor((rawMinBtc * 0.85) / 10000) * 10000);
  const btcRange = Math.max(10000, maxBtc - minBtc);

  const rawMaxVol = Math.max(...series.map((d) => d.vol), 500);
  const maxVol = Math.ceil(rawMaxVol / 500) * 500;

  const xPos = (i) =>
    series.length <= 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
  const yBtc = (v) => padT + (1 - (v - minBtc) / btcRange) * plotH;
  const yVol = (v) => padT + plotH - (v / maxVol) * (plotH * 0.65);
  const yFng = (v) => padT + (1 - v / 100) * plotH;

  const btcTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(minBtc + btcRange * t));
  const volTicks =
    maxVol <= 500
      ? [0, 250, 500]
      : [0, 0.33, 0.66, 1].map((t) => Math.round((maxVol * t) / 100) * 100);

  const volPath = useMemo(() => {
    if (series.length === 0) return '';
    let path = `M ${xPos(0)} ${padT + plotH} `;
    series.forEach((d, i) => {
      path += `L ${xPos(i)} ${yVol(d.vol)} `;
    });
    path += `L ${xPos(series.length - 1)} ${padT + plotH} Z`;
    return path;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, maxVol, isMobile]);

  const btcPath = useMemo(() => {
    if (series.length === 0) return '';
    return series
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yBtc(d.btc)}`)
      .join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, minBtc, maxBtc, isMobile]);

  const fngPath = useMemo(() => {
    if (series.length === 0) return '';
    return series
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yFng(d.fng)}`)
      .join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, isMobile]);

  const safePinnedIdx = pinnedIdx !== null && pinnedIdx < series.length ? pinnedIdx : null;
  const safeHoveredIdx = hoveredIdx !== null && hoveredIdx < series.length ? hoveredIdx : null;
  // When pinned, keep selection locked while moving pointer to the inspector panel
  const activeIdx =
    safePinnedIdx !== null
      ? safePinnedIdx
      : safeHoveredIdx !== null
        ? safeHoveredIdx
        : series.length > 0
          ? series.length - 1
          : null;
  const activePoint = activeIdx !== null ? series[activeIdx] : null;
  const prevPoint = activeIdx !== null && activeIdx > 0 ? series[activeIdx - 1] : null;
  const isPinned = safePinnedIdx !== null;
  const isScrubbing = safeHoveredIdx !== null || isPinned;

  // Build color-coded signal breakdown cards for the top-right inspector panel
  const inspectorSignals = useMemo(() => {
    if (!activePoint) return [];
    const items = [];

    const hasEnfLayer = activeLayers.enforcement && activePoint.enforcementItems.length > 0;

    // 1. Market Events & Catalysts (Blue for milestones/positive, Coral for crashes)
    const primaryEvents = activePoint.monthEvents.filter((ev) => {
      if (ev.type === 'regulatory' && hasEnfLayer) return false;
      return true;
    });

    if (primaryEvents.length > 0) {
      const lead =
        (activePoint.catalyst &&
          primaryEvents.find((e) => e.event === activePoint.catalyst.event)) ||
        primaryEvents[0];
      const extraCount = primaryEvents.length - 1;
      const isCrash = lead.type === 'crash';
      const pinPrefix =
        activePoint.catalyst && activePoint.catalyst.event === lead.event
          ? `#${activePoint.catalyst.num} `
          : '';
      items.push({
        id: `ev-${lead.date}-${lead.event}`,
        tone: isCrash ? 'crash' : 'event',
        badge: `${pinPrefix}${isCrash ? 'CRASH' : 'EVENT'}`,
        title: `${lead.event}${extraCount > 0 ? ` (+${extraCount})` : ''}`,
        meta: formatShortDate(lead.date),
        detail: lead.description || lead.impact,
        url: null,
      });
    }

    // 2. Crypto Hacks (Pink — live DeFiLlama named exploits + fallback historical exploits)
    if (activeLayers.hacks && activePoint.hackUsd > 0) {
      const info = activePoint.hackInfo;
      if (info?.top?.length > 0) {
        const top0 = info.top[0];
        const extra = Math.max(0, (info.count || info.top.length) - 1);
        const method = top0.technique || top0.classification || 'Security Breach';
        const subText =
          extra > 0
            ? `${method} · ${formatUsdCompact(activePoint.hackUsd)} across ${info.count} exploits`
            : `${method}${top0.classification && top0.classification !== method ? ` · ${top0.classification}` : ''}`;
        items.push({
          id: `hack-${activePoint.month}`,
          tone: 'hack',
          badge: 'HACK',
          title: `${top0.name} · ${formatUsdCompact(top0.amountUsd)}${extra > 0 ? ` (+${extra})` : ''}`,
          meta: formatShortDate(top0.date),
          detail: subText,
          url: top0.source || null,
        });
      } else {
        items.push({
          id: `hack-sum-${activePoint.month}`,
          tone: 'hack',
          badge: 'HACK',
          title: `${formatUsdCompact(activePoint.hackUsd)} Crypto Exploit Losses`,
          meta: 'DeFiLlama',
          detail: 'Aggregate monthly DeFi & exchange hack losses logged via DeFiLlama.',
          url: null,
        });
      }
    }

    // 3. Regulatory Enforcement & Policy (Purple — exact agency, target & action)
    if (hasEnfLayer) {
      const list = activePoint.enforcementItems;
      const first = list[0];
      const pinPrefix =
        activePoint.catalyst && activePoint.catalyst.type === 'regulatory'
          ? `#${activePoint.catalyst.num} `
          : '';
      if (list.length === 1) {
        const startsWithAgency = first.target
          ?.toUpperCase()
          .startsWith(first.agency?.toUpperCase() || '');
        const heading = startsWithAgency ? first.target : `${first.agency} · ${first.target}`;
        const detail =
          first.action && first.action !== 'Policy / Regulatory'
            ? `${first.action} — ${first.description}`
            : first.description;
        items.push({
          id: `enf-${activePoint.month}`,
          tone: 'enforcement',
          badge: `${pinPrefix}${first.agency || 'ENF'}`,
          title: heading,
          meta: formatShortDate(first.date),
          detail,
          url: first.url || null,
        });
      } else {
        const targets = list.map((a) => a.target).join(' & ');
        const agencies = Array.from(new Set(list.map((a) => a.agency))).join('/');
        items.push({
          id: `enf-multi-${activePoint.month}`,
          tone: 'enforcement',
          badge: `${pinPrefix}${agencies}`,
          title: `${agencies} · ${targets} (${list.length} actions)`,
          meta: formatShortDate(first.date),
          detail: list.map((a) => a.description).join(' · '),
          url: first.url || null,
        });
      }
    }

    // 4. Sentiment Context (Mint — fills cleanly when < 3 special events occurred this month)
    if (activeLayers.sentiment && items.length < 3) {
      const sent = getSentimentMeta(activePoint.fng);
      items.push({
        id: `sent-${activePoint.month}`,
        tone: 'sentiment',
        badge: 'SENTIMENT',
        title: `Fear & Greed ${activePoint.fng} · ${sent.label}`,
        meta: '0–100',
        detail: sent.note,
        url: null,
      });
    }

    // 5. BTC & Complaints MoM Pulse (Blue — explains baseline price & filings in quiet months)
    if (items.length < 3) {
      const btcDiff =
        prevPoint && prevPoint.btc > 0
          ? ((activePoint.btc - prevPoint.btc) / prevPoint.btc) * 100
          : null;
      const volDiff =
        prevPoint && prevPoint.vol > 0 && !activePoint.isPartial
          ? ((activePoint.vol - prevPoint.vol) / prevPoint.vol) * 100
          : null;
      const btcMoveText =
        btcDiff !== null ? ` (${btcDiff >= 0 ? '+' : ''}${btcDiff.toFixed(1)}%)` : '';
      const volMoveText =
        activePoint.isPartial
          ? ' MTD'
          : volDiff !== null
            ? ` (${volDiff >= 0 ? '+' : ''}${Math.round(volDiff)}%)`
            : '';

      const noSpecialSignals =
        primaryEvents.length === 0 && activePoint.hackUsd === 0 && !hasEnfLayer;
      const detailNote = activePoint.isPartial
        ? 'Partial month-to-date filings; scrub earlier months for full monthly totals.'
        : noSpecialSignals
          ? 'No major hacks or federal enforcement actions logged this month.'
          : 'Monthly BTC close paired with CFPB consumer complaint filings.';

      items.push({
        id: `pulse-${activePoint.month}`,
        tone: 'pulse',
        badge: 'BTC / CFPB',
        title: `BTC $${activePoint.btc.toLocaleString()}${btcMoveText}${
          activeLayers.complaints
            ? ` · ${activePoint.vol.toLocaleString()}${activePoint.isPartial ? volMoveText : ` filings${volMoveText}`}`
            : ''
        }`,
        meta: activePoint.label,
        detail: detailNote,
        url: null,
      });
    }

    return items.slice(0, 3);
  }, [activePoint, prevPoint, activeLayers]);

  const spotDisplay = currentPrice?.price || (series.length ? series[series.length - 1].btc : 0);
  const fngNow = signals?.fearGreedCurrent || { value: 42, label: 'Fear' };
  const rDisplay = correlation !== null ? correlation.toFixed(2) : '—';
  const rStrength =
    correlation === null
      ? 'Insufficient overlap'
      : correlation >= 0.6
        ? 'Strong positive correlation'
        : correlation >= 0.35
          ? 'Moderate positive correlation'
          : correlation <= -0.35
            ? 'Inverse correlation'
            : 'Weak / mixed correlation';

  // Smart X-axis labeling: clean Year ticks for multi-year (> 28 months), clean MMM 'yy ticks for <= 28 months
  const isMultiYear = series.length > 28;
  const monthStep = isMobile
    ? series.length > 18 ? 6 : series.length > 10 ? 3 : 2
    : series.length > 18 ? 3 : series.length > 10 ? 2 : 1;
  const getXAxisText = (d, i) => {
    if (isMultiYear) {
      const yr = Number(d.month.slice(0, 4));
      if (isMobile) {
        if (i === 0) return `'${d.month.slice(2, 4)}`;
        if (d.month.endsWith('-01') && yr % 2 === 1) return `'${d.month.slice(2, 4)}`;
        if (i === series.length - 1) return `'${d.month.slice(2, 4)}`;
        return null;
      }
      if (d.month.endsWith('-01') || i === 0) return d.month.slice(0, 4);
      if (i === series.length - 1 && !d.month.endsWith('-01') && !d.month.endsWith('-02')) {
        return d.label;
      }
      return null;
    }
    if (i === series.length - 1) return d.label;
    if (monthStep > 1 && i >= series.length - monthStep) return null;
    return i % monthStep === 0 ? d.label : null;
  };

  // Scale hack marker threshold cleanly so 8-year views spotlight mega-hacks while zoomed views show finer events
  const hackDotThreshold = series.length > 48 ? 150_000_000 : series.length > 24 ? 100_000_000 : 50_000_000;
  const rangeSpanText =
    series.length > 1 ? `${series[0].label} – ${series[series.length - 1].label}` : '';
  const hacksPillLabel =
    timeRange === 'all'
      ? 'All-Time Hacks'
      : timeRange === 'custom'
        ? 'Hacks in Range'
        : `${timeRange.toUpperCase()} Hacks`;

  return (
    <section className="cs-section-card" aria-label="BTC Price versus Complaint Volume and Catalysts">
      <div className="cs-chart-top-grid">
        {/* Left Column: Title, Legend, Live Metrics, Timeframe & Layer Controls */}
        <div className="cs-chart-top-left">
          <div className="cs-chart-title-block">
            <div className="cs-chart-title-group">
              <h2 className="cs-chart-title">BTC Price vs. Complaints, Hacks, Enforcement &amp; Sentiment</h2>
              <span className="cs-corr-badge">
                <strong>r = {rDisplay}</strong> · {rStrength}
                {rangeSpanText ? (
                  <>
                    {' '}
                    <span className="cs-nowrap">({rangeSpanText})</span>
                  </>
                ) : null}
              </span>
            </div>
            <div className="cs-chart-legend">
              <span className="cs-legend-item"><span className="cs-legend-line" />BTC Price</span>
              <span className="cs-legend-item"><span className="cs-legend-block" />Complaints</span>
              <span className="cs-legend-item"><span className="cs-legend-dashed" />Fear &amp; Greed</span>
              <span className="cs-legend-item"><span className="cs-legend-dot-pink" />Hack Loss ($M)</span>
              <span className="cs-legend-item"><span className="cs-legend-dot-purple" />Enforcement</span>
            </div>
          </div>

          <div className="cs-live-metrics-group">
            <div className="cs-live-price-wrap">
              <span className="cs-live-price">
                {spotDisplay ? `$${spotDisplay.toLocaleString()}` : '—'}
              </span>
              <span className="cs-live-label">Live BTC</span>
            </div>
            <span className="cs-live-sub-pill">
              Fear &amp; Greed <strong className="cs-accent-mint">{fngNow.value} · {fngNow.label}</strong>
            </span>
            <span className="cs-live-sub-pill">
              {hacksPillLabel}{' '}
              <strong className="cs-accent-pink">{formatUsdCompact(hacksInRangeUsd)}</strong>
            </span>
            <span className="cs-live-sub-pill">
              Actions <strong className="cs-accent-blue">{enfInRangeCount} Tracked</strong>
            </span>
          </div>

          <div className="cs-chart-controls-right">
            {/* Synchronized Chart Timeframe Adjuster */}
            <div className="cs-segmented" role="group" aria-label="Chart Timeframe Adjuster">
              {CHART_RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  aria-pressed={timeRange === r.value}
                  className={`cs-seg-btn${timeRange === r.value ? ' active' : ''}`}
                  onClick={() => {
                    setHoveredIdx(null);
                    setPinnedIdx(null);
                    onTimeRangeChange(r.value);
                  }}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <div className="cs-layer-toggles" role="group" aria-label="Toggle Chart Signal Layers">
              {[
                { key: 'complaints', label: 'Complaints', color: '#566078' },
                { key: 'sentiment', label: 'Fear & Greed', color: '#43dca4' },
                { key: 'hacks', label: 'Hacks', color: '#ff7a9f' },
                { key: 'enforcement', label: 'Enforcement', color: '#b2a8f0' },
              ].map((l) => (
                <button
                  key={l.key}
                  type="button"
                  className={`cs-layer-btn${activeLayers[l.key] ? ' active' : ''}`}
                  onClick={() => toggleLayer(l.key)}
                >
                  <span className="cs-layer-dot" style={{ background: l.color }} />
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Top-Right Non-Blocking Highlighted Month Signal Inspector */}
        {activePoint && (
          <div className="cs-month-inspector-wrap">
            <aside
              className={`cs-month-inspector${isScrubbing ? ' active' : ''}${isPinned ? ' pinned' : ''}`}
              aria-label="Highlighted Month Event and Signal Details"
              aria-live="polite"
            >
              <div className="cs-inspector-head">
                <div className="cs-inspector-head-left">
                  <span className="cs-scrub-month">
                    {activePoint.label}{activePoint.isPartial ? ' · MTD' : ''}
                  </span>
                  <span className="cs-inspector-title">
                    {isPinned
                      ? 'Pinned Month'
                      : safeHoveredIdx !== null
                        ? 'Highlighted Signals'
                        : 'Latest Signals'}
                  </span>
                </div>
                {isPinned ? (
                  <button
                    type="button"
                    className="cs-inspector-unpin"
                    onClick={() => {
                      setPinnedIdx(null);
                      setHoveredIdx(null);
                    }}
                    title="Unlock pinned month (Esc)"
                  >
                    Unpin ×
                  </button>
                ) : (
                  <span className="cs-inspector-hint">
                    {safeHoveredIdx !== null ? 'Click chart to pin' : 'Hover chart to inspect'}
                  </span>
                )}
              </div>

              <div className={`cs-inspector-list${inspectorSignals.length <= 2 ? ' spacious' : ''}`}>
                {inspectorSignals.map((item) => (
                  <div key={item.id} className={`cs-inspector-row cs-tone-${item.tone}`}>
                    <div className="cs-inspector-row-top">
                      <span className={`cs-inspector-tag cs-tone-${item.tone}`}>
                        <span className="cs-inspector-dot" />
                        {item.badge}
                      </span>
                      <span className="cs-inspector-row-title" title={item.title}>
                        {item.url && isPinned ? (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cs-inspector-link"
                          >
                            {item.title} ↗
                          </a>
                        ) : (
                          item.title
                        )}
                      </span>
                      {item.meta && <span className="cs-inspector-row-meta">{item.meta}</span>}
                    </div>
                    <p className="cs-inspector-row-desc" title={item.detail}>
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Dedicated Non-Blocking Inline Numerical Scrub Bar */}
      {activePoint && (
        <div
          className={`cs-scrub-bar${isScrubbing ? ' active' : ''}`}
          role="status"
          aria-live="polite"
        >
          <div className="cs-scrub-metrics">
            <span className="cs-scrub-month">
              {activePoint.label}{activePoint.isPartial ? ' · MTD' : ''}
            </span>
            <span className="cs-scrub-item">
              BTC <strong style={{ color: '#95b9e8' }}>${activePoint.btc.toLocaleString()}</strong>
            </span>
            {activeLayers.complaints && (
              <span className="cs-scrub-item">
                Complaints <strong>{activePoint.vol.toLocaleString()}</strong>
              </span>
            )}
            {activeLayers.sentiment && (
              <span className="cs-scrub-item">
                Fear &amp; Greed{' '}
                <strong style={{ color: '#43dca4' }}>
                  {activePoint.fng} · {getSentimentMeta(activePoint.fng).label}
                </strong>
              </span>
            )}
            {activeLayers.hacks && (
              <span className="cs-scrub-item">
                Hacks{' '}
                <strong style={{ color: activePoint.hackUsd > 0 ? '#ff7a9f' : '#888888' }}>
                  {activePoint.hackUsd > 0 ? formatUsdCompact(activePoint.hackUsd) : '$0'}
                </strong>
              </span>
            )}
            {activeLayers.enforcement && activePoint.enf > 0 && (
              <span className="cs-scrub-item">
                Enforcement{' '}
                <strong style={{ color: '#b2a8f0' }}>
                  {activePoint.enf} {activePoint.enf === 1 ? 'action' : 'actions'}
                </strong>
              </span>
            )}
          </div>

          <span className="cs-scrub-hint">
            {isPinned
              ? 'Pinned · Click chart or press Esc to unlock'
              : safeHoveredIdx !== null
                ? 'Details live in top-right panel · Click to pin'
                : 'Hover chart to inspect events, hacks & enforcement'}
          </span>
        </div>
      )}

      <div
        className="cs-chart-stage"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <svg
          className="cs-chart-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Multi-signal chart comparing BTC price against monthly consumer complaints, Fear and Greed sentiment, crypto hacks, and regulatory enforcement"
        >
          <text x={padL - 8} y="13" textAnchor="end" fill="#666666" fontSize={headerFontSize}>
            BTC
          </text>
          <text x={W - 4} y="13" textAnchor="end" fill="#666666" fontSize={headerFontSize}>
            Complaints
          </text>

          {btcTicks.map((val) => {
            const y = yBtc(val);
            return (
              <g key={`btc-${val}`}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#232323" strokeWidth="1" />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fill="#888888" fontSize={axisFontSize}>
                  ${Math.round(val / 1000)}K
                </text>
              </g>
            );
          })}

          {volTicks.map((val) => {
            const y = yVol(val);
            return (
              <text
                key={`vol-${val}`}
                x={W - padR + 8}
                y={y + 3.5}
                textAnchor="start"
                fill="#888888"
                fontSize={axisFontSize}
              >
                {val.toLocaleString()}
              </text>
            );
          })}

          {activeLayers.complaints && volPath && (
            <path d={volPath} fill="#20232a" stroke="#2f3543" strokeWidth="1" />
          )}

          {activeLayers.sentiment && fngPath && (
            <path
              d={fngPath}
              fill="none"
              stroke="#43dca4"
              strokeOpacity="0.6"
              strokeWidth="1.4"
              strokeDasharray="4 4"
              strokeLinecap="round"
            />
          )}

          {activeLayers.enforcement &&
            series.map((d, i) => {
              if (!d.enf) return null;
              const isSelectedBar = isScrubbing && activeIdx === i;
              const h = 6 + d.enf * 5;
              const w = series.length > 48 ? (isSelectedBar ? 5.5 : 4) : (isSelectedBar ? 7.5 : 6);
              return (
                <rect
                  key={`enf-${d.month}`}
                  x={xPos(i) - w / 2}
                  y={padT + plotH - h}
                  width={w}
                  height={h}
                  rx="1.5"
                  fill="#b2a8f0"
                  fillOpacity={isSelectedBar ? '1' : '0.72'}
                  stroke={isSelectedBar ? '#ffffff' : 'none'}
                  strokeWidth={isSelectedBar ? '0.9' : '0'}
                />
              );
            })}

          {btcPath && (
            <path
              d={btcPath}
              fill="none"
              stroke="#95b9e8"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {activeLayers.hacks &&
            series.map((d, i) => {
              if (d.hackUsd < hackDotThreshold) return null;
              const isSelectedDot = isScrubbing && activeIdx === i;
              const r = d.hackUsd >= 400_000_000 ? 6 : d.hackUsd >= 200_000_000 ? 5 : 4;
              return (
                <circle
                  key={`hack-${d.month}`}
                  cx={xPos(i)}
                  cy={yVol(d.vol)}
                  r={isSelectedDot ? r + 1.4 : r}
                  fill="#ff7a9f"
                  fillOpacity={isSelectedDot ? '1' : '0.88'}
                  stroke={isSelectedDot ? '#ffffff' : '#090809'}
                  strokeWidth={isSelectedDot ? '1.8' : '1.4'}
                />
              );
            })}

          {/* Crisp non-blocking vertical crosshair + active point highlights */}
          {isScrubbing && activeIdx !== null && series[activeIdx] && (
            <g pointerEvents="none">
              <line
                x1={xPos(activeIdx)}
                y1={padT}
                x2={xPos(activeIdx)}
                y2={padT + plotH}
                stroke={isPinned ? '#6b7794' : '#4a5266'}
                strokeWidth="1"
                strokeDasharray={isPinned ? '4 2' : '3 3'}
              />
              <circle
                cx={xPos(activeIdx)}
                cy={yBtc(series[activeIdx].btc)}
                r="5.5"
                fill="#090809"
                stroke="#95b9e8"
                strokeWidth="2"
              />
              {activeLayers.complaints && (
                <circle
                  cx={xPos(activeIdx)}
                  cy={yVol(series[activeIdx].vol)}
                  r="4"
                  fill="#ffffff"
                  stroke="#090809"
                  strokeWidth="1.5"
                />
              )}
              {activeLayers.hacks && series[activeIdx].hackUsd > 0 && (
                <circle
                  cx={xPos(activeIdx)}
                  cy={yVol(series[activeIdx].vol)}
                  r={series[activeIdx].hackUsd >= hackDotThreshold ? 9.5 : 6.5}
                  fill="rgba(255, 122, 159, 0.2)"
                  stroke="#ff7a9f"
                  strokeWidth="1.4"
                />
              )}
              {activeLayers.sentiment && (
                <circle
                  cx={xPos(activeIdx)}
                  cy={yFng(series[activeIdx].fng)}
                  r="3.5"
                  fill="#43dca4"
                  stroke="#090809"
                  strokeWidth="1.2"
                />
              )}
            </g>
          )}

          {series.map((d, i) => {
            const x = xPos(i);
            const y = yBtc(d.btc);
            const sliceW = series.length > 1 ? plotW / (series.length - 1) : plotW;
            const isActive = isScrubbing && activeIdx === i;
            const tickText = getXAxisText(d, i);
            return (
              <g key={d.month}>
                {tickText && (
                  <text
                    x={x}
                    y={H - 8}
                    textAnchor="middle"
                    fill={isActive ? '#ffffff' : '#777777'}
                    fontWeight={isActive ? '700' : '400'}
                    fontSize={axisFontSize}
                  >
                    {tickText}
                  </text>
                )}
                {d.catalyst && (
                  <g
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => {
                      if (!isPinned) setHoveredIdx(i);
                    }}
                    onClick={() => setPinnedIdx((prev) => (prev === i ? null : i))}
                  >
                    <circle
                      cx={x}
                      cy={y}
                      r={isActive ? '9.5' : '8'}
                      fill="#101012"
                      stroke={isActive ? '#43dca4' : '#95b9e8'}
                      strokeWidth={isActive ? '2' : '1.5'}
                    />
                    <text x={x} y={y + 3.5} textAnchor="middle" fill="#ffffff" fontSize="9" fontWeight="700">
                      {d.catalyst.num}
                    </text>
                  </g>
                )}
                <rect
                  x={x - sliceW / 2}
                  y={padT}
                  width={Math.max(sliceW, 6)}
                  height={plotH}
                  fill="transparent"
                  style={{ cursor: 'crosshair' }}
                  onMouseEnter={() => {
                    if (!isPinned) setHoveredIdx(i);
                  }}
                  onClick={() => setPinnedIdx((prev) => (prev === i ? null : i))}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {catalysts.length > 0 && (
        <div className="cs-catalyst-strip" aria-label="Market and Regulatory Catalysts">
          <span className="cs-catalyst-label">Key Catalysts:</span>
          {catalysts.map((cat) => (
            <button
              key={cat.event}
              type="button"
              className={`cs-catalyst-chip${isScrubbing && activeIdx === cat.idx ? ' active' : ''}`}
              onMouseEnter={() => {
                if (!isPinned) setHoveredIdx(cat.idx);
              }}
              onMouseLeave={() => {
                if (!isPinned) setHoveredIdx(null);
              }}
              onClick={() => setPinnedIdx((prev) => (prev === cat.idx ? null : cat.idx))}
            >
              <span className="cs-catalyst-num">{cat.num}</span>
              {cat.event}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
