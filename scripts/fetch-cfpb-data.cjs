#!/usr/bin/env node

/**
 * CFPB Crypto Complaints Data Fetcher
 *
 * Incrementally fetches new crypto-related complaints from the CFPB Consumer
 * Complaint Database API. Merges new complaints into the existing dataset,
 * deduplicating by complaint ID.
 *
 * Usage: node scripts/fetch-cfpb-data.cjs
 */

const fs = require('fs');
const path = require('path');

// Configuration
const CONFIG = {
  API_BASE: 'https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/',
  PAGE_SIZE: 500,
  OUTPUT_FILE: path.join(__dirname, '..', 'src', 'data', 'complaints.json'),
  REQUEST_DELAY_MS: 250,
  REQUEST_TIMEOUT_MS: 20000,
  MAX_RETRIES: 4,
  RETRY_DELAY_MS: 2000,
  LOOKBACK_DAYS: 45,
};

// Pure crypto companies — keep ALL complaints
const PURE_CRYPTO_COMPANIES = new Set([
  'Coinbase, Inc.',
  'Foris DAX, Inc.',
  'Winklevoss Exchange LLC',
  'BAM Management US Holdings Inc.',
  'Payward Ventures Inc. dba Kraken',
  'Blockchain.com, Inc.',
  'Abra',
  'BlockFi Inc',
  'Paxos Trust Company, LLC',
  'Voyager Digital (Canada) Ltd.',
  'Celsius Network LLC',
  'FTX Trading Ltd.',
]);

// Mixed companies — filter to crypto-relevant sub_products only
const MIXED_COMPANIES = new Set([
  'Block, Inc.',
  'Paypal Holdings, Inc',
  'ROBINHOOD MARKETS INC.',
]);

// Sub-products to keep for mixed companies (crypto-relevant only)
const CRYPTO_SUB_PRODUCTS = new Set([
  'Virtual currency',
  'Mobile or digital wallet',
]);

function isCryptoRelevant(hit) {
  const company = hit._source?.company || '';
  if (PURE_CRYPTO_COMPANIES.has(company)) return true;
  if (MIXED_COMPANIES.has(company)) {
    const subProduct = hit._source?.sub_product || '';
    return CRYPTO_SUB_PRODUCTS.has(subProduct);
  }
  // Unknown company (e.g. from old data) — keep as-is
  return true;
}

// Crypto-related companies to fetch
const CRYPTO_COMPANIES = [
  'Block, Inc.',
  'Coinbase, Inc.',
  'ROBINHOOD MARKETS INC.',
  'Foris DAX, Inc.',
  'Paypal Holdings, Inc',
  'Winklevoss Exchange LLC',
  'BAM Management US Holdings Inc.',
  'Payward Ventures Inc. dba Kraken',
  'Blockchain.com, Inc.',
  'Abra',
  'BlockFi Inc',
  'Paxos Trust Company, LLC',
  'Voyager Digital (Canada) Ltd.',
  'Celsius Network LLC',
  'FTX Trading Ltd.',
];

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function buildUrl(params = {}) {
  const url = new URL(CONFIG.API_BASE);

  // Add company filters
  CRYPTO_COMPANIES.forEach(company => {
    url.searchParams.append('company', company);
  });

  // Also include Virtual currency sub_product
  url.searchParams.append('sub_product', 'Virtual currency');

  // Pagination
  url.searchParams.set('size', CONFIG.PAGE_SIZE.toString());
  url.searchParams.set('sort', 'created_date_desc');

  // Date filters for incremental fetching or targeted backfills
  if (params.date_received_min) {
    url.searchParams.set('date_received_min', params.date_received_min);
  }
  if (params.date_received_max) {
    url.searchParams.set('date_received_max', params.date_received_max);
  }

  if (params.search_after) {
    url.searchParams.set('search_after', params.search_after);
  } else if (params.frm) {
    url.searchParams.set('frm', params.frm.toString());
  }

  return url.toString();
}

