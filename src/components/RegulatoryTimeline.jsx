import { useMemo, useState } from 'react';
import { useRegulatoryNews } from '../hooks/useRegulatoryNews';
import regulatoryActions from '../data/regulatoryActions.json';

const AGENCIES = ['ALL', 'SEC', 'DOJ', 'CFTC', 'NYAG', 'FTC', 'CFPB', 'OFAC'];

function badgeClass(agency) {
  switch (agency) {
    case 'SEC': return 'cs-badge-sec';
    case 'CFPB': return 'cs-badge-cfpb';
    case 'DOJ': return 'cs-badge-doj';
    case 'CFTC': return 'cs-badge-cftc';
    case 'NYAG': return 'cs-badge-nyag';
    case 'FTC': return 'cs-badge-ftc';
    case 'OFAC': return 'cs-badge-ofac';
    default: return 'cs-badge-news';
  }
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const d = new Date(`${dateStr}T12:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    }
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function RegulatoryTimeline() {
  const [activeTab, setActiveTab] = useState('enforcement');
  const [selectedAgency, setSelectedAgency] = useState('ALL');
  const [enfLimit, setEnfLimit] = useState(6);
  const [newsLimit, setNewsLimit] = useState(9);

  const { news } = useRegulatoryNews(300000);

  // Separate genuine agency-tagged / enforcement-related items from general crypto news
  const { enforcementFeed, cryptoNewsFeed } = useMemo(() => {
    const enf = [];
    const general = [];

    for (const item of news) {
      const agency = item.inferredAgency || item.agency || 'NEWS';
      if (agency !== 'NEWS') {
        enf.push({ ...item, displayAgency: agency });
      } else {
        general.push({ ...item, displayAgency: 'NEWS' });
      }
    }

    // Also include curated enforcement actions as fallback/enrichment so every agency pill has depth
    const curatedMapped = regulatoryActions.map((a) => ({
      title: `${a.agency} — ${a.target}: ${a.action}`,
      description: a.description,
      date: a.date,
      url: a.url,
      displayAgency: a.agency,
      source: `${a.agency} Official`,
    }));

    const combinedEnf = [...enf, ...curatedMapped].sort(
      (a, b) => new Date(b.date) - new Date(a.date)
    );

    return { enforcementFeed: combinedEnf, cryptoNewsFeed: general };
  }, [news]);

  const filteredEnforcement = useMemo(
    () =>
      enforcementFeed.filter(
        (item) => selectedAgency === 'ALL' || item.displayAgency === selectedAgency
      ),
    [enforcementFeed, selectedAgency]
  );

  const sortedNotableCases = useMemo(
    () => [...regulatoryActions].sort((a, b) => new Date(b.date) - new Date(a.date)),
    []
  );

  return (
    <section className="cs-section-card" aria-label="Regulatory Enforcement and Crypto News">
      <div className="cs-section-head-row">
        <h2 className="cs-section-heading">Regulatory Enforcement &amp; Crypto News</h2>
        <div className="cs-tabs-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'enforcement'}
            className={`cs-tab-btn${activeTab === 'enforcement' ? ' active' : ''}`}
            onClick={() => setActiveTab('enforcement')}
          >
            Enforcement Actions ({enforcementFeed.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'cases'}
            className={`cs-tab-btn${activeTab === 'cases' ? ' active' : ''}`}
            onClick={() => setActiveTab('cases')}
          >
            Notable Cases ({sortedNotableCases.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'news'}
            className={`cs-tab-btn${activeTab === 'news' ? ' active' : ''}`}
            onClick={() => setActiveTab('news')}
          >
            Crypto News ({cryptoNewsFeed.length})
          </button>
        </div>
      </div>

      {activeTab === 'enforcement' && (
        <div>
          <div className="cs-agency-pills" role="group" aria-label="Filter by Agency">
            {AGENCIES.map((ag) => (
              <button
                key={ag}
                type="button"
                className={`cs-agency-pill${selectedAgency === ag ? ' active' : ''}`}
                onClick={() => {
                  setSelectedAgency(ag);
                  setEnfLimit(6);
                }}
              >
                {ag === 'ALL' ? 'All Agencies' : ag}
              </button>
            ))}
          </div>

          <div className="cs-news-grid">
            {filteredEnforcement.slice(0, enfLimit).map((item, idx) => (
              <article key={`${item.url || item.title}-${idx}`} className="cs-news-card">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span className={`cs-agency-badge ${badgeClass(item.displayAgency)}`}>
                      {item.displayAgency}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{item.source}</span>
                  </div>
                  <h3 className="cs-news-title">{item.title}</h3>
                  {item.description && <p className="cs-news-desc">{item.description}</p>}
                </div>
                <div className="cs-news-foot">
                  <span>{formatDate(item.date)}</span>
                  {item.url && (
                    <a
                      className="cs-read-link"
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Source ↗
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>

          {filteredEnforcement.length > enfLimit && (
            <button
              type="button"
              className="cs-show-more-btn"
              onClick={() => setEnfLimit((prev) => prev + 6)}
            >
              Show more ({(filteredEnforcement.length - enfLimit).toLocaleString()} remaining)
            </button>
          )}
        </div>
      )}

      {activeTab === 'cases' && (
        <div className="cs-cases-grid">
          {sortedNotableCases.map((c, idx) => (
            <div key={`${c.target}-${idx}`} className="cs-case-card">
              <div>
                <div className="cs-case-top">
                  <span className="cs-case-name">{c.target}</span>
                  <span className="cs-case-status">
                    {c.agency} · {c.action}
                  </span>
                </div>
                <p className="cs-case-desc">{c.description}</p>
              </div>
              <div className="cs-news-foot">
                <span>{formatDate(c.date)}</span>
                {c.url && (
                  <a
                    className="cs-read-link"
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Filing ↗
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'news' && (
        <div>
          <div className="cs-news-grid">
            {cryptoNewsFeed.slice(0, newsLimit).map((item, idx) => (
              <article key={`${item.url || item.title}-${idx}`} className="cs-news-card">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span className="cs-agency-badge cs-badge-news">{item.source || 'NEWS'}</span>
                    <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{formatDate(item.date)}</span>
                  </div>
                  <h3 className="cs-news-title">{item.title}</h3>
                  {item.description && <p className="cs-news-desc">{item.description}</p>}
                </div>
                <div className="cs-news-foot">
                  <span>Crypto Regulation Feed</span>
                  {item.url && (
                    <a
                      className="cs-read-link"
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Read ↗
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>

          {cryptoNewsFeed.length > newsLimit && (
            <button
              type="button"
              className="cs-show-more-btn"
              onClick={() => setNewsLimit((prev) => prev + 9)}
            >
              Show more ({(cryptoNewsFeed.length - newsLimit).toLocaleString()} remaining)
            </button>
          )}
        </div>
      )}
    </section>
  );
}
