import { useMemo, useState, useEffect } from 'react';
import aiClassifications from '../data/classifications.json';
import { formatCompanyDisplay } from '../utils/companyNames';

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CFPB_ISSUE_TO_CATEGORY = {
  'Fraud or scam': 'fraud',
  'Unauthorized transactions or other transaction problem': 'fraud',
  'Identity theft protection or other monitoring services': 'fraud',
  'Money was not available when promised': 'withdrawal',
  'Problem adding money': 'withdrawal',
  'Problem with a purchase or transfer': 'withdrawal',
  'Trouble accessing funds in your mobile or digital wallet': 'locked_account',
  'Managing, opening, or closing your mobile wallet account': 'locked_account',
  'Closing an account': 'locked_account',
  'Opening an account': 'locked_account',
  'Managing an account': 'locked_account',
  'Confusing or missing disclosures': 'fees',
  'Unexpected or other fees': 'fees',
  'Wrong amount charged or received': 'fees',
  'Fees or interest': 'fees',
  'Problem with customer service': 'customer_service',
  'Other service problem': 'customer_service',
  'Confusing or misleading advertising or marketing': 'other',
  'Other transaction problem': 'other',
};

const ISSUE_PATTERNS = [
  {
    id: 'fraud',
    label: 'Fraud/Scam Reports',
    action: 'Enhance fraud detection & recovery',
    keywords: [
      'unauthorized transaction', 'unauthorized access', 'money stolen', 'account hacked',
      'scam', 'scammed', 'scammer', 'fraud', 'fraudulent', 'defrauded', 'stolen',
      'theft', 'hacked', 'hack', 'unauthorized', 'phishing', 'impersonation', 'identity theft',
    ],
  },
  {
    id: 'locked_account',
    label: 'Account Access',
    action: 'Streamline unlock & verification',
    keywords: [
      'account locked', 'account frozen', 'account suspended', 'account closure',
      'locked me out', 'unable to access', 'locked', 'suspended', 'frozen', 'disabled',
      'restricted', 'blocked', 'cannot login', 'login issue', 'access denied',
    ],
  },
  {
    id: 'withdrawal',
    label: 'Withdrawal Problems',
    action: 'Review processing times & limits',
    keywords: [
      'withdrawal pending', 'funds stuck', 'money stuck', 'withdraw', 'withdrawal',
      'transfer out', 'cash out', 'wire transfer', 'bank transfer', 'holding my funds',
    ],
  },
  {
    id: 'other',
    label: 'Other Issues',
    action: 'Monitor emerging patterns',
    keywords: [],
  },
  {
    id: 'fees',
    label: 'Fee Disputes',
    action: 'Improve fee disclosure',
    keywords: [
      'unexpected fee', 'hidden charge', 'excessive fee', 'fee charged',
      'fee', 'fees', 'overcharged', 'hidden fees', 'spread', 'conversion fee',
    ],
  },
  {
    id: 'verification',
    label: 'Verification Issues',
    action: 'Clarify KYC document flow',
    keywords: [
      'identity verification', 'verification process', 'upload documents', 'pending verification',
      'verification', 'kyc', 'id verification', 'selfie', 'photo id', 'drivers license',
      'passport', 'proof of address', 'utility bill', 'failed verification',
    ],
  },
  {
    id: 'customer_service',
    label: 'Support Response',
    action: 'Tighten response SLAs',
    keywords: [
      'customer service', 'no help', 'no reply', 'unresponsive', 'customer support',
      'no response', 'not responding', 'never responded', 'ignored', 'ticket', 'automated',
    ],
  },
];

const COMPILED_PATTERNS = ISSUE_PATTERNS.map((p) => ({
  ...p,
  regexes: p.keywords.map((kw) => new RegExp(`\\b${escapeRegex(kw)}\\b`, 'i')),
}));

const MODAL_PAGE_SIZE = 25;