async function fetchPage(params = {}) {
  const url = buildUrl(params);

  for (let attempt = 1; attempt <= CONFIG.MAX_RETRIES; attempt++) {
    try {
      console.log(`  Fetching: frm=${params.frm || 0}, search_after=${params.search_after || 'none'}`);

      const response = await fetch(url, {
        signal: AbortSignal.timeout(CONFIG.REQUEST_TIMEOUT_MS),
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'CryptoComplaintsDashboard/1.0',
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();

      // Handle API returning a flat array (format=json style) vs ES format
      if (Array.isArray(data)) {
        return {
          hits: {
            total: { value: data.length },
            hits: data,
          },
        };
      }

      return data;

    } catch (error) {
      console.error(`  Attempt ${attempt}/${CONFIG.MAX_RETRIES} failed: ${error.message}`);

      if (attempt < CONFIG.MAX_RETRIES) {
        console.log(`  Retrying in ${CONFIG.RETRY_DELAY_MS}ms...`);
        await sleep(CONFIG.RETRY_DELAY_MS);
      } else {
        throw error;
      }
    }
  }
}

function extractSearchAfter(hits) {
  if (!hits || hits.length === 0) return null;

  const lastHit = hits[hits.length - 1];
  if (!lastHit.sort || lastHit.sort.length < 2) return null;

  return `${lastHit.sort[0]}_${lastHit.sort[1]}`;
}

function loadExistingData() {
  if (!fs.existsSync(CONFIG.OUTPUT_FILE)) {
    return { hits: [], ids: new Set(), latestDate: null };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG.OUTPUT_FILE, 'utf8'));
    const hits = raw.hits?.hits || [];
    const ids = new Set(hits.map(h => h._id));

    // Find the latest date_received
    let latestDate = null;
    for (const h of hits) {
      const d = h._source?.date_received;
      if (d && (!latestDate || d > latestDate)) {
        latestDate = d;
      }
    }

    return { hits, ids, latestDate };
  } catch (e) {
    console.error('Warning: Could not parse existing data file, starting fresh.');
    return { hits: [], ids: new Set(), latestDate: null };
  }
}

async function fetchNewComplaints(dateMin, dateMax = null) {
  const mode = dateMin
    ? `incremental (since ${dateMin}${dateMax ? ` until ${dateMax}` : ''})`
    : 'full';
  console.log(`Starting CFPB complaint data fetch (${mode})...\n`);
  console.log(`Target companies: ${CRYPTO_COMPANIES.length}`);
  console.log(`Page size: ${CONFIG.PAGE_SIZE}\n`);

  const allHits = [];
  let frm = 0;
  let searchAfter = null;
  let totalExpected = null;
  let pageCount = 0;

  while (true) {
    pageCount++;
    console.log(`\nPage ${pageCount}:`);

    const params = { frm };
    if (dateMin) {
      params.date_received_min = dateMin;
    }
    if (dateMax) {
      params.date_received_max = dateMax;
    }
    if (searchAfter) {
      params.search_after = searchAfter;
    }

    const response = await fetchPage(params);

    if (totalExpected === null) {
      totalExpected = response.hits?.total?.value || response.hits?.total || 0;
      console.log(`  Total new complaints available: ${totalExpected}`);
    }

    const hits = response.hits?.hits || [];
    console.log(`  Retrieved: ${hits.length} complaints`);

    if (hits.length === 0) {
      console.log('  No more results, pagination complete.');
      break;
    }

    allHits.push(...hits);
    console.log(`  Running total: ${allHits.length}/${totalExpected}`);

    searchAfter = extractSearchAfter(hits);
    frm += hits.length;

    if (allHits.length >= totalExpected) {
      console.log('  Reached expected total, stopping.');
      break;
    }

    await sleep(CONFIG.REQUEST_DELAY_MS);
  }

  return allHits;
}

function formatOutput(hits) {
  return {
    hits: {
      total: {
        value: hits.length,
      },
      hits: hits,
    },
  };
}

