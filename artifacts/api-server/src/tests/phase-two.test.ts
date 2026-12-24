import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { and, count, eq, like } from "drizzle-orm";
import app from "../app";
import { getUserPortfolio, getUserWatchlist, addUserWatchlistItem, removeUserPortfolioHolding, removeUserWatchlistItem, saveUserPortfolioHolding } from "../lib/personal-data";
import { convertLegacyHoldingPricesToVnd } from "../lib/portfolio-units";
import { pickLatestClose } from "../lib/market-data/latest-close";
import {
  findMissingExpectedSessions,
  normalizeTradingDate,
  validateOhlcvBar,
  validateVietnamTradingSession,
} from "../lib/market-data/validation";
import { ensureDemoHistoryIsNormalized } from "../lib/market-data/provider";
import { findMissingDailyRanges } from "../lib/market-data/ssi-daily-history";
import {
  SsiFastConnectClient,
  splitSsiDailyRange,
} from "../lib/market-data/ssi-fastconnect";
import {
  dailyOhlcvTable,
  db,
  marketDataSyncsTable,
  marketQuotesTable,
  marketSymbolsTable,
  pool,
  portfolioHoldingsTable,
  portfoliosTable,
  watchlistsTable,
} from "@workspace/db";

let server: ReturnType<typeof app.listen>;
let baseUrl = "";
let stockSymbol = "";
let invalidSampleSymbol = "";
let invalidSampleDate = "";

before(async () => {
  // Demo tests must not depend on the workspace's configured provider.
  process.env.MARKET_DATA_PROVIDER = "demo";
  await ensureDemoHistoryIsNormalized();
  const quotes = await db
    .select()
    .from(marketQuotesTable)
    .where(eq(marketQuotesTable.isDemo, true))
    .orderBy(marketQuotesTable.symbol);
  const [quote] = quotes;
  assert.ok(quote, "the seeded development database should include demo quotes");
  stockSymbol = quote.symbol;
  const invalidQuote = quotes.find((item) =>
    item.candles.some(
      (candle) =>
        candle.high < Math.max(candle.open, candle.close) ||
        candle.low > Math.min(candle.open, candle.close) ||
        candle.low > candle.high,
    ),
  );
  if (invalidQuote) {
    invalidSampleSymbol = invalidQuote.symbol;
    invalidSampleDate = invalidQuote.candles.find(
      (candle) =>
        candle.high < Math.max(candle.open, candle.close) ||
        candle.low > Math.min(candle.open, candle.close) ||
        candle.low > candle.high,
    )?.time ?? "";
  }

  server = app.listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) {
    server.close();
    await once(server, "close");
  }
  await pool.end();
});

test("Vietnamese trading dates normalize and expected session gaps are identified", () => {
  assert.equal(normalizeTradingDate("2026/01/05"), "2026-01-05");
  assert.deepEqual(
    findMissingExpectedSessions(
      ["2026-01-05", "2026-01-06", "2026-01-07"],
      ["2026/01/05", "2026-01-07"],
    ),
    ["2026-01-06"],
  );
});

test("intraday session validation uses Vietnam local time and weekdays", () => {
  assert.equal(validateVietnamTradingSession(new Date("2026-01-05T02:00:00Z"), "HOSE"), true);
  assert.equal(validateVietnamTradingSession(new Date("2026-01-03T02:00:00Z"), "HOSE"), false);
  assert.equal(validateVietnamTradingSession(new Date("2026-01-05T05:00:00Z"), "HOSE"), false);
});

test("OHLCV validation rejects impossible high/low ranges", () => {
  assert.throws(() =>
    validateOhlcvBar({
      time: "2026-01-05",
      open: 10,
      high: 9,
      low: 8,
      close: 10,
      volume: 5,
      adjustment: "unknown",
      source: "demo",
      sourceTimestamp: null,
    }),
  );
});

test("SSI adapter fails explicitly when credentials are missing", () => {
  assert.throws(
    () => new SsiFastConnectClient("", ""),
    /SSI FastConnect is not configured/,
  );
});

test("SSI daily history splits ranges into at most 360 inclusive dates", () => {
  assert.deepEqual(
    splitSsiDailyRange("2024-01-01", "2025-12-31"),
    [
      { from: "2024-01-01", to: "2024-12-25" },
      { from: "2024-12-26", to: "2025-12-20" },
      { from: "2025-12-21", to: "2025-12-31" },
    ],
  );
  assert.deepEqual(
    splitSsiDailyRange("2024-01-01", "2024-12-25"),
    [{ from: "2024-01-01", to: "2024-12-25" }],
  );
});

