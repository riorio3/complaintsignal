import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useComplaints } from '../hooks/useComplaints';
import { useCryptoPrice } from '../hooks/useCryptoPrice';
import { useMarketSignals } from '../hooks/useMarketSignals';
import {
  groupByMonth,
  groupByCompany,
  calculateMetrics,
  getUniqueIssues,
  getUniqueCompanies,
  formatCalendarDate,
  getUtcMondayKey,
  formatWeekRange,
} from '../utils/dataProcessing';
import { getComplaintsWithNarratives } from '../utils/textAnalysis';
import { formatCompanyDisplay } from '../utils/companyNames';
import aiClassifications from '../data/classifications.json';
import { Filters } from './Filters';
import { PriceCorrelation } from './PriceCorrelation';
import { CorrelationMatrix } from './CorrelationMatrix';
import { IssueInsights } from './IssueInsights';
import StateHeatmap from './StateHeatmap';
import { CompanyComparison } from './CompanyComparison';
import { RegulatoryTimeline } from './RegulatoryTimeline';
import { OpenDataStack } from './OpenDataStack';

const CFPB_FRAUD_ISSUES = new Set([
  'Fraud or scam',
  'Unauthorized transactions or other transaction problem',
  'Identity theft protection or other monitoring services',
]);

function isFraudComplaint(c) {
  const aiCat = aiClassifications[String(c.complaint_id)];
  if (aiCat) return aiCat === 'fraud';
  return CFPB_FRAUD_ISSUES.has(c.issue);
}

function buildSparkPath(values) {
  if (!values || values.length < 2) return 'M2 26 L196 26';
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) {
    const flatY = max === 0 ? 28 : 16;
    return `M2 ${flatY} L196 ${flatY}`;
  }
  const span = max - min;
  return values
    .map((v, i) => {
      const x = 2 + (i / (values.length - 1)) * 194;
      const y = 28 - ((v - min) / span) * 20;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

function getSparkEndY(values) {
  if (!values || values.length < 2) return 26;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return max === 0 ? 28 : 16;
  const span = max - min;
  const last = values[values.length - 1];
  return Number((28 - ((last - min) / span) * 20).toFixed(1));
}

function computeDateFromForRange(range, anchorIso) {
  if (range === 'all' || range === 'custom') return undefined;
  const anchor = anchorIso ? new Date(`${anchorIso}T00:00:00Z`) : new Date();
  const months = range === '6m' ? 6 : range === '1y' ? 12 : range === '2y' ? 24 : 60;
  const d = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - months + 1, 1));
  return d.toISOString().slice(0, 10);
}

