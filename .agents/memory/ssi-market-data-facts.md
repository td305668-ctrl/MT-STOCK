---
name: SSI market data facts
description: SSI price units, rate-limit behaviour, board normalization and official v3 market-data capabilities.
---

- SSI prices are VND per share (confirmed by the user); demo prices are thousand VND. Never rescale or mix them.
- `securitiesByBoard` also returns derivative contracts (other `board` value), covered warrants and index-like names with spaces; filter them out.
- An empty OHLC range comes back as `{code: 204, msg}` with no `data`; treat it as no bars. HNX tickers can lack the current day's daily bar hours after close while HOSE/UPCOM have it.
- Rate limit is undocumented. Responses carried a limit header of 20 with no reset header; the window looked like about one second (inferred).

## FastConnect v3 documented capabilities

- `GET /api/v3/data/masterdata` returns `ceiling`, `floor`, and `refPrice`: [SSI API docs](https://developers.ssi.com.vn/docs/api-reference/data-masterData).
- `GET /api/v3/data/securitiesSummary` includes `totalForeignBuy`, `totalForeignSell`, `remainForeignRoom`, and `totalForeignRoom`: [SSI API docs](https://developers.ssi.com.vn/docs/api-reference/data-securitiesSummary).
- The DATA WebSocket channel documents `trade` matched-trade ticks, `quote` bid/ask depth, and `room` foreign-room updates. Quote depth is three levels for HOSE and ten for HNX, UPCOM, and derivatives: [SSI subscription docs](https://developers.ssi.com.vn/en/docs/api-reference/subscribeUnsubscribeMarketData).
- REST `ohlc` supports `1m`, `3m`, `5m`, `15m`, `30m`, `1h`, and `1d`; intraday history is documented for the latest year: [SSI API docs](https://developers.ssi.com.vn/en/docs/api-reference/data-ohlc).

**Why:** SSI's product documentation describes capabilities that may not be implemented by this app's adapter.

**How to apply:** Separate provider-level support from endpoints and streams currently called by the app; SSI exposes raw market data, not TradingView's embeddable Charting Library.
