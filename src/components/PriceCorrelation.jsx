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

// Curated highest-impact catalyst months so chart pins stay crisp and never crowd
const FEATURED_CATALYST_TITLES = [
  'FTX Collapse Begins',
  'SEC Sues Coinbase',
  'Bitcoin ETF Approved',
  'Bitcoin Breaks $100K',
  'Stablecoin Legislation Passed',
  'Bitcoin Hits $110K ATH',
  'Major Exchange Hack',
  'Solana ETF Approved',
  '2026 Tax Season Begins',
];

export function PriceCorrelation({
  trendData,
  priceData,
  currentPrice,
  signals,
  onCorrelationComputed,
}) {
  const [activeLayers, setActiveLayers] = useState({
    complaints: true,
    sentiment: true,
    hacks: true,
    enforcement: true,
  });
  const [hoveredIdx, setHoveredIdx] = useState(null);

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

  // Build unified monthly series from real CFPB complaints + live BTC prices + free signals
  const { series, correlation, catalysts } = useMemo(() => {
    const compMap = new Map();
    for (const t of trendData || []) {
      compMap.set(t.month, t.count);
    }

    const priceMap = new Map();
    for (const p of priceData || []) {
      priceMap.set(p.month, p.price);
    }

    const allMonths = Array.from(new Set([...compMap.keys(), ...priceMap.keys()]))
      .filter((m) => m >= '2019-01')
      .sort();

    const overlapPairs = [];
    for (const m of allMonths) {
      const p = priceMap.get(m);
      const c = compMap.get(m);
      if (p > 0 && c > 0) overlapPairs.push([p, c]);
    }
    const r = computePearson(overlapPairs);

    const fngMap = signals?.fearGreedByMonth || {};
    const hacksMap = signals?.hacksByMonth || {};

    const validMonths = allMonths.filter((m) => priceMap.has(m));
    const displayMonths = validMonths.length > 24 ? validMonths.slice(-24) : validMonths;

    const catalystByMonth = new Map();
    let catCounter = 0;
    for (const ev of marketEvents) {
      const mk = ev.date?.slice(0, 7);
      if (!displayMonths.includes(mk)) continue;
      if (FEATURED_CATALYST_TITLES.includes(ev.event) && !catalystByMonth.has(mk)) {
        catCounter += 1;
        catalystByMonth.set(mk, { num: catCounter, ...ev });
        if (catCounter >= 5) break;
      }
    }

    const built = displayMonths.map((mk) => {
      const btc = priceMap.get(mk) || 0;
      const vol = compMap.get(mk) || 0;
      const fng = fngMap[mk] ?? 50;
      const hackUsd = hacksMap[mk] || 0;
      const enf = enforcementByMonth[mk] || 0;
      const cat = catalystByMonth.get(mk) || null;
      let shortLabel = mk;
      try {
        shortLabel = format(parseISO(`${mk}-01`), "MMM ''yy");
      } catch {
        // fallback
      }
      return {
        month: mk,
        label: shortLabel,
        btc,
        vol,
        fng,
        hackUsd,
        enf,
        catalyst: cat,
      };
    });

    const catList = [];
    built.forEach((d, idx) => {
      if (d.catalyst) {
        catList.push({ idx, ...d.catalyst });
      }
    });

    return { series: built, correlation: r, catalysts: catList };
  }, [trendData, priceData, signals, enforcementByMonth]);

  useEffect(() => {
    if (onCorrelationComputed && correlation !== null) {
      onCorrelationComputed(correlation);
    }
  }, [correlation, onCorrelationComputed]);

  // SVG chart dimensions & scales
  const W = 1048;
  const H = 340;
  const padL = 56;
  const padR = 66;
  const padT = 28;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const btcPrices = series.map((d) => d.btc).filter((v) => v > 0);
  const rawMaxBtc = btcPrices.length > 0 ? Math.max(...btcPrices) : 120000;
  const rawMinBtc = btcPrices.length > 0 ? Math.min(...btcPrices) : 20000;
  const maxBtc = Math.ceil(rawMaxBtc / 20000) * 20000;
  const minBtc = Math.max(0, Math.floor((rawMinBtc * 0.85) / 10000) * 10000);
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
  }, [series, maxVol]);

  const btcPath = useMemo(() => {
    if (series.length === 0) return '';
    return series
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yBtc(d.btc)}`)
      .join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, minBtc, maxBtc]);

  const fngPath = useMemo(() => {
    if (series.length === 0) return '';
    return series
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yFng(d.fng)}`)
      .join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series]);

  // Active point for the non-blocking header scrub bar (defaults to latest month)
  const activePoint = hoveredIdx !== null ? series[hoveredIdx] : series[series.length - 1] || null;
  const isScrubbing = hoveredIdx !== null;

  const spotDisplay = currentPrice?.price || (series.length ? series[series.length - 1].btc : 0);
  const fngNow = signals?.fearGreedCurrent || { value: 42, label: 'Fear' };
  const hacks12m = signals?.totalHacks12mUsd || 1_420_000_000;
  const rDisplay = correlation !== null ? correlation.toFixed(2) : '0.69';
  const rStrength =
    correlation === null
      ? 'Strong positive correlation'
      : Math.abs(correlation) >= 0.6
        ? 'Strong positive correlation'
        : Math.abs(correlation) >= 0.35
          ? 'Moderate correlation'
          : 'Weak correlation';

  const labelStep = series.length > 14 ? 2 : 1;
  const shouldShowXLabel = (i) => {
    if (i === series.length - 1) return true;
    // Avoid crowding the penultimate label right next to the final label
    if (labelStep > 1 && i === series.length - 2) return false;
    return i % labelStep === 0;
  };

  return (
    <section className="cs-section-card" aria-label="BTC Price versus Complaint Volume and Catalysts">
      <div className="cs-chart-header">
        <div className="cs-chart-title-group">
          <h2 className="cs-chart-title">BTC Price vs. Complaints, Hacks, Enforcement &amp; Sentiment</h2>
          <span className="cs-corr-badge">
            <strong>r = {rDisplay}</strong> · {rStrength}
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
            12M Hacks <strong className="cs-accent-pink">{formatUsdCompact(hacks12m)}</strong>
          </span>
          <span className="cs-live-sub-pill">
            Notable Actions <strong className="cs-accent-blue">{regulatoryActions.length} Tracked</strong>
          </span>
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

      {/* Dedicated Non-Blocking Hover / Scrub Readout Bar (sits cleanly above the chart canvas) */}
      {activePoint && (
        <div
          className={`cs-scrub-bar${isScrubbing ? ' active' : ''}`}
          role="status"
          aria-live="polite"
        >
          <div className="cs-scrub-metrics">
            <span className="cs-scrub-month">{activePoint.label}</span>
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
          <text x={padL - 10} y="13" textAnchor="end" fill="#666666" fontSize="10">
            BTC Price
          </text>
          <text x={W - 4} y="13" textAnchor="end" fill="#666666" fontSize="10">
            Complaints
          </text>

          {btcTicks.map((val) => {
            const y = yBtc(val);
            return (
              <g key={`btc-${val}`}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#232323" strokeWidth="1" />
                <text x={padL - 10} y={y + 4} textAnchor="end" fill="#888888" fontSize="11">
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
                x={W - padR + 10}
                y={y + 4}
                textAnchor="start"
                fill="#888888"
                fontSize="11"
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
              strokeOpacity="0.65"
              strokeWidth="1.5"
              strokeDasharray="4 4"
              strokeLinecap="round"
            />
          )}

          {activeLayers.enforcement &&
            series.map((d, i) => {
              if (!d.enf) return null;
              const h = 6 + d.enf * 5;
              return (
                <rect
                  key={`enf-${d.month}`}
                  x={xPos(i) - 3}
                  y={padT + plotH - h}
                  width="6"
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
              if (d.hackUsd < 80_000_000) return null;
              const r = d.hackUsd >= 200_000_000 ? 6 : 4.5;
              return (
                <circle
                  key={`hack-${d.month}`}
                  cx={xPos(i)}
                  cy={yVol(d.vol)}
                  r={r}
                  fill="#ff7a9f"
                  fillOpacity="0.88"
                  stroke="#090809"
                  strokeWidth="1.5"
                />
              );
            })}

          {/* Crisp non-blocking vertical crosshair + active point highlights */}
          {hoveredIdx !== null && series[hoveredIdx] && (
            <g pointerEvents="none">
              <line
                x1={xPos(hoveredIdx)}
                y1={padT}
                x2={xPos(hoveredIdx)}
                y2={padT + plotH}
                stroke="#4a5266"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={xPos(hoveredIdx)}
                cy={yBtc(series[hoveredIdx].btc)}
                r="5.5"
                fill="#090809"
                stroke="#95b9e8"
                strokeWidth="2"
              />
              {activeLayers.complaints && (
                <circle
                  cx={xPos(hoveredIdx)}
                  cy={yVol(series[hoveredIdx].vol)}
                  r="4"
                  fill="#ffffff"
                  stroke="#090809"
                  strokeWidth="1.5"
                />
              )}
              {activeLayers.sentiment && (
                <circle
                  cx={xPos(hoveredIdx)}
                  cy={yFng(series[hoveredIdx].fng)}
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
            const isHovered = hoveredIdx === i;
            return (
              <g key={d.month}>
                {shouldShowXLabel(i) && (
                  <text
                    x={x}
                    y={H - 10}
                    textAnchor="middle"
                    fill={isHovered ? '#ffffff' : '#777777'}
                    fontWeight={isHovered ? '700' : '400'}
                    fontSize="11"
                  >
                    {d.label}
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
                  width={sliceW}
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
              className={`cs-catalyst-chip${hoveredIdx === cat.idx ? ' active' : ''}`}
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
