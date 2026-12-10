import { useState, useEffect, useRef } from 'react';
import { formatCompanyDisplay } from '../utils/companyNames';

const DATE_RANGES = [
  { label: 'All Time', value: 'all' },
  { label: '6M', value: '6m' },
  { label: '1Y', value: '1y' },
  { label: '2Y', value: '2y' },
  { label: 'Custom', value: 'custom' },
];

function getDateFrom(range) {
  if (range === 'all') return undefined;
  const now = new Date();
  const months = range === '6m' ? 6 : range === '1y' ? 12 : 24;
  now.setMonth(now.getMonth() - months);
  return now.toISOString().slice(0, 10);
}

function CustomDropdown({ id, label, value, options, onSelect }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const currentOpt = options.find((o) => o.value === value) || options[0];

  return (
    <div className={`cs-select-wrap${open ? ' open' : ''}`} ref={wrapRef} id={id}>
      <button
        type="button"
        className="cs-filter-select"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((prev) => !prev)}
      >
        {currentOpt ? currentOpt.buttonLabel : label}
      </button>
      <svg
        className="cs-icon cs-select-chevron"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polyline points="6 9 12 15 18 9" />
      </svg>
      {open && (
        <div className="cs-dropdown-menu" role="listbox" aria-label={label}>
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              className={`cs-dropdown-option${opt.value === value ? ' selected' : ''}`}
              onClick={() => {
                onSelect(opt.value);
                setOpen(false);
              }}
            >
              <span>{opt.menuLabel}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Filters({ filters, setFilters, companies, issues }) {
  const [rangeMode, setRangeMode] = useState('all');

  const handleChange = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const handleRange = (range) => {
    setRangeMode(range);
    if (range === 'custom') return;
    const dateFrom = getDateFrom(range);
    setFilters((prev) => ({ ...prev, dateFrom, dateTo: undefined }));
  };

  const companyOptions = [
    {
      value: 'all',
      buttonLabel: `Company: All (${companies.length})`,
      menuLabel: `All Companies (${companies.length})`,
    },
    ...companies.map((raw) => {
      const { brand } = formatCompanyDisplay(raw);
      const short = brand.length > 26 ? `${brand.slice(0, 26)}…` : brand;
      return {
        value: raw,
        buttonLabel: `Company: ${short}`,
        menuLabel: brand,
      };
    }),
  ];

  const issueOptions = [
    {
      value: 'all',
      buttonLabel: `Issue: All CFPB Issues (${issues.length})`,
      menuLabel: `All CFPB Issues (${issues.length})`,
    },
    ...issues.map((iss) => {
      const short = iss.length > 28 ? `${iss.slice(0, 28)}…` : iss;
      return {
        value: iss,
        buttonLabel: `Issue: ${short}`,
        menuLabel: iss,
      };
    }),
  ];

  const activeFiltersCount = Object.values(filters).filter((v) => v && v !== 'all').length;

  return (
    <div className="cs-filter-bar" role="region" aria-label="Global Filters">
      <div className="cs-filter-selects">
        <CustomDropdown
          id="companyDropdown"
          label="Filter by Company"
          value={filters.company || 'all'}
          options={companyOptions}
          onSelect={(val) => handleChange('company', val)}
        />

        <CustomDropdown
          id="issueDropdown"
          label="Filter by CFPB Issue"
          value={filters.issue || 'all'}
          options={issueOptions}
          onSelect={(val) => handleChange('issue', val)}
        />

        {filters.state && (
          <span className="cs-active-chip">
            State: <strong>{filters.state}</strong>
            <button
              type="button"
              aria-label={`Clear state filter ${filters.state}`}
              onClick={() => handleChange('state', null)}
            >
              ✕
            </button>
          </span>
        )}

        {activeFiltersCount > 0 && (
          <button
            type="button"
            className="cs-agency-pill"
            onClick={() => {
              setFilters({});
              setRangeMode('all');
            }}
          >
            Reset ({activeFiltersCount})
          </button>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {rangeMode === 'custom' && (
          <>
            <input
              type="date"
              className="cs-date-input"
              aria-label="Start date"
              value={filters.dateFrom || ''}
              onChange={(e) => handleChange('dateFrom', e.target.value || undefined)}
            />
            <input
              type="date"
              className="cs-date-input"
              aria-label="End date"
              value={filters.dateTo || ''}
              onChange={(e) => handleChange('dateTo', e.target.value || undefined)}
            />
          </>
        )}

        <div className="cs-segmented" role="group" aria-label="Timeframe">
          {DATE_RANGES.map((r) => (
            <button
              key={r.value}
              type="button"
              className={`cs-seg-btn${rangeMode === r.value ? ' active' : ''}`}
              onClick={() => handleRange(r.value)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
