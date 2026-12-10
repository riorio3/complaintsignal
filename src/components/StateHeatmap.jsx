import { useMemo, useState, useRef } from 'react';

const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

const TILE_COORDS = [
  ['AK', 0, 0], ['ME', 10, 0],
  ['VT', 9, 1], ['NH', 10, 1],
  ['WA', 1, 2], ['ID', 2, 2], ['MT', 3, 2], ['ND', 4, 2], ['MN', 5, 2], ['WI', 6, 2], ['MI', 7, 2], ['NY', 9, 2], ['MA', 10, 2],
  ['OR', 1, 3], ['NV', 2, 3], ['WY', 3, 3], ['SD', 4, 3], ['IA', 5, 3], ['IL', 6, 3], ['IN', 7, 3], ['OH', 8, 3], ['PA', 9, 3], ['NJ', 10, 3], ['CT', 11, 3],
  ['CA', 1, 4], ['UT', 2, 4], ['CO', 3, 4], ['NE', 4, 4], ['MO', 5, 4], ['KY', 6, 4], ['WV', 7, 4], ['VA', 8, 4], ['MD', 9, 4], ['DE', 10, 4], ['RI', 11, 4],
  ['AZ', 2, 5], ['NM', 3, 5], ['KS', 4, 5], ['AR', 5, 5], ['TN', 6, 5], ['NC', 7, 5], ['SC', 8, 5],
  ['OK', 4, 6], ['LA', 5, 6], ['MS', 6, 6], ['AL', 7, 6], ['GA', 8, 6],
  ['HI', 0, 7], ['TX', 4, 7], ['FL', 8, 7],
];

const TILE_SIZE = 35;
const TILE_GAP = 4;

function getStateColor(val, maxVal) {
  if (!val || maxVal <= 0) return '#151820';
  const ratio = val / maxVal;
  if (ratio >= 0.65) return '#8bb8eb';
  if (ratio >= 0.38) return '#4b86c9';
  if (ratio >= 0.2) return '#285994';
  if (ratio >= 0.08) return '#1b3a63';
  return '#151820';
}

export default function StateHeatmap({ data, selectedState, onStateClick }) {
  const [hovered, setHovered] = useState(null);
  const wrapRef = useRef(null);

  const { stateCounts, maxCount, totalUs, avgPerState, topStates, top5Share } = useMemo(() => {
    const counts = {};
    let total = 0;
    for (const c of data || []) {
      const st = c.state;
      if (st && STATE_NAMES[st]) {
        counts[st] = (counts[st] || 0) + 1;
        total += 1;
      }
    }
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const max = entries.length > 0 ? entries[0][1] : 1;
    const top5 = entries.slice(0, 5);
    const top5Sum = top5.reduce((acc, [, v]) => acc + v, 0);
    return {
      stateCounts: counts,
      maxCount: max,
      totalUs: total,
      avgPerState: Math.round(total / 50),
      topStates: top5,
      top5Share: total > 0 ? Math.round((top5Sum / total) * 100) : 0,
    };
  }, [data]);

  const handleSelect = (code) => {
    if (!onStateClick) return;
    onStateClick(selectedState === code ? null : code);
  };

  return (
    <div className="cs-section-card" style={{ marginTop: 0 }}>
      <div className="cs-card-eyebrow">Geographic Concentration</div>
      <h2 className="cs-card-heading">Complaints by State</h2>

      <div className="cs-map-wrap" ref={wrapRef}>
        <svg
          className="cs-us-map-svg"
          viewBox="0 0 480 324"
          role="img"
          aria-label="United States 50-state complaint concentration map"
        >
          {TILE_COORDS.map(([code, col, row]) => {
            const val = stateCounts[code] || 0;
            const x = 6 + col * (TILE_SIZE + TILE_GAP);
            const y = 6 + row * (TILE_SIZE + TILE_GAP);
            const fill = getStateColor(val, maxCount);
            const isSelected = selectedState === code;
            const isLightFill = maxCount > 0 && val / maxCount >= 0.38;
            const textFill = isLightFill ? '#090809' : '#c4c8d4';
            return (
              <g
                key={code}
                onClick={() => handleSelect(code)}
                onMouseEnter={(e) => {
                  const wrapRect = wrapRef.current?.getBoundingClientRect();
                  const tileRect = e.currentTarget.getBoundingClientRect();
                  if (wrapRect) {
                    setHovered({
                      code,
                      name: STATE_NAMES[code],
                      val,
                      left: Math.min(Math.max(tileRect.left - wrapRect.left, 4), wrapRect.width - 150),
                      top: Math.max(tileRect.top - wrapRect.top - 32, 0),
                    });
                  }
                }}
                onMouseLeave={() => setHovered(null)}
              >
                <rect
                  className="cs-state-tile"
                  x={x}
                  y={y}
                  width={TILE_SIZE}
                  height={TILE_SIZE}
                  rx="4"
                  fill={fill}
                  stroke={isSelected ? '#43dca4' : '#252525'}
                  strokeWidth={isSelected ? 2 : 1}
                />
                <text
                  x={x + TILE_SIZE / 2}
                  y={y + TILE_SIZE / 2 + 4}
                  textAnchor="middle"
                  fill={textFill}
                  fontSize="10"
                  fontWeight="700"
                  pointerEvents="none"
                >
                  {code}
                </text>
              </g>
            );
          })}
        </svg>

        {hovered && (
          <div
            className="cs-map-tooltip"
            style={{ left: `${hovered.left}px`, top: `${hovered.top}px` }}
          >
            <strong>{hovered.name} ({hovered.code})</strong> · {hovered.val.toLocaleString()} complaints
          </div>
        )}
      </div>

      <div className="cs-map-legend-row">
        <div className="cs-legend-scale">
          <span>0</span>
          <span className="cs-legend-grad" aria-hidden="true" />
          <span>{maxCount.toLocaleString()}+</span>
        </div>
        <div>
          US Average: <strong style={{ color: 'var(--ink-primary)', fontWeight: 400 }}>{avgPerState.toLocaleString()} / state</strong>
        </div>
      </div>

      <div className="cs-top-states-title">
        Top 5 States · {top5Share}% of {totalUs.toLocaleString()} US filings (tap to filter)
      </div>

      <div className="cs-state-list">
        {topStates.map(([code, count]) => {
          const pct = maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;
          return (
            <button
              key={code}
              type="button"
              className="cs-state-row-btn"
              onClick={() => handleSelect(code)}
            >
              <div className="cs-state-row-head">
                <span>
                  {STATE_NAMES[code]} ({code})
                  {selectedState === code ? ' · Active' : ''}
                </span>
                <span>{count.toLocaleString()}</span>
              </div>
              <div className="cs-bar-track">
                <div className="cs-bar-fill-blue" style={{ width: `${pct}%` }} />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
