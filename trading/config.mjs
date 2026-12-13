export const CAPITAL = 1_000;
export const COST = 0.0005;
export const CORE_WEIGHT = 0.65;
export const REPLAY_START = "2020-01-01";
export const FUNDS = {
  SPY: ["S&P 500", "#ba8752"],
  XLB: ["Materials", "#ab815d"],
  XLC: ["Communication services", "#6775ad"],
  XLE: ["Energy", "#cc8c46"],
  XLF: ["Financials", "#547b98"],
  XLI: ["Industrials", "#6b8790"],
  XLK: ["Technology", "#597c5b"],
  XLP: ["Consumer staples", "#969352"],
  XLRE: ["Real estate", "#967189"],
  XLU: ["Utilities", "#8c996d"],
  XLV: ["Health care", "#668e88"],
  XLY: ["Consumer discretionary", "#a87877"],
  QQQ: ["Nasdaq-100", "#385e49"],
};
export const SYMBOLS = Object.keys(FUNDS);
export const SECTORS = SYMBOLS.filter(s => s !== "SPY" && s !== "QQQ");
export const CASH_COLOR = "#b6bcad";
