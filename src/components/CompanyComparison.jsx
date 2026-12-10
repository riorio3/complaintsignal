import { useState, useMemo, useEffect } from 'react';
import aiClassifications from '../data/classifications.json';
import { formatCompanyDisplay } from '../utils/companyNames';

const MODAL_PAGE_SIZE = 20;

export function CompanyComparison({ data, rawData = [] }) {
  const [sortBy, setSortBy] = useState('total');
  const [sortOrder, setSortOrder] = useState('desc');
  const [showAll, setShowAll] = useState(false);
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [visibleComplaints, setVisibleComplaints] = useState(MODAL_PAGE_SIZE);

  useEffect(() => {
    if (!selectedCompany) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setSelectedCompany(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedCompany]);

  const enhancedData = useMemo(() => {
    if (!data || data.length === 0) return [];

    // Group rawData once in O(N) instead of O(N*M) nested filtering
    const byCompany = new Map();
    for (const c of rawData) {
      const key = c.company || 'Unknown';
      if (!byCompany.has(key)) byCompany.set(key, []);
      byCompany.get(key).push(c);
    }

    // Use latest date in dataset as reference so 30D trend stays meaningful
    let latestMs = 0;
    for (const c of rawData) {
      if (c.date_received) {
        const t = Date.parse(c.date_received);
        if (t > latestMs) latestMs = t;
      }
    }
    const thirtyAgo = latestMs > 0 ? latestMs - 30 * 24 * 60 * 60 * 1000 : 0;
    const sixtyAgo = latestMs > 0 ? latestMs - 60 * 24 * 60 * 60 * 1000 : 0;

    const maxTotal = data[0]?.total || 1;

    return data.map((company) => {
      const complaints = byCompany.get(company.company) || [];
      let fraudCount = 0;
      let recentCount = 0;
      let previousCount = 0;

      for (const c of complaints) {
        if (aiClassifications[String(c.complaint_id)] === 'fraud') fraudCount += 1;
        if (c.date_received) {
          const t = Date.parse(c.date_received);
          if (t >= thirtyAgo) recentCount += 1;
          else if (t >= sixtyAgo) previousCount += 1;
        }
      }

      const fraudRate = complaints.length > 0 ? Math.round((fraudCount / complaints.length) * 100) : 0;
      let trendSigned = 0;
      if (previousCount > 0) {
        trendSigned = Number((((recentCount - previousCount) / previousCount) * 100).toFixed(1));
      }

      const { brand, legal } = formatCompanyDisplay(company.company);
      complaints.sort((a, b) => (b.date_received || '').localeCompare(a.date_received || ''));

      return {
        ...company,
        brand,
        legal,
        barPct: Math.max(4, Math.round((company.total / maxTotal) * 100)),
        fraudRate,
        trendSigned,
        complaints,
      };
    });
  }, [data, rawData]);

  const sortedData = useMemo(() => {
    return [...enhancedData].sort((a, b) => {
      if (sortBy === 'brand') {
        return sortOrder === 'desc'
          ? b.brand.localeCompare(a.brand)
          : a.brand.localeCompare(b.brand);
      }
      const aVal = a[sortBy] ?? 0;
      const bVal = b[sortBy] ?? 0;
      return sortOrder === 'desc' ? bVal - aVal : aVal - bVal;
    });
  }, [enhancedData, sortBy, sortOrder]);

  const visibleCompanies = showAll ? sortedData : sortedData.slice(0, 8);

  const handleSort = (col) => {
    if (sortBy === col) {
      setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortOrder(col === 'brand' ? 'asc' : 'desc');
    }
  };

  const sortArrow = (col) => {
    if (sortBy !== col) return '';
    return sortOrder === 'desc' ? ' ↓' : ' ↑';
  };

  if (!data || data.length === 0) {
    return (
      <section className="cs-section-card" aria-label="Company Intelligence Leaderboard">
        <h2 className="cs-section-heading">Company Intelligence</h2>
        <p className="cs-section-meta" style={{ marginTop: 12 }}>No company data matches the current filters.</p>
      </section>
    );
  }

  return (
    <section className="cs-section-card" aria-label="Company Intelligence Leaderboard">
      <div className="cs-section-head-row">
        <div className="cs-section-title-inline">
          <h2 className="cs-section-heading">Company Intelligence</h2>
          <span className="cs-section-meta">
            {sortedData.length} companies tracked · Click headers to sort · Click any row to inspect
          </span>
        </div>
      </div>

      <div className="cs-table-scroll">
        <table className="cs-leaderboard">
          <thead>
            <tr>
              <th className={sortBy === 'brand' ? 'sorted' : ''} onClick={() => handleSort('brand')}>
                Company{sortArrow('brand')}
              </th>
              <th className={sortBy === 'total' ? 'sorted' : ''} onClick={() => handleSort('total')}>
                Volume{sortArrow('total')}
              </th>
              <th className={sortBy === 'timelyRate' ? 'sorted' : ''} onClick={() => handleSort('timelyRate')}>
                Timely %{sortArrow('timelyRate')}
              </th>
              <th className={sortBy === 'fraudRate' ? 'sorted' : ''} onClick={() => handleSort('fraudRate')}>
                Fraud %{sortArrow('fraudRate')}
              </th>
              <th className={sortBy === 'reliefRate' ? 'sorted' : ''} onClick={() => handleSort('reliefRate')}>
                Relief %{sortArrow('reliefRate')}
              </th>
              <th className={sortBy === 'trendSigned' ? 'sorted' : ''} onClick={() => handleSort('trendSigned')}>
                30D Trend{sortArrow('trendSigned')}
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleCompanies.map((c) => {
              const isUp = c.trendSigned > 0;
              const isDown = c.trendSigned < 0;
              const trendCls = isUp ? 'cs-trend-up' : isDown ? 'cs-trend-down' : '';
              const arrow = isUp ? '↑' : isDown ? '↓' : '·';
              return (
                <tr
                  key={c.company}
                  onClick={() => {
                    setSelectedCompany(c);
                    setVisibleComplaints(MODAL_PAGE_SIZE);
                  }}
                >
                  <td>
                    <div className="cs-co-name">{c.brand}</div>
                    <div className="cs-co-legal">{c.legal}</div>
                  </td>
                  <td className="cs-vol-cell">
                    <div className="cs-vol-num">{c.total.toLocaleString()}</div>
                    <div className="cs-vol-track">
                      <div className="cs-vol-fill" style={{ width: `${c.barPct}%` }} />
                    </div>
                  </td>
                  <td>{c.timelyRate}%</td>
                  <td>{c.fraudRate}%</td>
                  <td>
                    <div className="cs-relief-wrap">
                      <div className="cs-relief-track">
                        <div
                          className="cs-relief-fill"
                          style={{ width: `${Math.min(100, c.reliefRate * 2.5)}%` }}
                        />
                      </div>
                      <span>{c.reliefRate}%</span>
                    </div>
                  </td>
                  <td>
                    <span className={`cs-trend-cell ${trendCls}`}>
                      {arrow} {Math.abs(c.trendSigned)}%
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {sortedData.length > 8 && (
        <button
          type="button"
          className="cs-show-more-btn"
          onClick={() => setShowAll((prev) => !prev)}
        >
          {showAll ? 'Show top 8 companies' : `Show all ${sortedData.length} companies`}
        </button>
      )}

      {selectedCompany && (
        <div
          className="cs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="companyModalTitle"
          onClick={() => setSelectedCompany(null)}
        >
          <div className="cs-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="cs-modal-head">
              <div>
                <h3 id="companyModalTitle" className="cs-modal-title">{selectedCompany.brand}</h3>
                <div className="cs-modal-sub">{selectedCompany.legal} · CFPB Tracked Entity</div>
              </div>
              <button
                type="button"
                className="cs-modal-close"
                aria-label="Close company modal"
                onClick={() => setSelectedCompany(null)}
              >
                Esc ✕
              </button>
            </div>

            <div className="cs-modal-body">
              <div className="cs-modal-metrics">
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Volume</div>
                  <div className="cs-modal-metric-val">{selectedCompany.total.toLocaleString()}</div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Timely %</div>
                  <div className="cs-modal-metric-val">{selectedCompany.timelyRate}%</div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Fraud %</div>
                  <div className="cs-modal-metric-val">{selectedCompany.fraudRate}%</div>
                </div>
                <div className="cs-modal-metric">
                  <div className="cs-modal-metric-label">Relief %</div>
                  <div className="cs-modal-metric-val">{selectedCompany.reliefRate}%</div>
                </div>
              </div>

              <div className="cs-section-meta" style={{ marginBottom: 8 }}>
                Recent Complaints ({Math.min(visibleComplaints, selectedCompany.complaints.length)} of{' '}
                {selectedCompany.complaints.length.toLocaleString()})
              </div>

              {selectedCompany.complaints.slice(0, visibleComplaints).map((c) => {
                const dateStr = c.date_received
                  ? new Date(c.date_received).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : 'N/A';
                return (
                  <div key={c.complaint_id} className="cs-complaint-item">
                    <div className="cs-complaint-meta">
                      <span>
                        <strong className="cs-complaint-id">#{c.complaint_id}</strong> · {c.issue || 'Complaint'}
                      </span>
                      <span>
                        {dateStr} {c.state ? `· ${c.state}` : ''}
                      </span>
                    </div>
                    <p className="cs-complaint-text">
                      {c.complaint_what_happened
                        ? c.complaint_what_happened.slice(0, 380) +
                          (c.complaint_what_happened.length > 380 ? '…' : '')
                        : `Company response: ${c.company_response || 'N/A'} · Timely: ${c.timely || 'N/A'}`}
                    </p>
                  </div>
                );
              })}

              {selectedCompany.complaints.length > visibleComplaints && (
                <button
                  type="button"
                  className="cs-show-more-btn"
                  onClick={() => setVisibleComplaints((prev) => prev + MODAL_PAGE_SIZE)}
                >
                  Load {Math.min(MODAL_PAGE_SIZE, selectedCompany.complaints.length - visibleComplaints)} more
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
