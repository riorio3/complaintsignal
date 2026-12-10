// Human-readable brand display mapping for raw CFPB legal entity names
const COMPANY_BRAND_MAP = {
  'Block, Inc.': { brand: 'Block, Inc.', legal: 'Cash App / Square, Inc.' },
  'Coinbase, Inc.': { brand: 'Coinbase', legal: 'Coinbase, Inc.' },
  'Paypal Holdings, Inc': { brand: 'PayPal', legal: 'PayPal Holdings, Inc.' },
  'ROBINHOOD MARKETS INC.': { brand: 'Robinhood', legal: 'Robinhood Markets, Inc.' },
  'Foris DAX, Inc.': { brand: 'Crypto.com', legal: 'Foris DAX, Inc.' },
  'Winklevoss Exchange LLC': { brand: 'Gemini', legal: 'Winklevoss Exchange LLC' },
  'BAM Management US Holdings Inc.': { brand: 'Binance.US', legal: 'BAM Management US Holdings Inc.' },
  'Payward Ventures Inc. dba Kraken': { brand: 'Kraken', legal: 'Payward Ventures Inc.' },
  'Payward, Inc.': { brand: 'Kraken', legal: 'Payward, Inc.' },
  'Uphold HQ Inc.': { brand: 'Uphold', legal: 'Uphold HQ Inc.' },
  'Bitstamp USA, Inc.': { brand: 'Bitstamp', legal: 'Bitstamp USA, Inc.' },
  'MoonPay USA LLC': { brand: 'MoonPay', legal: 'MoonPay USA LLC' },
  'eToro USA LLC': { brand: 'eToro', legal: 'eToro USA LLC' },
  'SoFi Technologies, Inc.': { brand: 'SoFi', legal: 'SoFi Technologies, Inc.' },
  'Revolut Technologies Inc.': { brand: 'Revolut', legal: 'Revolut Technologies Inc.' },
  'Chime Financial Inc': { brand: 'Chime', legal: 'Chime Financial Inc.' },
  'Circle Internet Financial, LLC': { brand: 'Circle', legal: 'Circle Internet Financial, LLC' },
  'Paxos Trust Company, LLC': { brand: 'Paxos', legal: 'Paxos Trust Company, LLC' },
};

function toTitleCase(str) {
  if (!str) return 'Unknown';
  // Only normalize ALL-CAPS raw CFPB strings
  if (str === str.toUpperCase() && str.length > 4) {
    return str
      .toLowerCase()
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .replace(/\b(Llc|Inc|Na|Usa|Dba)\b/g, (m) => m.toUpperCase());
  }
  return str;
}

export function formatCompanyDisplay(rawName) {
  if (!rawName) return { brand: 'Unknown', legal: '' };
  if (COMPANY_BRAND_MAP[rawName]) {
    return COMPANY_BRAND_MAP[rawName];
  }
  const normalized = toTitleCase(rawName);
  return {
    brand: normalized,
    legal: normalized === rawName ? 'CFPB Tracked Entity' : rawName,
  };
}