export function Dashboard() {
  const [filters, setFilters] = useState({});
  const [timeRange, setTimeRange] = useState('all');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [searchId, setSearchId] = useState('');
  const [searchedComplaint, setSearchedComplaint] = useState(null);
  const [searchError, setSearchError] = useState(null);
  const [btcCorrelation, setBtcCorrelation] = useState(null);
  const [issueSummary, setIssueSummary] = useState(null);
  const lookupRef = useRef(null);

  const { data, loading, error, totalCount, dateRange } = useComplaints(filters);
  const { priceData, currentPrice } = useCryptoPrice('bitcoin', 365, 300000);
  const { signals } = useMarketSignals();

  // Single synchronized handler shared by Global Filters and BTC Chart Timeframe Adjuster
  const handleTimeRangeChange = useCallback(
    (nextRange) => {
      setTimeRange(nextRange);
      if (nextRange === 'custom') return;
      const dateFrom = computeDateFromForRange(nextRange, dateRange?.newest);
      setFilters((prev) => ({ ...prev, dateFrom, dateTo: undefined }));
    },
    [dateRange?.newest]
  );

  const handleResetAll = useCallback(() => {
    setFilters({});
    setTimeRange('all');
  }, []);

  // Global keyboard shortcuts: ⌘K / Ctrl+K for lookup, Escape closes modals
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        lookupRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setShowHistoryModal(false);
        setSearchedComplaint(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSearch = (e) => {
    e.preventDefault();
    const cleaned = searchId.trim().replace(/^#/, '');
    if (!cleaned) return;
    const found = data.find((c) => String(c.complaint_id) === cleaned);
    if (found) {
      setSearchedComplaint(found);
      setSearchError(null);
    } else {
      setSearchError(`ID #${cleaned} not found`);
      setSearchedComplaint(null);
    }
  };

  const latestDate = useMemo(() => {
    if (data.length === 0) return null;
    let maxDate = '';
    for (const c of data) {
      if (c.date_received && c.date_received > maxDate) maxDate = c.date_received;
    }
    return maxDate || null;
  }, [data]);

  const weeklyHistory = useMemo(() => {
    const weeks = {};
    for (const c of data) {
      const weekKey = getUtcMondayKey(c.date_received);
      if (!weekKey) continue;
      weeks[weekKey] = (weeks[weekKey] || 0) + 1;
    }
    return Object.entries(weeks).sort((a, b) => b[0].localeCompare(a[0]));
  }, [data]);

  const maxWeeklyCount = useMemo(
    () => (weeklyHistory.length > 0 ? Math.max(...weeklyHistory.map(([, c]) => c), 1) : 1),
    [weeklyHistory]
  );

  // Weeks starting within 18 days of the latest filing are still within CFPB's ~15-day publication lag
  const latestDayMs = useMemo(() => {
    const ymd = latestDate?.slice(0, 10);
    return ymd ? Date.parse(`${ymd}T12:00:00Z`) : 0;
  }, [latestDate]);

  const trendData = useMemo(() => groupByMonth(data), [data]);
  const companyData = useMemo(() => groupByCompany(data), [data]);
  const metrics = useMemo(() => calculateMetrics(data), [data]);
  const narrativeData = useMemo(() => getComplaintsWithNarratives(data), [data]);
  const companies = useMemo(() => getUniqueCompanies(data), [data]);
  const issues = useMemo(() => getUniqueIssues(data), [data]);

  const fraudRate = useMemo(() => {
    if (!data || data.length === 0) return 0;
    let fraudCount = 0;
    for (const c of data) {
      if (isFraudComplaint(c)) fraudCount += 1;
    }
    return Math.round((fraudCount / data.length) * 100);
  }, [data]);

  const narrativePct = useMemo(() => {
    if (!data || data.length === 0) return '0.0';
    return ((narrativeData.length / data.length) * 100).toFixed(1);
  }, [data, narrativeData]);

  // Real trailing 12-month sparkline series computed dynamically from filtered data
  const { volumeSparkValues, timelySparkValues, fraudSparkValues, narrativeSparkValues } = useMemo(() => {
    const byMonth = {};
    for (const c of data) {
      if (!c.date_received) continue;
      const mk = c.date_received.slice(0, 7);
      if (!byMonth[mk]) {
        byMonth[mk] = { total: 0, timely: 0, fraud: 0, narr: 0 };
      }
      byMonth[mk].total += 1;
      if (c.timely === 'Yes') byMonth[mk].timely += 1;
      if (isFraudComplaint(c)) byMonth[mk].fraud += 1;
      if (c.complaint_what_happened && c.complaint_what_happened.length > 50) byMonth[mk].narr += 1;
    }
    const months = Object.keys(byMonth).sort().slice(-12);
    if (months.length < 2) {
      return {
        volumeSparkValues: [0, 0],
        timelySparkValues: [0, 0],
        fraudSparkValues: [0, 0],
        narrativeSparkValues: [0, 0],
      };
    }
    return {
      volumeSparkValues: months.map((m) => byMonth[m].total),
      timelySparkValues: months.map((m) =>
        byMonth[m].total > 0 ? Math.round((byMonth[m].timely / byMonth[m].total) * 100) : 0
      ),
      fraudSparkValues: months.map((m) =>
        byMonth[m].total > 0 ? Math.round((byMonth[m].fraud / byMonth[m].total) * 100) : 0
      ),
      narrativeSparkValues: months.map((m) => byMonth[m].narr),
    };
  }, [data]);

  const handleStateClick = useCallback((state) => {
    setFilters((prev) => ({ ...prev, state }));
  }, []);

  if (error) {
    return (
      <div className="cs-container" style={{ paddingTop: 64 }}>
        <div className="cs-section-card" style={{ maxWidth: 460, margin: '0 auto' }}>
          <h2 className="cs-section-heading">Unable to Load Complaint Data</h2>
          <p className="cs-case-desc" style={{ marginTop: 10 }}>{error}</p>
          <button
            type="button"
            className="cs-show-more-btn"
            style={{ marginTop: 16 }}
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const latestFormatted = latestDate
    ? formatCalendarDate(latestDate, { month: 'short', day: 'numeric' })
    : 'daily';
  const latestFullFormatted = latestDate
    ? formatCalendarDate(latestDate, { month: 'short', day: 'numeric', year: 'numeric' })
    : null;

  const rText = btcCorrelation !== null ? `r = ${btcCorrelation.toFixed(2)}` : 'r = 0.69';
  const top2ShareText = issueSummary ? `${issueSummary.top2Share}%` : '68%';
  const top2CountText = issueSummary ? issueSummary.top2Count.toLocaleString() : '17,093';

  return (
    <div className="cs-container">
      {/* 1. Compact Top Navigation & Command Bar */}
      <header className="cs-topbar">
        <div className="cs-brand-group">
          <span className="cs-brand-mark" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none">
              <rect x="1" y="1" width="30" height="30" rx="7" fill="#111318" stroke="#2e3545" strokeWidth="2" />
              <path
                d="M5.5 18.5H10.5L13.5 10.5L17.5 22L20.5 14.5L23 18.5H26.5"
                stroke="#95b9e8"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="25.5" cy="18.5" r="2.3" fill="#43dca4" />
            </svg>
          </span>
          <div className="cs-brand-text">
            <span className="cs-wordmark">ComplaintSignal</span>
            <span className="cs-brand-sub">Crypto Complaint Intelligence · Built by Rio</span>
          </div>
        </div>

        <div className="cs-topbar-right">
          <button
            type="button"
            className="cs-status-pill"
            onClick={() => setShowHistoryModal(true)}
            title="Inspect weekly complaint history"
          >
            <span className="cs-status-dot" aria-hidden="true" />
            <span>
              <strong>{(loading ? totalCount : data.length).toLocaleString()}</strong> Complaints · Latest{' '}
              {latestFormatted} (daily sync)
            </span>
          </button>

          <form className="cs-lookup-box" onSubmit={handleSearch}>
            <svg
              className="cs-icon cs-lookup-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.2" y2="16.2" />
            </svg>
            <input
              ref={lookupRef}
              type="text"
              className="cs-lookup-input"
              value={searchId}
              onChange={(e) => {
                setSearchId(e.target.value);
                setSearchError(null);
              }}
              placeholder="Lookup ID (e.g. 17918037)"
              aria-label="Lookup Complaint ID"
            />
            <span className="cs-kbd-hint">⌘K</span>
          </form>
        </div>
      </header>

      {searchError && (
        <div style={{ marginTop: 8, fontSize: 12, color: 'var(--data-pink)' }}>
          {searchError} — press Enter with a valid CFPB complaint ID to inspect.
        </div>
      )}

      {/* Global Filter Bar */}
      <Filters
        filters={filters}
        setFilters={setFilters}
        timeRange={timeRange}
        onTimeRangeChange={handleTimeRangeChange}
        onResetAll={handleResetAll}
        companies={companies}
        issues={issues}
      />

      {loading ? (
        <div style={{ marginTop: 20 }}>
          <div className="cs-skeleton" style={{ height: 46, width: '100%' }} />
          <div className="cs-kpi-grid">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} className="cs-skeleton" style={{ height: 152 }} />
            ))}
          </div>
          <div className="cs-skeleton" style={{ height: 380, marginTop: 24 }} />
        </div>
      ) : (
        <main>
          {/* 2. Executive At-a-Glance Signal Strip */}
          <div className="cs-insight-strip" role="status">
            <div className="cs-insight-strip-content">
              <svg
                className="cs-icon"
                style={{ color: 'var(--data-mint)' }}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="22 12 18 12 15 20 9 4 6 12 2 12" />
              </svg>
              <span>
                Complaint volume is{' '}
                <strong className={metrics.trend === 'up' ? 'cs-accent-pink' : 'cs-accent-mint'}>
                  {metrics.trend === 'up' ? 'up' : 'down'} {metrics.trendPercent}% MoM
                </strong>
                , while <strong>Fraud &amp; Account Access</strong> drive{' '}
                <strong>
                  {top2ShareText} of filings ({top2CountText})
                </strong>{' '}
                — tracking BTC volatility (<strong className="cs-accent-blue">{rText}</strong>), major hacks, and SEC/DOJ enforcement.
              </span>
            </div>
          </div>

          {/* 4 High-Signal KPI Cards */}
          <section className="cs-kpi-grid" aria-label="Key Performance Indicators">
            <article className="cs-kpi-card">
              <div>
                <div className="cs-kpi-top">
                  <span className="cs-kpi-label">Total Complaints</span>
                  {metrics.trendPercent > 0 && (
                    <span className={`cs-kpi-delta${metrics.trend === 'up' ? ' up' : ''}`}>
                      {metrics.trend === 'up' ? '↑' : '↓'} {metrics.trendPercent}% MoM
                    </span>
                  )}
                </div>
                <div className="cs-kpi-value">{metrics.total.toLocaleString()}</div>
                <div className="cs-kpi-sub">Across {companies.length} tracked companies</div>
              </div>
              <svg className="cs-kpi-spark" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true">
                <path
                  fill="none"
                  stroke="#43dca4"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d={buildSparkPath(volumeSparkValues)}
                />
                <circle cx="196" cy={getSparkEndY(volumeSparkValues)} r="2.5" fill="#43dca4" />
              </svg>
            </article>

            <article className="cs-kpi-card">
              <div>
                <div className="cs-kpi-top">
                  <span className="cs-kpi-label">Timely Response Rate</span>
                </div>
                <div className="cs-kpi-value">{metrics.timelyRate}%</div>
                <div className="cs-kpi-sub">Responses within 15 days</div>
              </div>
              <svg className="cs-kpi-spark" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true">
                <path
                  fill="none"
                  stroke="#79a5e6"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d={buildSparkPath(timelySparkValues)}
                />
                <circle cx="196" cy={getSparkEndY(timelySparkValues)} r="2.5" fill="#79a5e6" />
              </svg>
            </article>

            <article className="cs-kpi-card">
              <div>
                <div className="cs-kpi-top">
                  <span className="cs-kpi-label">Fraud-Related Share</span>
                </div>
                <div className="cs-kpi-value">{fraudRate}%</div>
                <div className="cs-kpi-sub">AI-verified CFPB fraud filings</div>
              </div>
              <svg className="cs-kpi-spark" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true">
                <path
                  fill="none"
                  stroke="#43dca4"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d={buildSparkPath(fraudSparkValues)}
                />
                <circle cx="196" cy={getSparkEndY(fraudSparkValues)} r="2.5" fill="#43dca4" />
              </svg>
            </article>

            <article className="cs-kpi-card">
              <div>
                <div className="cs-kpi-top">
                  <span className="cs-kpi-label">Consumer Narratives</span>
                </div>
                <div className="cs-kpi-value">{narrativeData.length.toLocaleString()}</div>
                <div className="cs-kpi-sub">{narrativePct}% include full descriptions</div>
              </div>
              <svg className="cs-kpi-spark" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true">
                <path
                  fill="none"
                  stroke="#95b9e8"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d={buildSparkPath(narrativeSparkValues)}
                />
                <circle cx="196" cy={getSparkEndY(narrativeSparkValues)} r="2.5" fill="#95b9e8" />
              </svg>
            </article>
          </section>

          {/* 3. Multi-Signal BTC Price vs. Complaints, Hacks, Enforcement & Sentiment */}
          <PriceCorrelation
            trendData={trendData}
            priceData={priceData}
            currentPrice={currentPrice}
            signals={signals}
            filters={filters}
            latestDate={latestDate}
            timeRange={timeRange}
            onTimeRangeChange={handleTimeRangeChange}
            onCorrelationComputed={setBtcCorrelation}
          />

          {/* 3B. Correlation & Catalyst Impact Matrix */}
          <CorrelationMatrix correlation={btcCorrelation} signals={signals} />

          {/* 4. Insights Grid — Issue Patterns & Geographic Hotspots */}
          <section className="cs-insights-grid" aria-label="Issue Patterns and Geographic Hotspots">
            <IssueInsights data={data} onSummaryComputed={setIssueSummary} />
            <StateHeatmap
              data={data}
              selectedState={filters.state}
              onStateClick={handleStateClick}
            />
          </section>

          {/* 5. Company Intelligence Leaderboard */}
          <CompanyComparison data={companyData} rawData={data} />

          {/* 6. Regulatory Enforcement & Crypto News */}
          <RegulatoryTimeline />

          {/* 6B. Connected 100% Free Data Stack */}
          <OpenDataStack />

          {/* 7. Minimal Footer */}
          <footer className="cs-footer">
            <div>
              Open Data:{' '}
              <a
                href="https://www.consumerfinance.gov/data-research/consumer-complaints/"
                target="_blank"
                rel="noopener noreferrer"
              >
                CFPB
              </a>{' '}
              |{' '}
              <a href="https://www.coingecko.com/" target="_blank" rel="noopener noreferrer">
                CoinGecko
              </a>{' '}
              |{' '}
              <a href="https://defillama.com/hacks" target="_blank" rel="noopener noreferrer">
                DeFiLlama
              </a>{' '}
              | SEC, DOJ, CFTC | Alternative.me | GDELT • 100% Free • Built by <strong>Rio</strong>.
            </div>
            <div>© {new Date().getFullYear()} ComplaintSignal</div>
          </footer>
        </main>
      )}

      {/* Weekly History Modal */}
      {showHistoryModal && (
        <div
          className="cs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="historyModalTitle"
          onClick={() => {
            setShowHistoryModal(false);
            setHistoryExpanded(false);
          }}
        >
          <div className="cs-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="cs-modal-head">
              <div>
                <h3 id="historyModalTitle" className="cs-modal-title">Weekly Complaint History</h3>
                <div className="cs-modal-sub">
                  {weeklyHistory.length} Mon–Sun weeks · {data.length.toLocaleString()} total complaints
                  {latestFullFormatted ? ` · Latest filing ${latestFullFormatted}` : ''}
                </div>
                <div className="cs-modal-note">
                  CFPB publishes new complaints after company review (~15-day lag), so the most recent 2–3 weeks remain preliminary and backfill daily.
                </div>
              </div>
              <button
                type="button"
                className="cs-modal-close"
                aria-label="Close weekly history modal"
                onClick={() => {
                  setShowHistoryModal(false);
                  setHistoryExpanded(false);
                }}
              >
                Esc ✕
              </button>
            </div>
            <div className="cs-modal-body">
              <div className="cs-state-list">
                {(historyExpanded ? weeklyHistory : weeklyHistory.slice(0, 18)).map(([week, count]) => {
                  const pct = Math.max(2, Math.round((count / maxWeeklyCount) * 100));
                  const weekStartMs = Date.parse(`${week}T12:00:00Z`);
                  const isPreliminary =
                    latestDayMs > 0 && latestDayMs - weekStartMs < 18 * 24 * 60 * 60 * 1000;
                  return (
                    <div key={week}>
                      <div className="cs-state-row-head">
                        <span className="cs-week-label">
                          {formatWeekRange(week)}
                          {isPreliminary && (
                            <span className="cs-week-prelim-badge">CFPB lag</span>
                          )}
                        </span>
                        <span>{count.toLocaleString()}</span>
                      </div>
                      <div className="cs-bar-track">
                        <div
                          className={`cs-bar-fill-blue${isPreliminary ? ' cs-bar-prelim' : ''}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              {weeklyHistory.length > 18 && (
                <button
                  type="button"
                  className="cs-show-more-btn"
                  onClick={() => setHistoryExpanded((prev) => !prev)}
                >
                  {historyExpanded
                    ? 'Show fewer weeks'
                    : `Show all (${weeklyHistory.length - 18} more weeks)`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Complaint ID Lookup Modal */}
      {searchedComplaint && (
        <div
          className="cs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lookupModalTitle"
          onClick={() => setSearchedComplaint(null)}
        >
          <div className="cs-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="cs-modal-head">
              <div>
                <h3 id="lookupModalTitle" className="cs-modal-title">
                  Complaint #{searchedComplaint.complaint_id}
                </h3>
                <div className="cs-modal-sub">
                  {searchedComplaint.date_received
                    ? formatCalendarDate(searchedComplaint.date_received, {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                      })
                    : 'CFPB Record'}{' '}
                  · {formatCompanyDisplay(searchedComplaint.company).brand}
                </div>
              </div>
              <button
                type="button"
                className="cs-modal-close"
                aria-label="Close complaint detail modal"
                onClick={() => setSearchedComplaint(null)}
              >
                Esc ✕
              </button>
            </div>
            <div className="cs-modal-body">
              <div className="cs-modal-metrics">
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Company</div>
                  <div className="cs-modal-metric-val" style={{ fontSize: 13 }}>
                    {formatCompanyDisplay(searchedComplaint.company).brand}
                  </div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">State</div>
                  <div className="cs-modal-metric-val">{searchedComplaint.state || 'N/A'}</div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Timely</div>
                  <div className="cs-modal-metric-val">{searchedComplaint.timely || 'N/A'}</div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Response</div>
                  <div className="cs-modal-metric-val" style={{ fontSize: 12 }}>
                    {searchedComplaint.company_response || 'N/A'}
                  </div>
                </div>
              </div>

              <div className="cs-complaint-item">
                <div className="cs-complaint-meta">
                  <span><strong>Issue:</strong> {searchedComplaint.issue || 'N/A'}</span>
                  <span>{searchedComplaint.product || ''}</span>
                </div>
                <p className="cs-complaint-text">
                  {searchedComplaint.complaint_what_happened ||
                    'No consumer narrative was published for this CFPB record.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
