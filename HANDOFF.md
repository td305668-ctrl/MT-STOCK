# MT STOCK — Handoff

State as of 24/12/2026. Vietnamese stock research app. It places no trades and gives no buy or sell advice.
**Not published.** Everything below refers to the development version.

## What works

Market data source: SSI FastConnect (`MARKET_DATA_PROVIDER=ssi_fastconnect`). A `demo` mode with clearly labelled sample data also exists; the two are never mixed. SSI prices are VND per share.

- **Symbol catalog:** HOSE, HNX and UPCOM from SSI `securitiesByBoard`, stored in the database. Covered warrants and derivatives are filtered out. It may include ETFs or fund certificates.
- **Trading page:** search any listed ticker; daily candlestick chart (1 week, 1 month, 3 months, 1 year) using TradingView Lightweight Charts.
- **Indicators:** MA20, RSI 14 (Wilder), average volume of the previous 20 sessions, relative volume, and a volume-spike flag at 2x or more, with the data date. Shows "Chưa đủ dữ liệu" when history is short.
- **Watchlist and portfolio** (signed in, per account): latest SSI daily close with its date, labelled as not live. Portfolio value and profit/loss in VND, before fees and taxes.
- **Sign-in:** Clerk (currently development keys).

## What is missing or limited

- No live or intraday quotes. No VN-Index, breadth, gainers/losers or market volume in SSI mode.
- No company financials or valuation in SSI mode. No AI assistant, Order Flow, Wyckoff or SMC analysis.
- No market-wide volume scanner, and daily bars are not stored; they are fetched from SSI on request.
- The symbol catalog loads only when empty. No scheduled refresh, and delisted tickers are not removed.
- Whether SSI prices are adjusted for corporate actions is unknown, which can distort MA20, RSI and the chart around such events.
- Indicators use the last 120 calendar days. SSI appears to return bars only for days with trades, so thinly traded tickers span longer periods, or show "Chưa đủ dữ liệu" even if older history exists.
- Today's daily bar is used for closes and indicators only after 15:15 Vietnam time. The chart can include a still-forming bar. No exchange holiday calendar.
- On 24/12 at about 18:20, SSI had no bar for that day for the five HNX tickers checked, while HOSE and UPCOM examples had one.
- SSI's rate limit is undocumented (responses showed a limit of 20). Heavy use by many users at once has not been tested.

## How to run

Replit workflows (use the Run button or restart each one):

- `artifacts/api-server: API Server`
- `artifacts/ethan-stock: web`

The platform supplies each service's port and base path.

```bash
pnpm install
pnpm --filter @workspace/db run push          # apply schema to the development database
pnpm --filter @workspace/api-spec run codegen # after editing lib/api-spec/openapi.yaml
pnpm run typecheck
pnpm --filter @workspace/api-server run test  # uses the development database
pnpm --filter @workspace/api-server run sync:ssi-symbols  # refresh the symbol catalog
```

Restart the API workflow after server changes.

On startup the API converts any portfolio holding still marked as thousand VND to VND per share (once per holding), and loads the symbol catalog if it is empty.

## Required secrets and settings (names only)

- `SSI_API_KEY`
- `SSI_API_SECRET`
- `MARKET_DATA_PROVIDER`
- `CLERK_PUBLISHABLE_KEY`
- `CLERK_SECRET_KEY`
- `VITE_CLERK_PUBLISHABLE_KEY`
- `DATABASE_URL` (provided by the Replit database)

`SESSION_SECRET` is set in the workspace, but I found no use of it in the app code.

SSI access requires an approved FastConnect registration on an SSI trading account.

## Before publishing

- There is no production database yet.
- Check that the secrets above are set for the published app, with production Clerk keys.
