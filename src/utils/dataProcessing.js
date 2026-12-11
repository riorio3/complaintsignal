const CFPB_FRAUD_ISSUES = new Set([
  'Fraud or scam',
  'Unauthorized transactions or other transaction problem',
  'Identity theft protection or other monitoring services',
]);

/**
 * Determine whether a complaint is fraud-related, preferring AI narrative
 * classification when present and falling back to official CFPB fraud issues
 * so newly synced filings stay accurate immediately.
 */
export function isFraudComplaint(complaint, aiClassifications = {}) {
  const aiCat = aiClassifications[String(complaint.complaint_id)];
  if (aiCat) return aiCat === 'fraud';
  return CFPB_FRAUD_ISSUES.has(complaint.issue);
}

/**
 * Format an ISO date or timestamp string ("YYYY-MM-DD" or "YYYY-MM-DDTHH:mm:ss...")
 * strictly by its calendar date without local-timezone day shifting.
 */
export function formatCalendarDate(dateStr, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const ymd = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return 'N/A';
  const dt = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return 'N/A';
  return dt.toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
}

/**
 * Map any ISO date or timestamp string to its UTC Monday week key ("YYYY-MM-DD").
 * Prevents timezone boundary splits between -05:00 and .000Z timestamps.
 */
export function getUtcMondayKey(dateStr) {
  const ymd = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

/**
 * Format a Monday week key ("YYYY-MM-DD") as a human-readable Mon–Sun date range
 * (e.g. "Nov 30 – Dec 6, 2026").
 */
export function formatWeekRange(mondayKey) {
  const ymd = String(mondayKey || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return mondayKey;
  const [y, m, d] = ymd.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const end = new Date(Date.UTC(y, m - 1, d + 6, 12, 0, 0));
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const sameMonth = sameYear && start.getUTCMonth() === end.getUTCMonth();

  if (sameMonth) {
    const startStr = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return `${startStr} – ${end.getUTCDate()}, ${end.getUTCFullYear()}`;
  }
  if (sameYear) {
    const startStr = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const endStr = end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    return `${startStr} – ${endStr}`;
  }
  const startStr = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const endStr = end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `${startStr} – ${endStr}`;
}

/**
 * Group complaints by calendar month ("YYYY-MM") without local-timezone day shifting.
 */
export function groupByMonth(complaints) {
  const grouped = {};

  complaints.forEach(complaint => {
    const date = complaint.date_received;
    if (!date) return;

    const monthKey = String(date).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) return;

    if (!grouped[monthKey]) {
      grouped[monthKey] = 0;
    }
    grouped[monthKey]++;
  });

  // Convert to array and sort by date
  return Object.entries(grouped)
    .map(([month, count]) => ({
      month,
      label: formatCalendarDate(`${month}-01`, { month: 'short', year: 'numeric' }),
      count,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Group complaints by issue type
 */
export function groupByIssue(complaints) {
  const grouped = {};

  complaints.forEach(complaint => {
    const issue = complaint.issue || 'Unknown';

    if (!grouped[issue]) {
      grouped[issue] = 0;
    }
    grouped[issue]++;
  });

  // Convert to array and sort by count
  return Object.entries(grouped)
    .map(([issue, count]) => ({ issue, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Group complaints by company
 */
export function groupByCompany(complaints) {
  const grouped = {};

  complaints.forEach(complaint => {
    const company = complaint.company || 'Unknown';

    if (!grouped[company]) {
      grouped[company] = {
        total: 0,
        timelyResponse: 0,
        disputed: 0,
        closedWithRelief: 0,
      };
    }

    grouped[company].total++;

    if (complaint.timely === 'Yes') {
      grouped[company].timelyResponse++;
    }

    if (complaint.consumer_disputed === 'Yes') {
      grouped[company].disputed++;
    }

    if (
      complaint.company_response &&
      complaint.company_response.toLowerCase().includes('relief')
    ) {
      grouped[company].closedWithRelief++;
    }
  });

  // Convert to array with percentages
  return Object.entries(grouped)
    .map(([company, stats]) => ({
      company,
      total: stats.total,
      timelyRate: stats.total > 0 ? Math.round((stats.timelyResponse / stats.total) * 100) : 0,
      disputeRate: stats.total > 0 ? Math.round((stats.disputed / stats.total) * 100) : 0,
      reliefRate: stats.total > 0 ? Math.round((stats.closedWithRelief / stats.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

/**
 * Calculate summary metrics with automatic month-over-month trend
 */
export function calculateMetrics(complaints) {
  const total = complaints.length;

  const timelyCount = complaints.filter(c => c.timely === 'Yes').length;
  const timelyRate = total > 0 ? Math.round((timelyCount / total) * 100) : 0;

  // Find most common issue
  const issueGroups = groupByIssue(complaints);
  const topIssue = issueGroups[0]?.issue || 'N/A';

  // Calculate month-over-month trend from the data
  let trend = 'neutral';
  let trendPercent = 0;

  if (complaints.length > 0) {
    let latestMs = 0;
    for (const c of complaints) {
      if (c.date_received) {
        const ms = Date.parse(c.date_received);
        if (ms > latestMs) latestMs = ms;
      }
    }
    const refMs = latestMs || Date.now();
    const thirtyDaysAgo = refMs - 30 * 24 * 60 * 60 * 1000;
    const sixtyDaysAgo = refMs - 60 * 24 * 60 * 60 * 1000;

    const recentComplaints = complaints.filter(c => {
      if (!c.date_received) return false;
      const ms = Date.parse(c.date_received);
      return ms >= thirtyDaysAgo;
    }).length;

    const previousComplaints = complaints.filter(c => {
      if (!c.date_received) return false;
      const ms = Date.parse(c.date_received);
      return ms >= sixtyDaysAgo && ms < thirtyDaysAgo;
    }).length;

    if (previousComplaints > 0) {
      trendPercent = Math.round(((recentComplaints - previousComplaints) / previousComplaints) * 100);
      trend = trendPercent > 0 ? 'up' : trendPercent < 0 ? 'down' : 'neutral';
    }
  }

  return {
    total,
    timelyRate,
    topIssue,
    trend,
    trendPercent: Math.abs(trendPercent),
  };
}

/**
 * Get unique issues from complaints
 */
export function getUniqueIssues(complaints) {
  const issues = new Set();
  complaints.forEach(c => {
    if (c.issue) issues.add(c.issue);
  });
  return Array.from(issues).sort();
}

/**
 * Get unique companies from complaints
 */
export function getUniqueCompanies(complaints) {
  const companies = new Set();
  complaints.forEach(c => {
    if (c.company) companies.add(c.company);
  });
  return Array.from(companies).sort();
}
