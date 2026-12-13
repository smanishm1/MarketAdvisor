# Ledgerline

Ledgerline runs a $1,000 paper portfolio and compares its net return with buying and holding SPY. The dashboard shows the equity curves, excess return, allocation, positions, cost basis, drawdowns, and simulated fills. **Paper account** contains forward observations since activation. **Backtest** replays market history from January 2020 using the same starting balance.

## Run on your computer

On Windows, double-click **Start Ledgerline.cmd** in this folder. Alternatively, run the following from this folder with Node.js 22.13 or newer. The local trader uses only Node's standard library and the included dashboard assets.

```sh
node scripts/start.mjs
```

Open [the local dashboard](http://127.0.0.1:4173). Leave the process running for automatic updates even with the browser closed. Stop it with Ctrl+C. The local engine checks every two minutes during regular market hours. After 5 p.m. Eastern it reconciles the completed session. An initial run also checks prices. It writes the local ledger to `.paper/ledgerline.sqlite`. Restarting the process resumes that account. Set `PORT` or `LEDGERLINE_DB` to override those local defaults. A privately hosted instance has its own account in D1.

## Portfolio rules

- At entry and monthly rebalances, 65% targets QQQ and 1% targets cash. Three sector slots each target 11⅓%. Empty slots add to cash. Holdings drift between rebalances.
- Rank the 11 Select Sector SPDR ETFs by total return from 252 sessions ago to 21 sessions ago. A sector qualifies when that return is positive and its total-return index exceeds its 200-session moving average. Ties break alphabetically.
- Use the prior close to nominate sectors. Simulate fractional fills at the next eligible opening price with 0.05% one-way cost. Sell before buying. The benchmark pays the same entry cost. Both accounts use the same funding and benchmark start.
- Credit strategy distributions on the ex-date, carry them as cash, and adjust held shares for splits. SPY reinvests its distributions at the close. Cash earns zero interest. Returns are before tax.
- The paper engine commits an instruction before its eligible open. After downtime it marks existing positions and honors eligible committed orders. A missed decision waits for a future open. The first complete intraday quote set books the precommitted opening orders. Later quotes mark their value. The closing reconciliation after 5 p.m. Eastern preserves the recorded quantities and fill prices. If the intraday feed was unavailable, the closing record can still honor an order that was queued before the open.

## Market data and backtest

The included snapshot contains daily opens, closes, cash distributions, and splits for SPY, QQQ, and all 11 sector ETFs from September 2018. The early data warms up the model. New observations come from Yahoo Finance's daily chart feed. Prices are restored to the share basis in effect on each date. Intraday marks use the provider's timestamped regular-market prices. The displayed quote time is the oldest in the basket. A quote batch must cover the same active session and each quote must be at most 20 minutes old. The source is an unofficial public feed and may delay or limit requests. An incomplete update preserves the prior ledger and surfaces the error in the dashboard.

The original sector-only model lagged SPY across the full replay. The portfolio adds a persistent growth allocation. **Strategy lab** compares both versions with SPY, including 2020–2022, 2023 onward, and drawdowns. The model choice used historical evidence, so forward paper results are the independent test. The strategy can underperform or lose value.

[Yahoo historical data](https://finance.yahoo.com/quote/SPY/history/) · [SPY fund information](https://www.ssga.com/us/en/individual/etfs/spdr-sp-500-etf-trust-spy) · [Sector ETF universe](https://www.ssga.com/us/en/individual/capabilities/equities/sector-investing/sector-and-industry-etfs)

## Unattended hosted update

The private Site uses the same engine and stores its forward account, marks and new sessions in D1. Opening checks and the separate end-of-day reconciliation run while the dashboard is closed. During regular market hours a visible paper-account dashboard also refreshes every two minutes.

1. Read the linked Site with the Sites connector and obtain its current service access from that response. Send the supplied bearer value only to that Site in its `OAI-Sites-Authorization` header.
2. Send an empty `POST /api/sync` to the live Site. The server fetches all 13 instruments, validates complete sessions, applies eligible paper orders, and saves the account in a transaction.
3. Read `GET /api/status` using the same access and confirm the successful check time and last complete session. For an opening check, confirm the intraday quote timestamp and eligible fills. A holiday or delayed feed can leave the instruction pending. Weekends and exchange holidays can legitimately produce zero new sessions. Retry a temporary feed failure. Surface a persistent failure with the last confirmed market date.

## Verification

```sh
node --test test/paper.test.mjs
```

For hosted development, install the locked dependencies with npm and run `npm run build`. The Worker entry point is `worker/index.ts`, and the checked-in D1 migration is under `drizzle/`. The local trader requires no package installation.
