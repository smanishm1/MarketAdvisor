// Every number here comes from the Argus Blueprint (December 2026) unless the
// comment says "Build choice", which marks a gap the blueprint leaves open.
export const CAPITAL = 10_000;           // Owner's instruction
export const APPROVAL = "auto";          // Owner's instruction: paper trades do not wait for a person
export const COST = 0.0005;              // Build choice: same per-side cost as Ledgerline

export const RISK = {
  standard: 0.01, exceptional: 0.02, half: 0.5,
  notional: 0.60, maxShares: 100, maxPositions: 5, maxCorrelated: 3,
  minRR: 3, stopFloorATR: 0.5, breakoutCeilingATR: 2,
  cashBuffer: 0.01,                      // Build choice: "small buffer", as a share of equity
  highVolATR: 0.04,                      // Build choice: ATR14 at or above 4% of price is "high volatility"
};
export const ENTRY = { noChase: 0.005, passiveMax: 0.02, lowRvol: 0.85, liquidBuffer: 0.10, otherBuffer: 0.20 };
export const ALIGNED = 7;                // Build choice: a lens counts as aligned at 7/10 (the promotion gate level)
export const MONITOR = { moverPct: 0.04, moverRvol: 1.5, moverMax: 3, staleSeconds: 240, breakoutRvol: 1.5 };
export const RISK_OFF = { move: -0.015, vix: 25, keepFutures: -0.01, keepVix: 3 };
export const RATCHET = { step: 0.25, cushion: 0.0025, reserve: 0.001, targetNear: 0.005, targetExtend: 0.015, targetSeconds: 300 };
export const PROMOTION = { bars: 200, adv: 100e6, price: 1500, trend: 7, momentum: 7, score: 72, sessions: 3, breakoutScore: 85, breakoutNear: 0.005, breakoutVolume: 1.5 };
export const ARISK = { bars: 200, adv: 250e6, price: 1500, lens: 8, score: 80, sessions: 5, exceptional: 90, exceptionalVolume: 1.5 };