export function IssueInsights({ data, onSummaryComputed }) {
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [visibleCount, setVisibleCount] = useState(MODAL_PAGE_SIZE);
  const [modalQuery, setModalQuery] = useState('');

  useEffect(() => {
    if (!selectedCategory) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setSelectedCategory(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedCategory]);

  const { categories, top2Share, top2Count } = useMemo(() => {
    if (!data || data.length === 0) {
      return { categories: [], top2Share: 0, top2Count: 0 };
    }

    const buckets = new Map();
    ISSUE_PATTERNS.forEach((p) => buckets.set(p.id, []));

    for (const complaint of data) {
      const id = String(complaint.complaint_id);
      const aiCat = aiClassifications[id];
      if (aiCat && buckets.has(aiCat)) {
        buckets.get(aiCat).push(complaint);
        continue;
      }

      const narrative = complaint.complaint_what_happened || '';
      let matchedId = null;

      if (narrative.length > 50) {
        for (const p of COMPILED_PATTERNS) {
          if (p.id === 'other') continue;
          if (p.regexes.some((rx) => rx.test(narrative))) {
            matchedId = p.id;
            break;
          }
        }
      }

      if (!matchedId && complaint.issue) {
        matchedId = CFPB_ISSUE_TO_CATEGORY[complaint.issue] || null;
      }

      buckets.get(matchedId || 'other').push(complaint);
    }

    const list = ISSUE_PATTERNS.map((p) => {
      const items = buckets.get(p.id) || [];
      items.sort((a, b) => (b.date_received || '').localeCompare(a.date_received || ''));
      const shareNum = (items.length / data.length) * 100;
      return {
        ...p,
        count: items.length,
        share: `${shareNum.toFixed(1)}%`,
        complaints: items,
      };
    }).sort((a, b) => b.count - a.count);

    const maxCount = list[0]?.count || 1;
    const withPct = list.map((item) => ({
      ...item,
      barPct: Math.max(4, Math.round((item.count / maxCount) * 100)),
    }));

    const t2Count = (withPct[0]?.count || 0) + (withPct[1]?.count || 0);
    const t2Share = Math.round((t2Count / data.length) * 100);

    return { categories: withPct, top2Share: t2Share, top2Count: t2Count };
  }, [data]);

  useEffect(() => {
    if (onSummaryComputed && categories.length >= 2) {
      onSummaryComputed({
        top2Share,
        top2Count,
        top1Label: categories[0].label,
        top2Label: categories[1].label,
      });
    }
  }, [categories, top2Share, top2Count, onSummaryComputed]);

  const filteredModalComplaints = useMemo(() => {
    if (!selectedCategory) return [];
    const q = modalQuery.trim().toLowerCase();
    if (!q) return selectedCategory.complaints;
    return selectedCategory.complaints.filter((c) => {
      const blob = `${c.complaint_id || ''} ${c.company || ''} ${c.state || ''} ${c.complaint_what_happened || ''} ${c.issue || ''}`.toLowerCase();
      return blob.includes(q);
    });
  }, [selectedCategory, modalQuery]);

  const displayedComplaints = filteredModalComplaints.slice(0, visibleCount);

  return (
    <div className="cs-section-card" style={{ marginTop: 0 }}>
      <div className="cs-card-eyebrow">Issue Pattern Analysis</div>
      <h2 className="cs-card-heading">
        Top 2 issues account for {top2Share}% of all {(data?.length || 0).toLocaleString()} complaints
      </h2>

      <div className="cs-issue-list">
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className="cs-issue-row"
            onClick={() => {
              setSelectedCategory(cat);
              setVisibleCount(MODAL_PAGE_SIZE);
              setModalQuery('');
            }}
          >
            <div className="cs-issue-head">
              <span className="cs-issue-name">{cat.label}</span>
              <span className="cs-issue-stats">
                <strong>{cat.count.toLocaleString()}</strong> · {cat.share}
              </span>
            </div>
            <div className="cs-bar-track">
              <div className="cs-bar-fill-mint" style={{ width: `${cat.barPct}%` }} />
            </div>
            <div className="cs-issue-action">
              <span>Action: {cat.action}</span>
              <span className="cs-issue-inspect">Inspect →</span>
            </div>
          </button>
        ))}
      </div>

      {selectedCategory && (
        <div
          className="cs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="issueModalTitle"
          onClick={() => setSelectedCategory(null)}
        >
          <div className="cs-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="cs-modal-head">
              <div>
                <h3 id="issueModalTitle" className="cs-modal-title">{selectedCategory.label}</h3>
                <div className="cs-modal-sub">
                  {selectedCategory.count.toLocaleString()} complaints ({selectedCategory.share}) · Action: {selectedCategory.action}
                </div>
              </div>
              <button
                type="button"
                className="cs-modal-close"
                aria-label="Close issue modal"
                onClick={() => setSelectedCategory(null)}
              >
                Esc ✕
              </button>
            </div>

            <div className="cs-modal-body">
              <div style={{ marginBottom: 12 }}>
                <input
                  type="text"
                  className="cs-lookup-input"
                  style={{ width: '100%', padding: '0 12px' }}
                  placeholder="Filter complaints by company, state, ID, or keyword..."
                  aria-label="Filter category complaints"
                  value={modalQuery}
                  onChange={(e) => {
                    setModalQuery(e.target.value);
                    setVisibleCount(MODAL_PAGE_SIZE);
                  }}
                />
              </div>

              <div className="cs-section-meta" style={{ marginBottom: 8 }}>
                Showing {displayedComplaints.length} of {filteredModalComplaints.length.toLocaleString()} matching complaints
              </div>

              {displayedComplaints.map((c) => {
                const { brand } = formatCompanyDisplay(c.company);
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
                        <strong className="cs-complaint-id">#{c.complaint_id}</strong> · {brand}
                      </span>
                      <span>
                        {dateStr} {c.state ? `· ${c.state}` : ''}
                      </span>
                    </div>
                    <p className="cs-complaint-text">
                      {c.complaint_what_happened
                        ? c.complaint_what_happened.slice(0, 420) +
                          (c.complaint_what_happened.length > 420 ? '…' : '')
                        : `${c.issue || 'Consumer complaint'} (${c.company_response || 'Closed'})`}
                    </p>
                  </div>
                );
              })}

              {filteredModalComplaints.length > visibleCount && (
                <button
                  type="button"
                  className="cs-show-more-btn"
                  onClick={() => setVisibleCount((prev) => prev + MODAL_PAGE_SIZE)}
                >
                  Load {Math.min(MODAL_PAGE_SIZE, filteredModalComplaints.length - visibleCount)} more (
                  {(filteredModalComplaints.length - visibleCount).toLocaleString()} remaining)
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
