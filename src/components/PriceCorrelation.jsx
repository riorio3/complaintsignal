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
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 600
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 600);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const toggleLayer = (key) => {
    setActiveLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Count regulatory enforcement actions by YYYY-MM
  const enforcementByMonth = useMemo(() => {
    const map = {};
    for (const act of regulatoryActions) {
      const mk = act.date?.slice(0, 7);
      if (mk) map[mk] = (map[mk] || 0) + 1;
    }
    for (const ev of marketEvents) {
      if (ev.type === 'regulatory') {
        const mk = ev.date?.slice(0, 7);
        if (mk) map[mk] = Math.max(map[mk] || 0, 1);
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

    // Exclude partial final MTD month (< 25 complaints) from correlation math if we have enough full months
    const overlapPairs = [];
    displayMonths.forEach((m, idx) => {
      const p = priceMap.get(m);
      const c = compMap.get(m);
      const isPartialFinal = idx === displayMonths.length - 1 && c < 25 && displayMonths.length > 4;
      if (p > 0 && c > 0 && !isPartialFinal) {
        overlapPairs.push([p, c]);
      }
    });
    const r = computePearson(overlapPairs);

    const fngMap = signals?.fearGreedByMonth || {};
    const hacksMap = signals?.hacksByMonth || {};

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
    // Also add fallback events from marketEvents if fewer than 4 matched in a narrow window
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
      const enf = enforcementByMonth[mk] || 0;
      const cat = catalystByMonth.get(mk) || null;
      const isPartial = idx === displayMonths.length - 1 && vol > 0 && vol < 25 && displayMonths.length > 4;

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
        enf,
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
  }, [trendData, priceData, signals, enforcementByMonth, filters?.dateFrom, filters?.dateTo]);

  useEffect(() => {
    if (onCorrelationComputed) {
      onCorrelationComputed(correlation);
    }
  }, [correlation, onCorrelationComputed]);

  // Responsive SVG chart dimensions & dynamic scales (crisp native sizing on mobile & desktop)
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
  const volTicks = [0, 0.33, 0.66, 1].map((t) => Math.round((maxVol * t) / 100) * 100);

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

  const safeHoveredIdx = hoveredIdx !== null && hoveredIdx < series.length ? hoveredIdx : null;
  const activePoint = safeHoveredIdx !== null ? series[safeHoveredIdx] : series[series.length - 1] || null;
  const isScrubbing = safeHoveredIdx !== null;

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
      <div className="cs-chart-header">
        <div className="cs-chart-title-group">
          <h2 className="cs-chart-title">BTC Price vs. Complaints, Hacks, Enforcement &amp; Sentiment</h2>
          <span className="cs-corr-badge">
            <strong>r = {rDisplay}</strong> · {rStrength}
            {rangeSpanText ? ` (${rangeSpanText})` : ''}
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

      <div className="cs-chart-live-readout">
        <div className="cs-live-metrics-group">
          <div>
            <span className="cs-live-price">
              {spotDisplay ? `$${spotDisplay.toLocaleString()}` : '—'}
            </span>
            <span className="cs-live-label">Live BTC · Coinbase / CoinGecko</span>
          </div>
          <span className="cs-live-sub-pill">
            Fear &amp; Greed <strong className="cs-accent-mint">{fngNow.value} · {fngNow.label}</strong>
          </span>
          <span className="cs-live-sub-pill">
            {hacksPillLabel}{' '}
            <strong className="cs-accent-pink">{formatUsdCompact(hacksInRangeUsd)}</strong>
          </span>
          <span className="cs-live-sub-pill">
            Actions in Range <strong className="cs-accent-blue">{enfInRangeCount} Tracked</strong>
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

      {/* Dedicated Non-Blocking Hover / Scrub Readout Bar */}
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
                  {activePoint.fng} · {activePoint.fng >= 70 ? 'Greed' : activePoint.fng <= 35 ? 'Fear' : 'Neutral'}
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

          {activePoint.catalyst ? (
            <span className="cs-scrub-catalyst">
              {activePoint.catalyst.num} · {activePoint.catalyst.event}
            </span>
          ) : (
            <span className="cs-scrub-hint">
              {isScrubbing ? 'Inspecting monthly snapshot' : 'Hover chart to scrub monthly signals'}
            </span>
          )}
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
              const h = 6 + d.enf * 5;
              const w = series.length > 48 ? 4 : 6;
              return (
                <rect
                  key={`enf-${d.month}`}
                  x={xPos(i) - w / 2}
                  y={padT + plotH - h}
                  width={w}
                  height={h}
                  rx="1.5"
                  fill="#b2a8f0"
                  fillOpacity="0.72"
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
              const r = d.hackUsd >= 400_000_000 ? 6 : d.hackUsd >= 200_000_000 ? 5 : 4;
              return (
                <circle
                  key={`hack-${d.month}`}
                  cx={xPos(i)}
                  cy={yVol(d.vol)}
                  r={r}
                  fill="#ff7a9f"
                  fillOpacity="0.88"
                  stroke="#090809"
                  strokeWidth="1.4"
                />
              );
            })}

          {/* Crisp non-blocking vertical crosshair + active point highlights */}
          {safeHoveredIdx !== null && series[safeHoveredIdx] && (
            <g pointerEvents="none">
              <line
                x1={xPos(safeHoveredIdx)}
                y1={padT}
                x2={xPos(safeHoveredIdx)}
                y2={padT + plotH}
                stroke="#4a5266"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={xPos(safeHoveredIdx)}
                cy={yBtc(series[safeHoveredIdx].btc)}
                r="5.5"
                fill="#090809"
                stroke="#95b9e8"
                strokeWidth="2"
              />
              {activeLayers.complaints && (
                <circle
                  cx={xPos(safeHoveredIdx)}
                  cy={yVol(series[safeHoveredIdx].vol)}
                  r="4"
                  fill="#ffffff"
                  stroke="#090809"
                  strokeWidth="1.5"
                />
              )}
              {activeLayers.sentiment && (
                <circle
                  cx={xPos(safeHoveredIdx)}
                  cy={yFng(series[safeHoveredIdx].fng)}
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
            const isHovered = safeHoveredIdx === i;
            const tickText = getXAxisText(d, i);
            return (
              <g key={d.month}>
                {tickText && (
                  <text
                    x={x}
                    y={H - 8}
                    textAnchor="middle"
                    fill={isHovered ? '#ffffff' : '#777777'}
                    fontWeight={isHovered ? '700' : '400'}
                    fontSize={axisFontSize}
                  >
                    {tickText}
                  </text>
                )}
                {d.catalyst && (
                  <g style={{ cursor: 'pointer' }} onMouseEnter={() => setHoveredIdx(i)}>
                    <circle
                      cx={x}
                      cy={y}
                      r={isHovered ? '9.5' : '8'}
                      fill="#101012"
                      stroke={isHovered ? '#43dca4' : '#95b9e8'}
                      strokeWidth={isHovered ? '2' : '1.5'}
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
                  onMouseEnter={() => setHoveredIdx(i)}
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
              className={`cs-catalyst-chip${safeHoveredIdx === cat.idx ? ' active' : ''}`}
              onMouseEnter={() => setHoveredIdx(cat.idx)}
              onClick={() => setHoveredIdx(cat.idx)}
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
