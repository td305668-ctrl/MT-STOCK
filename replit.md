# MT STOCK

Vietnamese stock analysis workspace with clearly labeled sample market data, authenticated portfolios, and watchlists.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/ethan-stock run dev` — run the ETHAN STOCK web app
- `pnpm --filter @workspace/ethan-stock run typecheck` — typecheck the web app
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run test` — run market-data and persistence tests against the development database
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/ethan-stock/` — ETHAN STOCK React + Vite user interface
- `artifacts/api-server/src/routes/market.ts` — dashboard, stock search, profiles, and normalized history API
- `artifacts/api-server/src/routes/personal.ts` — authenticated watchlist and portfolio API
- `artifacts/api-server/src/lib/market-data/` — source selection, SSI FastConnect adapter, and OHLCV validation
- `artifacts/api-server/src/lib/personal-data.ts` — user-scoped persistence operations
- `artifacts/api-server/src/lib/analysis/technical.ts` — isolated candle summary primitive without trade signals
- `lib/api-spec/openapi.yaml` — source of truth for API contracts; regenerate clients after edits
- `lib/db/src/schema/market.ts` — explicitly labeled demo market data
- `lib/db/src/schema/market-data.ts` — symbols, OHLCV, indices, and provider sync metadata
- `lib/db/src/schema/personal.ts` — Clerk-user-owned watchlists and portfolios
- `artifacts/ethan-stock/src/App.tsx` — navigation, dashboard, analysis screens, portfolio, and assistant status

## Architecture decisions

- `MARKET_DATA_PROVIDER` defaults to `demo`; live and demo routes never silently fall back into or mix with each other.
- Personal holdings and watchlists use Clerk user IDs as database owners. Legacy browser holdings move only when a signed-in user chooses to import them.
- SSI FastConnect credentials are configured as server-side `SSI_API_KEY` / `SSI_API_SECRET` secrets. See `HANDOFF.md` for current status and limits.
- SSI's documented OHLC response does not state whether values are adjusted. Store that feed's adjustment status as `unknown`; never infer it.
- Demo OHLCV is validated before normalization. Invalid sample candles are omitted from history and reported; source demo values are not rewritten.
- Portfolio prices are VND per share (`price_unit`); rows still marked `thousand_vnd` are converted once at API startup. Sample quotes stay in thousand VND and are scaled only for portfolio valuation.
- SSI prices shown in watchlist and portfolio are the latest daily close with its date, never a live quote.
- AI responses, technical/fundamental conclusions, and Order Flow are not simulated; unfinished capabilities remain visibly unavailable.
- Do not add a standalone Knowledge Base navigation module; investment reference material belongs inside the investment analysis workflow.

## Product

The app has market overview, technical analysis, fundamental analysis, portfolio intelligence, and AI assistant screens. Demo search, profiles, and normalized historical candles remain clearly labeled; user portfolios and watchlists are stored per account. The app does not execute trades.

## User preferences

- Keep the UI in Vietnamese and desktop-first, with a premium financial-terminal feel, white surfaces, charcoal typography, and red accents.
- Never imply sample values are live market data or present generated market research as factual analysis.
- Keep analysis modules extensible; do not attempt to implement every trading or valuation algorithm in the first milestone.
- Intraday session validation uses Vietnam local time and weekdays; an official holiday calendar is not connected.

## Gotchas

- Restart the API workflow after server route changes; the API workflow builds the server bundle at startup.
- Regenerate API hooks and Zod schemas after changing `lib/api-spec/openapi.yaml`.
- After database schema edits, push development changes with `pnpm --filter @workspace/db run push`; Replit Publish manages production schema changes.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