async function main() {
  const startTime = Date.now();

  try {
    // Load existing data
    const existing = loadExistingData();
    console.log(`Existing data: ${existing.hits.length} complaints`);
    if (existing.latestDate) {
      console.log(`Latest date in existing data: ${existing.latestDate}`);
    }

    // Optional CLI overrides: --since=YYYY-MM-DD --until=YYYY-MM-DD
    const sinceArg = process.argv.find((a) => a.startsWith('--since='));
    const untilArg = process.argv.find((a) => a.startsWith('--until='));

    // Fetch new and recently updated complaints (incremental if we have existing data).
    // CFPB publishes complaints after company response or 15+ calendar days, so a 45-day
    // lookback guarantees late-published complaints and narrative updates are never missed.
    let dateMin = sinceArg ? sinceArg.slice('--since='.length) : null;
    const dateMax = untilArg ? untilArg.slice('--until='.length) : null;
    if (!dateMin && existing.latestDate) {
      const latest = new Date(existing.latestDate);
      latest.setUTCDate(latest.getUTCDate() - CONFIG.LOOKBACK_DAYS);
      dateMin = latest.toISOString().split('T')[0];
    }

    const newHits = await fetchNewComplaints(dateMin, dateMax);

    if (existing.hits.length === 0 && newHits.length === 0) {
      console.error('\nERROR: Fetch returned 0 complaints - API may be down or query failed.');
      console.error('Aborting to preserve existing data.');
      process.exit(1);
    }

    // Filter new hits to crypto-relevant complaints only
    const filteredHits = newHits.filter(isCryptoRelevant);
    const droppedCount = newHits.length - filteredHits.length;
    if (droppedCount > 0) {
      console.log(`Filtered out ${droppedCount} non-crypto complaints from mixed companies`);
    }

    // Merge: deduplicate by _id and refresh existing records if CFPB updated responses/narratives
    const indexById = new Map();
    existing.hits.forEach((h, idx) => indexById.set(h._id, idx));

    let addedCount = 0;
    let updatedCount = 0;
    for (const hit of filteredHits) {
      if (!indexById.has(hit._id)) {
        indexById.set(hit._id, existing.hits.length);
        existing.hits.push(hit);
        existing.ids.add(hit._id);
        addedCount++;
      } else {
        const idx = indexById.get(hit._id);
        const prev = existing.hits[idx]?._source || {};
        const next = hit._source || {};
        if (
          prev.company_response !== next.company_response ||
          prev.timely !== next.timely ||
          (next.complaint_what_happened && !prev.complaint_what_happened)
        ) {
          existing.hits[idx] = hit;
          updatedCount++;
        }
      }
    }
    if (updatedCount > 0) {
      console.log(`Refreshed ${updatedCount} existing complaints with updated responses/narratives`);
    }

    // Sort by date_received descending
    existing.hits.sort((a, b) => {
      const da = a._source?.date_received || '';
      const db = b._source?.date_received || '';
      return db.localeCompare(da);
    });

    const totalCount = existing.hits.length;
    console.log(`\nNew complaints added: ${addedCount}`);
    console.log(`Total complaints after merge: ${totalCount}`);

    const output = formatOutput(existing.hits);

    console.log(`Writing ${totalCount} complaints to ${CONFIG.OUTPUT_FILE}...`);
    fs.writeFileSync(CONFIG.OUTPUT_FILE, JSON.stringify(output), 'utf8');

    const fileSizeMB = (fs.statSync(CONFIG.OUTPUT_FILE).size / (1024 * 1024)).toFixed(2);
    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);

    console.log(`\nComplete!`);
    console.log(`  Total complaints: ${totalCount}`);
    console.log(`  New complaints added: ${addedCount}`);
    console.log(`  File size: ${fileSizeMB} MB`);
    console.log(`  Elapsed time: ${elapsedSec}s`);

    // Output for GitHub Actions
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `complaint_count=${totalCount}\n`);
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `new_complaints=${addedCount}\n`);
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `file_size_mb=${fileSizeMB}\n`);
    }

  } catch (error) {
    console.error('\nFatal error:', error.message);
    process.exit(1);
  }
}

main();
