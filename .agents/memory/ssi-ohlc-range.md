---
name: SSI OHLC range guidance
description: Observed FastConnect v3 daily OHLC range cap and safe chunking strategy.
---

The app has received the FastConnect v3 error "Daily history range must be valid and no longer than 365 inclusive days" when one daily OHLC request exceeds the limit. Split longer requested ranges into consecutive chunks of at most 360 inclusive calendar days. Keep the full user-requested range; do not clamp history to 365 days. Cache successful ranges and candles so old periods are not fetched repeatedly.

The official SSI .NET SDK documentation does not state a 31-day maximum for daily OHLC; its 31-day restriction applies to a different FCO operation.

**Why:** The FastConnect v3 runtime response is the relevant limit for this project, and multi-year charts must remain available without sending an oversized request.

**How to apply:** Use inclusive 360-day chunks for all FastConnect v3 daily history fetches, sequentially page each chunk, persist bars and successful coverage, and refresh only the recent tail. Never describe the separate .NET SDK documentation as confirming this limit.