const list = (tier, kind, cluster, benchmark, symbols) => symbols.split(" ").map(symbol => ({ symbol, tier, kind, cluster, benchmark }));
export const UNIVERSE = Object.fromEntries([
  ...list(1, "ETF", "broad-index", "SPY", "SPY DIA RSP VTI VOO"),
  ...list(1, "ETF", "tech-ai", "SPY", "QQQ XLK SMH"),
  ...list(1, "ETF", "cyclical-small-cap", "SPY", "IWM"),
  ...list(1, "ETF", "cyclical-financials", "SPY", "XLF"),
  ...list(1, "ETF", "industrials", "SPY", "XLI"),
  ...list(1, "ETF", "consumer-discretionary", "SPY", "XLY"),
  ...list(1, "ETF", "communication-services", "SPY", "XLC"),
  ...list(1, "ETF", "energy", "SPY", "XLE"),
  ...list(1, "ETF", "materials", "SPY", "XLB"),
  ...list(1, "ETF", "real-estate", "SPY", "VNQ"),
  ...list(1, "ETF", "defensive-healthcare", "SPY", "XLV"),
  ...list(1, "ETF", "defensive-staples", "SPY", "XLP"),
  ...list(1, "ETF", "defensive-utilities", "SPY", "XLU"),
  ...list(1, "ETF", "duration-defensive", "SPY", "TLT IEF"),
  ...list(1, "ETF", "precious-metals", "SPY", "GLD SLV"),
  ...list(1, "ETF", "gold-miners", "SPY", "GDX"),
  ...list(1, "ETF", "oil", "SPY", "USO"),
  ...list(1, "ETF", "uranium-nuclear", "SPY", "URA"),
  ...list(1, "STK", "mega-cap-ai-platforms", "XLK", "AAPL MSFT"),
  ...list(1, "STK", "mega-cap-ai-platforms", "XLC", "META GOOGL"),
  ...list(1, "STK", "cloud-ai-platforms", "XLY", "AMZN"),
  ...list(1, "STK", "ai-semiconductors", "SMH", "NVDA AVGO AMD TSM ASML MRVL"),
  ...list(1, "STK", "ai-software", "XLK", "PLTR ANT"),
  ...list(1, "STK", "enterprise-ai-software", "XLK", "NOW"),
  ...list(1, "STK", "enterprise-software", "XLK", "NET"),
  ...list(1, "STK", "cybersecurity", "XLK", "PANW CRWD"),
  ...list(1, "STK", "data-center-power", "XLI", "VRT ETN"),
  ...list(1, "STK", "power-infrastructure", "XLU", "CEG"),
  ...list(1, "STK", "space-ai-infrastructure", "XLI", "SPCX"),
  ...list(1, "STK", "energy", "XLE", "XOM"),
  ...list(1, "STK", "defensive-healthcare", "XLV", "LLY"),
  ...list(1, "STK", "materials", "XLB", "LIN"),
  ...list(1, "STK", "defensive-staples", "XLP", "WMT"),
  // Tier 2 clusters and benchmarks are a build choice; the blueprint gives sector labels only.
  ...list(2, "STK", "ai-semiconductors", "SMH", "ARM MU LRCX KLAC AMAT QCOM"),
  ...list(2, "STK", "enterprise-software", "XLK", "CRM SNOW DDOG ORCL IBM"),
  ...list(2, "STK", "industrials", "XLI", "GE CAT RTX"),
  ...list(2, "STK", "power-infrastructure", "XLU", "GEV PWR"),
  ...list(2, "STK", "defensive-utilities", "XLU", "NEE"),
  ...list(2, "STK", "uranium-nuclear", "XLE", "CCJ"),
  ...list(2, "STK", "cyclical-financials", "XLF", "JPM"),
  ...list(2, "STK", "real-estate", "VNQ", "PLD"),
  ...list(2, "STK", "autonomy-ev", "XLY", "TSLA"),
  ...list(2, "STK", "crypto-proxy", "XLF", "COIN MSTR IBIT FBTC ETHA"),
].map(entry => [entry.symbol, entry]));
export const HIGH_RISK = new Set(["COIN", "MSTR", "IBIT", "FBTC", "ETHA"]);
// The 22-symbol AI / semiconductor / platform list behind the correlation cap.
export const CORRELATED = new Set("QQQ SMH XLK AAPL MSFT META GOOGL AMZN NVDA AVGO AMD TSM ASML MRVL PLTR ANT NOW NET PANW CRWD VRT ETN".split(" "));
// Tier 2 semis and AI software count toward the cap once promoted (build choice).
export const CORRELATED_CLUSTERS = new Set(["ai-semiconductors", "enterprise-software"]);
export const correlated = symbol => CORRELATED.has(symbol) || CORRELATED_CLUSTERS.has(UNIVERSE[symbol]?.cluster);
export const SYMBOLS = Object.keys(UNIVERSE);
export const CONTEXT = ["^VIX", "ES=F"];

// Analyst (blueprint sections 3, 6.4 and 14). Times are minutes after midnight, Eastern.
// A run missed while the PC was off may still start until "until".
export const ANALYST = {
  models: { opus: { id: "claude-opus-5-6", input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, sonnet: { id: "claude-sonnet-5-6", input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } }, // USD per million tokens, December 2026
  searchPrice: 0.01, maxTokens: 16000, dailyCap: 5, reserve: 0.75, eventsPerDay: 6, attempts: 3, cooldownMinutes: 90,
  runs: {
    overnight: { at: 60, until: 420, title: "Overnight watch", searches: 4, tickets: false },
    morning: { at: 525, until: 568, title: "Morning brief", searches: 8, tickets: true },
    midday: { at: 810, until: 900, title: "Midday pulse", searches: 5, tickets: true },
    close: { at: 1025, until: 1380, title: "Close review", searches: 6, tickets: true }, // 17:05, once the closing prices are complete
    event: { title: "Intraday event", searches: 3, tickets: true },
  },
};