test("cached SSI history fetches only gaps in older covered date ranges", () => {
  assert.deepEqual(
    findMissingDailyRanges("2020-01-01", "2020-12-31", [
      { from: "2020-03-01", to: "2020-04-30" },
      { from: "2020-04-15", to: "2020-06-01" },
      { from: "2020-10-01", to: "2020-12-31" },
    ]),
    [
      { from: "2020-01-01", to: "2020-02-29" },
      { from: "2020-06-02", to: "2020-09-30" },
    ],
  );
});

test("SSI OHLC requests use complete Vietnam calendar-day timestamps", async () => {
  const originalFetch = globalThis.fetch;
  let ohlcRequest: URL | undefined;
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/auth/token")) {
      return new Response(
        JSON.stringify({
          accessToken: "test-access-token",
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        }),
        { status: 200 },
      );
    }
    ohlcRequest = url;
    return new Response(
      JSON.stringify({
        data: [
          {
            symbol: "SSI",
            tradingDate: "2026/12/24",
            open: 100,
            high: 105,
            low: 99,
            close: 104,
            volume: 1000,
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const client = new SsiFastConnectClient("test-key", "test-secret");
    const bars = await client.getDailyOhlcv("SSI", "2026-12-01", "2026-12-24");
    assert.equal(bars.length, 1);
    assert.equal(ohlcRequest?.searchParams.get("from"), "2026/12/01 00:00:00");
    assert.equal(ohlcRequest?.searchParams.get("to"), "2026/12/24 23:59:59");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SSI daily client chunks multi-year ranges into requests of at most 360 days", async () => {
  const originalFetch = globalThis.fetch;
  const ohlcRequests: URL[] = [];
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/auth/token")) {
      return new Response(JSON.stringify({
        accessToken: "test-access-token",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }), { status: 200 });
    }
    ohlcRequests.push(url);
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  }) as typeof fetch;

  try {
    const client = new SsiFastConnectClient("test-key", "test-secret");
    const bars = await client.getDailyOhlcv("VNINDEX", "2024-01-01", "2025-12-31");
    assert.deepEqual(bars, []);
    assert.equal(ohlcRequests.length, 3);
    const dayMs = 24 * 60 * 60 * 1000;
    for (const request of ohlcRequests) {
      const from = request.searchParams.get("from")?.slice(0, 10).replaceAll("/", "-");
      const to = request.searchParams.get("to")?.slice(0, 10).replaceAll("/", "-");
      assert.ok(from && to);
      const inclusiveDays =
        (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / dayMs + 1;
      assert.ok(inclusiveDays <= 360);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SSI daily client paginates each chunk and merges duplicate dates in order", async () => {
  const originalFetch = globalThis.fetch;
  const requestedPages: number[] = [];
  const rows = [
    [
      { symbol: "SSI", tradingDate: "2024/01/02", open: 10, high: 12, low: 9, close: 11, volume: 100 },
      { symbol: "SSI", tradingDate: "2024/01/01", open: 10, high: 12, low: 9, close: 10, volume: 100 },
    ],
    [
      { symbol: "SSI", tradingDate: "2024/01/03", open: 11, high: 13, low: 10, close: 12, volume: 100 },
      { symbol: "SSI", tradingDate: "2024/01/02", open: 10, high: 12, low: 9, close: 11.5, volume: 100 },
    ],
    [
      { symbol: "SSI", tradingDate: "2024/01/04", open: 12, high: 14, low: 11, close: 13, volume: 100 },
    ],
  ];
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/auth/token")) {
      return new Response(JSON.stringify({
        accessToken: "test-access-token",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }), { status: 200 });
    }
    const page = Number(url.searchParams.get("pageIndex"));
    requestedPages.push(page);
    return new Response(JSON.stringify({ data: rows[page - 1] ?? [] }), { status: 200 });
  }) as typeof fetch;

  try {
    const bars = await new SsiFastConnectClient("test-key", "test-secret")
      .getDailyOhlcv("SSI", "2024-01-01", "2024-12-25", 1, 2);
    assert.deepEqual(requestedPages, [1, 2, 3]);
    assert.deepEqual(bars.map((bar) => bar.time), [
      "2024-01-01",
      "2024-01-02",
      "2024-01-03",
      "2024-01-04",
    ]);
    assert.equal(bars.find((bar) => bar.time === "2024-01-02")?.close, 11.5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SSI board catalog keeps only securities listed on the requested board", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    if (String(input).endsWith("/auth/token")) {
      return new Response(
        JSON.stringify({ accessToken: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
      );
    }
    return new Response(
      JSON.stringify({
        data: [
          { symbol: "SHS", board: "HNX" },
          { symbol: "41I1F7000", board: "DERIVATIVES" },
          { symbol: "VN50 GROWTH", board: "HNX" },
          { symbol: "CXXX2601", board: "HNX", cwUnderlyingSymbol: "XXX" },
        ],
      }),
    );
  }) as typeof fetch;
  try {
    const rows = await new SsiFastConnectClient("k", "s").getSymbolsByBoard("HNX");
    assert.deepEqual(rows.map((row) => row.symbol), ["SHS"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("stock search and history return persisted demo data with source labels", async () => {
  const searchResponse = await fetch(
    `${baseUrl}/api/stocks?search=${encodeURIComponent(stockSymbol)}&limit=5`,
  );
  assert.equal(searchResponse.status, 200);
  const stocks = (await searchResponse.json()) as Array<{ symbol: string; source: string }>;
  assert.ok(stocks.some((item) => item.symbol === stockSymbol));
  assert.ok(stocks.every((item) => item.source === "demo"));

  const historyResponse = await fetch(
    `${baseUrl}/api/stocks/${encodeURIComponent(stockSymbol)}/history/1d`,
  );
  assert.equal(historyResponse.status, 200);
  const history = (await historyResponse.json()) as {
    source: string;
    bars: Array<{ time: string; open: number; high: number; low: number; close: number; source: string }>;
  };
  assert.equal(history.source, "demo");
  assert.ok(history.bars.length > 0);
  assert.ok(history.bars.every((bar) => bar.source === "demo"));
  assert.ok(history.bars.every((bar) => bar.high >= Math.max(bar.open, bar.close)));
  assert.ok(history.bars.every((bar) => bar.low <= Math.min(bar.open, bar.close)));
});

test("dashboard stays source-labeled and personal routes reject unsigned access", async () => {
  const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`);
  assert.equal(dashboardResponse.status, 200);
  const dashboard = (await dashboardResponse.json()) as {
    source: string;
    dataMode: string;
    dataStatus: string;
    gainers: Array<{ symbol: string }>;
  };
  assert.equal(dashboard.source, "demo");
  assert.equal(dashboard.dataMode, "demo");
  assert.equal(dashboard.dataStatus, "available");

  const privateResponse = await fetch(`${baseUrl}/api/watchlist`);
  assert.equal(privateResponse.status, 401);
});

test("SSI endpoints show explicit no-data states and history contains only SSI bars", async () => {
  const previousProvider = process.env.MARKET_DATA_PROVIDER;
  const previousKey = process.env.SSI_API_KEY;
  const previousSecret = process.env.SSI_API_SECRET;
  const originalFetch = globalThis.fetch;
  const ohlcRequests: URL[] = [];
  process.env.MARKET_DATA_PROVIDER = "ssi_fastconnect";
  process.env.SSI_API_KEY = "test-key";
  process.env.SSI_API_SECRET = "test-secret";

  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === new URL(baseUrl).origin) {
      return originalFetch(url, init);
    }
    if (url.pathname.endsWith("/auth/token")) {
      return new Response(
        JSON.stringify({
          accessToken: "test-access-token",
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        }),
        { status: 200 },
      );
    }
    if (url.pathname.endsWith("/indexSummary")) {
      return new Response(JSON.stringify({ code: 500, msg: "index unavailable" }), { status: 500 });
    }
    ohlcRequests.push(url);
    const date = (url.searchParams.get("from") ?? "").slice(0, 10).replace(/\//g, "-");
    return new Response(
      JSON.stringify({
        data: [
          {
            symbol: "SSI",
            tradingDate: date,
            open: 100,
            high: 105,
            low: 99,
            close: 104,
            volume: 1000,
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(dashboardResponse.status, 200);
    const dashboard = (await dashboardResponse.json()) as {
      source: string;
      dataMode: string;
      dataStatus: string;
      indexValue: number | null;
      alerts: string[];
      gainers: unknown[];
    };
    assert.equal(dashboard.source, "ssi_fastconnect");
    assert.equal(dashboard.dataMode, "ssi_fastconnect");
    assert.equal(dashboard.dataStatus, "unavailable");
    assert.equal(dashboard.indexValue, null);
    assert.match(dashboard.alerts[0] ?? "", /status 500: index unavailable/);
    assert.deepEqual(dashboard.gainers, []);

    const stocksResponse = await fetch(`${baseUrl}/api/stocks?search=SSI`);
    assert.equal(stocksResponse.status, 200);
    const listed = (await stocksResponse.json()) as Array<{ source: string; price: number | null }>;
    assert.ok(listed.every((item) => item.source === "ssi_fastconnect" && item.price === null));

    const profileResponse = await fetch(`${baseUrl}/api/stocks/SSI`);
    assert.equal(profileResponse.status, 404);
    const profileError = (await profileResponse.json()) as { error: string };
    assert.match(profileError.error, /Chưa có dữ liệu/);

    const historyResponse = await fetch(`${baseUrl}/api/stocks/SSI/history/1d`);
    assert.equal(historyResponse.status, 200);
    const history = (await historyResponse.json()) as {
      source: string;
      fetchedAt: string;
      bars: Array<{ source: string }>;
    };
    assert.equal(history.source, "ssi_fastconnect");
    assert.ok(Number.isFinite(Date.parse(history.fetchedAt)));
    assert.ok(history.bars.length > 0);
    assert.ok(history.bars.every((bar) => bar.source === "ssi_fastconnect"));
    for (const request of ohlcRequests) {
      assert.match(request.searchParams.get("from") ?? "", /^\d{4}\/\d{2}\/\d{2} 00:00:00$/);
      assert.match(request.searchParams.get("to") ?? "", /^\d{4}\/\d{2}\/\d{2} 23:59:59$/);
      const from = request.searchParams.get("from")!.slice(0, 10).replaceAll("/", "-");
      const to = request.searchParams.get("to")!.slice(0, 10).replaceAll("/", "-");
      const inclusiveDays =
        (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
      assert.ok(inclusiveDays <= 360);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (previousProvider === undefined) delete process.env.MARKET_DATA_PROVIDER;
    else process.env.MARKET_DATA_PROVIDER = previousProvider;
    if (previousKey === undefined) delete process.env.SSI_API_KEY;
    else process.env.SSI_API_KEY = previousKey;
    if (previousSecret === undefined) delete process.env.SSI_API_SECRET;
    else process.env.SSI_API_SECRET = previousSecret;
  }
});

test("multi-year SSI stock history uses 360-day requests and reuses cached ranges", async () => {
  const previousProvider = process.env.MARKET_DATA_PROVIDER;
  const previousKey = process.env.SSI_API_KEY;
  const previousSecret = process.env.SSI_API_SECRET;
  const originalFetch = globalThis.fetch;
  const ohlcRequests: URL[] = [];
  const symbol = `TST${randomUUID().replaceAll("-", "").slice(0, 9).toUpperCase()}`;
  process.env.MARKET_DATA_PROVIDER = "ssi_fastconnect";
  process.env.SSI_API_KEY = "test-key";
  process.env.SSI_API_SECRET = "test-secret";

  try {
    await db.insert(marketSymbolsTable).values({
      symbol,
      companyNameVi: "Test history symbol",
      exchange: "HOSE",
      source: "ssi_fastconnect",
    });
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin === new URL(baseUrl).origin) {
        return originalFetch(url, init);
      }
      if (url.pathname.endsWith("/auth/token")) {
        return new Response(JSON.stringify({
          accessToken: "test-access-token",
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        }), { status: 200 });
      }
      ohlcRequests.push(url);
      const from = (url.searchParams.get("from") ?? "").slice(0, 10);
      return new Response(JSON.stringify({
        data: [{
          symbol,
          tradingDate: from,
          open: 100,
          high: 105,
          low: 99,
          close: 104,
          volume: 1000,
        }],
      }), { status: 200 });
    }) as typeof fetch;

    const historyUrl =
      `${baseUrl}/api/stocks/${symbol}/history/1d?from=2024-01-01&to=2025-12-31`;
    const firstResponse = await fetch(historyUrl);
    assert.equal(firstResponse.status, 200);
    const firstHistory = (await firstResponse.json()) as {
      bars: Array<{ time: string; source: string }>;
    };
    assert.equal(firstHistory.bars.length, 3);
    assert.deepEqual(
      firstHistory.bars.map((bar) => bar.time),
      [...firstHistory.bars.map((bar) => bar.time)].sort(),
    );
    assert.ok(firstHistory.bars.every((bar) => bar.source === "ssi_fastconnect"));
    assert.equal(ohlcRequests.length, 3);

    for (const request of ohlcRequests) {
      const from = request.searchParams.get("from")!.slice(0, 10).replaceAll("/", "-");
      const to = request.searchParams.get("to")!.slice(0, 10).replaceAll("/", "-");
      const inclusiveDays =
        (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
      assert.ok(inclusiveDays <= 360);
    }

    const secondResponse = await fetch(historyUrl);
    assert.equal(secondResponse.status, 200);
    assert.equal(ohlcRequests.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousProvider === undefined) delete process.env.MARKET_DATA_PROVIDER;
    else process.env.MARKET_DATA_PROVIDER = previousProvider;
    if (previousKey === undefined) delete process.env.SSI_API_KEY;
    else process.env.SSI_API_KEY = previousKey;
    if (previousSecret === undefined) delete process.env.SSI_API_SECRET;
    else process.env.SSI_API_SECRET = previousSecret;
    await db.delete(dailyOhlcvTable).where(eq(dailyOhlcvTable.symbol, symbol));
    await db.delete(marketDataSyncsTable).where(
      and(
        eq(marketDataSyncsTable.provider, "ssi_fastconnect"),
        like(marketDataSyncsTable.dataset, `daily-history-v1:stock:${symbol}:%`),
      ),
    );
    await db.delete(marketSymbolsTable).where(eq(marketSymbolsTable.symbol, symbol));
  }
});

test("stock search and dashboard exclude quotes from other sources", async () => {
  const symbol = `TST${randomUUID().slice(0, 7).toUpperCase()}`;
  await db.insert(marketQuotesTable).values({
    symbol,
    companyName: "Non-demo test row",
    exchange: "HOSE",
    sector: "Test",
    price: 1000,
    change: 100,
    changePercent: 100_000,
    volume: 1,
    marketCapBillion: 1,
    peRatio: 1,
    eps: 1,
    revenueBillion: 1,
    profitMargin: 1,
    candles: [],
    isDemo: false,
  });

  try {
    const searchResponse = await fetch(
      `${baseUrl}/api/stocks?search=${encodeURIComponent(symbol)}`,
    );
    assert.equal(searchResponse.status, 200);
    assert.deepEqual(await searchResponse.json(), []);

    const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(dashboardResponse.status, 200);
    const dashboard = (await dashboardResponse.json()) as {
      gainers: Array<{ symbol: string }>;
    };
    assert.ok(!dashboard.gainers.some((item) => item.symbol === symbol));
  } finally {
    await db.delete(marketQuotesTable).where(eq(marketQuotesTable.symbol, symbol));
  }
});

test("invalid demo candles are omitted and reported instead of being corrected silently", async () => {
  if (!invalidSampleSymbol || !invalidSampleDate) return;
  const response = await fetch(
    `${baseUrl}/api/stocks/${encodeURIComponent(invalidSampleSymbol)}/history/1d`,
  );
  assert.equal(response.status, 200);
  const history = (await response.json()) as {
    bars: Array<{ time: string }>;
    warnings: string[];
  };
  assert.ok(history.warnings.some((warning) => warning.includes(invalidSampleDate)));
  assert.ok(!history.bars.some((bar) => bar.time === invalidSampleDate));
});

test("watchlist and portfolio persistence stays isolated by user ID", async () => {
  const userA = `phase-two-${randomUUID()}`;
  const userB = `phase-two-${randomUUID()}`;
  try {
    assert.equal((await getUserWatchlist(userA)).items.length, 0);
    const afterAdd = await addUserWatchlistItem(userA, stockSymbol);
    assert.ok(afterAdd);
    assert.equal(afterAdd.items.length, 1);
    assert.equal((await getUserWatchlist(userB)).items.length, 0);
    assert.equal((await removeUserWatchlistItem(userA, stockSymbol)).items.length, 0);

    await getUserPortfolio(userA);
    await getUserPortfolio(userB);
    const saved = await saveUserPortfolioHolding(userA, stockSymbol, {
      purchasePrice: 12340,
      quantity: 10,
      acquiredOn: null,
    });
    assert.ok(saved);
    assert.equal(saved.holdings.length, 1);
    assert.equal((await getUserPortfolio(userB)).holdings.length, 0);
    assert.equal(
      (await removeUserPortfolioHolding(userA, stockSymbol)).holdings.length,
      0,
    );
  } finally {
    await db.delete(watchlistsTable).where(eq(watchlistsTable.userId, userA));
    await db.delete(portfoliosTable).where(eq(portfoliosTable.userId, userA));
    await db.delete(watchlistsTable).where(eq(watchlistsTable.userId, userB));
    await db.delete(portfoliosTable).where(eq(portfoliosTable.userId, userB));
  }
});

test("legacy thousand-VND holdings convert to VND exactly once", async () => {
  const userId = `phase-two-${randomUUID()}`;
  try {
    await saveUserPortfolioHolding(userId, stockSymbol, {
      purchasePrice: 50_000,
      quantity: 100,
      acquiredOn: null,
    });
    const [portfolio] = await db.select().from(portfoliosTable).where(eq(portfoliosTable.userId, userId));
    assert.ok(portfolio);
    const mine = eq(portfolioHoldingsTable.portfolioId, portfolio.id);
    await db.update(portfolioHoldingsTable).set({ purchasePrice: 50, priceUnit: "thousand_vnd" }).where(mine);

    await convertLegacyHoldingPricesToVnd();
    assert.equal(await convertLegacyHoldingPricesToVnd(), 0);
    const holding = (await getUserPortfolio(userId)).holdings[0]!;
    assert.equal(holding.purchasePrice, 50_000);
    // P&L in VND: (sample price - cost) x quantity.
    assert.ok(holding.currentPrice);
    assert.equal(
      (holding.currentPrice - holding.purchasePrice) * holding.quantity,
      holding.currentPrice * 100 - 5_000_000,
    );
  } finally {
    await db.delete(portfoliosTable).where(eq(portfoliosTable.userId, userId));
  }
});

test("SSI 204 No Content means no bars, not a failure", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) =>
    new Response(
      JSON.stringify(
        String(input).endsWith("/auth/token")
          ? { accessToken: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600 }
          : { code: 204, msg: "No Content" },
      ),
    )) as typeof fetch;
  try {
    const client = new SsiFastConnectClient("k", "s");
    assert.deepEqual(await client.getDailyOhlcv("SHS", "2026-12-24", "2026-12-24"), []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SSI index summary parses string fields and total traded volume", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) =>
    new Response(
      JSON.stringify(
        String(input).endsWith("/auth/token")
          ? { accessToken: "t", expiresAt: Math.floor(Date.now() / 1000) + 3600 }
          : [{ tradingDate: "2026/12/24", indexValue: "1571.11", indexChange: "-34.48", indexChangePercentage: "-2.15", totalTrade: "685566418", totalMatch: "558958216", totalAdvanceStock: "41", totalDeclineStock: "277", totalNoChangeStock: "34" }],
      ),
    )) as typeof fetch;
  try {
    const summary = await new SsiFastConnectClient("k", "s").getIndexSummary("VNINDEX");
    assert.equal(summary.indexChange, -34.48);
    assert.equal(summary.totalVolume, 685566418);
    assert.deepEqual([summary.advancing, summary.declining], [41, 277]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("latest close skips today's unfinished daily bar", () => {
  const bars = [
    { time: "2026-12-24", close: 45500 },
    { time: "2026-12-23", close: 47350 },
  ];
  assert.deepEqual(pickLatestClose(bars, new Date("2026-12-24T04:00:00Z")), { price: 47350, date: "2026-12-23" });
  assert.deepEqual(pickLatestClose(bars, new Date("2026-12-24T09:00:00Z")), { price: 45500, date: "2026-12-24" });
  assert.equal(pickLatestClose([], new Date()), null);
});

test("daily OHLCV primary keys prevent duplicate source rows", async () => {
  const [bar] = await db
    .select()
    .from(dailyOhlcvTable)
    .where(and(eq(dailyOhlcvTable.symbol, stockSymbol), eq(dailyOhlcvTable.source, "demo")))
    .limit(1);
  assert.ok(bar);
  const [beforeCount] = await db
    .select({ value: count() })
    .from(dailyOhlcvTable)
    .where(and(eq(dailyOhlcvTable.symbol, stockSymbol), eq(dailyOhlcvTable.source, "demo")));

  await db
    .insert(dailyOhlcvTable)
    .values({
      symbol: bar.symbol,
      tradingDate: bar.tradingDate,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      adjustment: bar.adjustment,
      source: bar.source,
      sourceTimestamp: bar.sourceTimestamp,
    })
    .onConflictDoNothing();

  const [afterCount] = await db
    .select({ value: count() })
    .from(dailyOhlcvTable)
    .where(and(eq(dailyOhlcvTable.symbol, stockSymbol), eq(dailyOhlcvTable.source, "demo")));
  assert.equal(afterCount.value, beforeCount.value);
});
