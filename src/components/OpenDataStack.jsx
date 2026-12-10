const OPEN_DATA_SOURCES = [
  {
    name: 'CFPB Complaint Database',
    cadence: 'Weekly · JSON',
    desc: 'Consumer complaints, narratives, response timelines, company tags, and US state volume.',
    endpoint: 'api.consumerfinance.gov/data/consumer-complaints',
  },
  {
    name: 'Coinbase, Kraken & CoinGecko',
    cadence: 'Live · REST',
    desc: 'Spot BTC price, daily historical OHLCV candles, drawdowns, and 30D realized volatility.',
    endpoint: '/api/btc-price · api.coingecko.com/api/v3',
  },
  {
    name: 'DeFiLlama Hacks Tracker',
    cadence: 'Daily · JSON',
    desc: 'Timestamped exchange, wallet, and bridge exploits with dollar loss and attack vector.',
    endpoint: '/api/signals · api.llama.fi/hacks',
  },
  {
    name: 'SEC, DOJ, CFTC & FTC RSS',
    cadence: 'Daily · RSS',
    desc: 'Official litigation releases, indictments, settlements, and OFAC sanctions updates.',
    endpoint: 'sec.gov/rss/litigation · cftc.gov/RSS',
  },
  {
    name: 'Crypto Fear & Greed Index',
    cadence: 'Daily · JSON',
    desc: '0–100 retail crowd sentiment score connecting euphoria and panic cycles to scam filings.',
    endpoint: '/api/signals · api.alternative.me/fng',
  },
  {
    name: 'GDELT 2.0 Global News API',
    cadence: 'Hourly · Open',
    desc: 'Global media coverage velocity and headline tone for BTC, hacks, and regulatory shocks.',
    endpoint: 'api.gdeltproject.org/api/v2/doc/doc',
  },
  {
    name: 'Exchange Statuspages',
    cadence: 'Live · JSON',
    desc: 'Public incident logs from Coinbase & Kraken tying outages directly to Account Access spikes.',
    endpoint: 'status.coinbase.com · status.kraken.com',
  },
  {
    name: 'Federal Register & FRED',
    cadence: 'Daily · API',
    desc: 'Proposed federal digital-asset rules plus Fed Funds Rate, CPI, and M2 macro liquidity.',
    endpoint: 'federalregister.gov/api/v1 · fred.stlouisfed.org',
  },
  {
    name: 'Wikipedia Attention & FTC',
    cadence: 'Daily / Qtr',
    desc: 'Daily Bitcoin Wikipedia pageviews (retail FOMO proxy) + FTC crypto-fraud dollar losses.',
    endpoint: 'wikimedia.org/api/rest_v1 · ftc.gov',
  },
];

export function OpenDataStack() {
  return (
    <section className="cs-section-card" aria-label="Connected Free Data Sources">
      <div className="cs-section-head-row">
        <div className="cs-section-title-inline">
          <h2 className="cs-section-heading">Connected Open Data Stack</h2>
          <span className="cs-section-meta">
            9 zero-cost public APIs &amp; official feeds powering every signal
          </span>
        </div>
        <span className="cs-free-badge">100% Free · $0/mo · No Paid API Keys</span>
      </div>

      <div className="cs-cases-grid">
        {OPEN_DATA_SOURCES.map((src) => (
          <div key={src.name} className="cs-source-card">
            <div>
              <div className="cs-case-top">
                <span className="cs-case-name">{src.name}</span>
                <span className="cs-case-status">{src.cadence}</span>
              </div>
              <p className="cs-case-desc">{src.desc}</p>
            </div>
            <div className="cs-source-endpoint">{src.endpoint}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
