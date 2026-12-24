import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  db,
  marketIndicesTable,
  marketDashboardTable,
  marketQuotesTable,
  marketSymbolsTable,
} from "@workspace/db";
import {
  GetMarketDashboardResponse,
  GetStockParams,
  GetStockResponse,
  GetStocksQueryParams,
  GetStocksResponse,
  GetStockHistoryParams,
  GetStockHistoryQueryParams,
  GetStockHistoryResponse,
  GetStockDetailParams,
  GetStockDetailResponse,
  GetStockIndicatorsParams,
  GetStockIndicatorsResponse,
} from "@workspace/api-zod";
import { calculateTechnicalIndicators } from "../lib/analysis/technical";
import { completedDailyBars } from "../lib/market-data/latest-close";
import { getStoredSsiStockDetail } from "../lib/market-data/stored-stock-detail";
import { getCachedSsiDailyHistory } from "../lib/market-data/ssi-daily-history";
import {
  createMarketDataProvider,
  getConfiguredMarketSource,
  type ProviderBar,
} from "../lib/market-data/provider";
import { getVnIndexSummary } from "../lib/market-data/index-summary";
import {
  findMissingExpectedSessions,
  normalizeTradingDate,
  ohlcvBarSchema,
  validateOhlcvBar,
} from "../lib/market-data/validation";

const router: IRouter = Router();

function unavailableDashboard(source: "demo" | "ssi_fastconnect") {
  return GetMarketDashboardResponse.parse({
    dataMode: source,
    dataStatus: "unavailable",
    source,
    sourceTimestamp: null,
    asOf: null,
    indexValue: null,
    indexChange: null,
    indexChangePercent: null,
    totalVolumeMillion: null,
    breadth: { advancing: null, declining: null, unchanged: null },
    gainers: [],
    decliners: [],
    watchlist: [],
    alerts: [],
    recentReports: [],
  });
}

function vietnamDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function daysBefore(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function isValidDemoCandle(candle: {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}): boolean {
  try {
    if (normalizeTradingDate(candle.time) !== candle.time) return false;
    return ohlcvBarSchema.safeParse({
      ...candle,
      adjustment: "unknown",
      source: "demo",
      sourceTimestamp: null,
    }).success;
  } catch {
    return false;
  }
}

router.get("/dashboard", async (req, res): Promise<void> => {
  const source = getConfiguredMarketSource();
  if (source === "ssi_fastconnect") {
    const empty = unavailableDashboard(source);
    try {
      const index = await getVnIndexSummary();
      res.json(
        GetMarketDashboardResponse.parse({
          ...empty,
          dataStatus: "available",
          asOf: index.tradingDate.split("-").reverse().join("/"),
          indexValue: index.indexValue,
          indexChange: index.indexChange,
          indexChangePercent: index.indexChangePercent,
          totalVolumeMillion: index.totalVolume / 1_000_000,
          breadth: {
            advancing: index.advancing,
            declining: index.declining,
            unchanged: index.unchanged,
          },
        }),
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown error";
      req.log.warn({ error: reason }, "Could not load VN-Index summary");
      res.json({ ...empty, alerts: [`Không tải được VN-Index: ${reason}`] });
    }
    return;
  }

  const [dashboard] = await db
    .select()
    .from(marketDashboardTable)
    .where(eq(marketDashboardTable.id, 1));

  if (!dashboard) {
    res.json(unavailableDashboard(source));
    return;
  }

  const quotes = await db
    .select()
    .from(marketQuotesTable)
    .where(eq(marketQuotesTable.isDemo, true));
  const quotesBySymbol = new Map(quotes.map((quote) => [quote.symbol, quote]));
  const sortedGainers = [...quotes].sort(
    (left, right) => right.changePercent - left.changePercent,
  );
  const sortedDecliners = quotes
    .filter((quote) => quote.changePercent < 0)
    .sort((left, right) => left.changePercent - right.changePercent);
  const pickQuoteFields = (items: typeof quotes) =>
    items.map(
      ({
        symbol,
        companyName,
        exchange,
        sector,
        price,
        change,
        changePercent,
        volume,
      }) => ({
        symbol,
        companyName,
        exchange,
        sector,
        price,
        change,
        changePercent,
        volume,
        source: "demo" as const,
        sourceTimestamp: null,
      }),
    );

  const data = GetMarketDashboardResponse.parse({
    dataMode: "demo",
    dataStatus: "available",
    source: "demo",
    sourceTimestamp: null,
    asOf: dashboard.asOf,
    indexValue: dashboard.indexValue,
    indexChange: dashboard.indexChange,
    indexChangePercent: dashboard.indexChangePercent,
    totalVolumeMillion: dashboard.totalVolumeMillion,
    breadth: {
      advancing: dashboard.advancing,
      declining: dashboard.declining,
      unchanged: dashboard.unchanged,
    },
    gainers: pickQuoteFields(sortedGainers.slice(0, 4)),
    decliners: pickQuoteFields(sortedDecliners.slice(0, 4)),
    watchlist: dashboard.watchlistSymbols
      .map((symbol) => quotesBySymbol.get(symbol))
      .filter((quote): quote is (typeof quotes)[number] => quote !== undefined)
      .map(
        ({
          symbol,
          companyName,
          exchange,
          sector,
          price,
          change,
          changePercent,
          volume,
        }) => ({
          symbol,
          companyName,
          exchange,
          sector,
          price,
          change,
          changePercent,
          volume,
          source: "demo" as const,
          sourceTimestamp: null,
        }),
      ),
    alerts: dashboard.alerts,
    recentReports: dashboard.recentReports,
  });

  req.log.info("Returned demo market dashboard");
  res.json(data);
});

router.get("/stocks", async (req, res): Promise<void> => {
  const query = GetStocksQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  if (getConfiguredMarketSource() === "ssi_fastconnect") {
    const search = query.data.search?.trim();
    const rows = await db
      .select()
      .from(marketSymbolsTable)
      .where(
        search
          ? and(
              eq(marketSymbolsTable.source, "ssi_fastconnect"),
              or(
                ilike(marketSymbolsTable.symbol, `%${search}%`),
                ilike(marketSymbolsTable.companyNameVi, `%${search}%`),
                ilike(marketSymbolsTable.companyNameEn, `%${search}%`),
              ),
            )
          : eq(marketSymbolsTable.source, "ssi_fastconnect"),
      )
      // Exact ticker first, then ticker prefix, so a short query is never cut off.
      .orderBy(
        sql`case when ${marketSymbolsTable.symbol} = ${search?.toUpperCase() ?? ""} then 0 when starts_with(${marketSymbolsTable.symbol}, ${search?.toUpperCase() ?? ""}) then 1 else 2 end`,
        asc(marketSymbolsTable.symbol),
      )
      .limit(query.data.limit ?? 20);
    res.json(
      GetStocksResponse.parse(
        rows.map((row) => ({
          symbol: row.symbol,
          companyName: row.companyNameVi,
          exchange: row.exchange,
          sector: row.sector ?? "",
          price: null,
          change: null,
          changePercent: null,
          volume: null,
          source: "ssi_fastconnect" as const,
          sourceTimestamp: row.sourceTimestamp?.toISOString() ?? null,
        })),
      ),
    );
    return;
  }

  const search = query.data.search?.trim();
  const rows = await db
    .select()
    .from(marketQuotesTable)
    .where(
      search
        ? and(
            eq(marketQuotesTable.isDemo, true),
            or(
              ilike(marketQuotesTable.symbol, `%${search}%`),
              ilike(marketQuotesTable.companyName, `%${search}%`),
            ),
          )
        : eq(marketQuotesTable.isDemo, true),
    )
    .orderBy(asc(marketQuotesTable.symbol))
    .limit(query.data.limit ?? 20);

  const data = GetStocksResponse.parse(
    rows.map(
      ({
        symbol,
        companyName,
        exchange,
        sector,
        price,
        change,
        changePercent,
        volume,
      }) => ({
        symbol,
        companyName,
        exchange,
        sector,
        price,
        change,
        changePercent,
        volume,
        source: "demo" as const,
        sourceTimestamp: null,
      }),
    ),
  );
  res.json(data);
});

router.get("/stocks/:symbol", async (req, res): Promise<void> => {
  const params = GetStockParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  if (getConfiguredMarketSource() === "ssi_fastconnect") {
    res.status(404).json({
      error: `Chưa có dữ liệu hồ sơ SSI cho mã ${params.data.symbol.toUpperCase()}.`,
    });
    return;
  }

  const [stock] = await db
    .select()
    .from(marketQuotesTable)
    .where(
      and(
        eq(marketQuotesTable.symbol, params.data.symbol.toUpperCase()),
        eq(marketQuotesTable.isDemo, true),
      ),
    );

  if (!stock) {
    res.status(404).json({ error: "Stock was not found in the sample dataset" });
    return;
  }

  const data = GetStockResponse.parse({
    symbol: stock.symbol,
    companyName: stock.companyName,
    exchange: stock.exchange,
    sector: stock.sector,
    price: stock.price,
    change: stock.change,
    changePercent: stock.changePercent,
    volume: stock.volume,
    source: "demo",
    sourceTimestamp: null,
    marketCapBillion: stock.marketCapBillion,
    peRatio: stock.peRatio,
    eps: stock.eps,
    revenueBillion: stock.revenueBillion,
    profitMargin: stock.profitMargin,
    candles: stock.candles.filter(isValidDemoCandle),
  });
  res.json(data);
});

// About 80 sessions: enough for MA20 and for Wilder's RSI to settle.
const INDICATOR_LOOKBACK_DAYS = 120;

router.get("/stocks/:symbol/indicators", async (req, res): Promise<void> => {
  const params = GetStockIndicatorsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const symbol = params.data.symbol.toUpperCase();
  const [listed] =
    getConfiguredMarketSource() === "ssi_fastconnect"
      ? await db
          .select({ symbol: marketSymbolsTable.symbol })
          .from(marketSymbolsTable)
          .where(
            and(
              eq(marketSymbolsTable.symbol, symbol),
              eq(marketSymbolsTable.source, "ssi_fastconnect"),
            ),
          )
      : [];
  if (!listed) {
    res.status(404).json({ error: "Chưa có dữ liệu SSI cho mã này." });
    return;
  }

  const to = vietnamDateString();
  const bars = await createMarketDataProvider().dailyBars(
    symbol,
    daysBefore(to, INDICATOR_LOOKBACK_DAYS),
    to,
  );
  res.json(
    GetStockIndicatorsResponse.parse({
      symbol,
      source: "ssi_fastconnect",
      ...calculateTechnicalIndicators(completedDailyBars(bars)),
    }),
  );
});

router.get("/stocks/:symbol/detail", async (req, res): Promise<void> => {
  const params = GetStockDetailParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (getConfiguredMarketSource() !== "ssi_fastconnect") {
    res.status(404).json({ error: "Chưa có dữ liệu SSI cho mã này." });
    return;
  }
  const detail = await getStoredSsiStockDetail(params.data.symbol);
  if (!detail) {
    res.status(404).json({ error: "Chưa có dữ liệu SSI đã lưu cho mã này." });
    return;
  }
  res.json(GetStockDetailResponse.parse(detail));
});

router.get("/stocks/:symbol/history/:timeframe", async (req, res): Promise<void> => {
  const params = GetStockHistoryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const query = GetStockHistoryQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const symbol = params.data.symbol.toUpperCase();
  const timeframe = params.data.timeframe;
  const source = getConfiguredMarketSource();
  const provider = createMarketDataProvider();
  const fetchedAt = new Date().toISOString();

  if (source === "ssi_fastconnect") {
    const { from: requestedFrom, to: requestedTo } = query.data;
    if (Boolean(requestedFrom) !== Boolean(requestedTo)) {
      res.status(400).json({ error: "Both from and to are required for a custom history range." });
      return;
    }
    if (timeframe !== "1d" && (requestedFrom || requestedTo)) {
      res.status(400).json({ error: "Custom date ranges are supported for daily history only." });
      return;
    }

    const to = requestedTo ?? vietnamDateString();
    const from = requestedFrom ?? daysBefore(to, 364);
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const toDate = new Date(`${to}T00:00:00.000Z`);
    if (
      Number.isNaN(fromDate.getTime()) ||
      Number.isNaN(toDate.getTime()) ||
      fromDate.toISOString().slice(0, 10) !== from ||
      toDate.toISOString().slice(0, 10) !== to ||
      fromDate > toDate
    ) {
      res.status(400).json({ error: "Daily history range must be a valid ISO date range." });
      return;
    }

    let exchange = "HOSE";
    if (timeframe !== "1d") {
      const [listedSymbol] = await db
        .select({ exchange: marketSymbolsTable.exchange })
        .from(marketSymbolsTable)
        .where(
          and(
            eq(marketSymbolsTable.symbol, symbol),
            eq(marketSymbolsTable.source, "ssi_fastconnect"),
          ),
        );
      if (!listedSymbol) {
        res.status(404).json({ error: "Symbol was not found in the SSI market catalog." });
        return;
      }
      exchange = listedSymbol.exchange;
    }

    const [listedIndex] =
      timeframe === "1d"
        ? await db
            .select({ code: marketIndicesTable.code })
            .from(marketIndicesTable)
            .where(eq(marketIndicesTable.code, symbol))
        : [];
    const isIndex = symbol === "VNINDEX" || Boolean(listedIndex);
    let rawBars: ProviderBar[];
    try {
      rawBars =
        timeframe === "1d"
          ? await getCachedSsiDailyHistory(
              provider,
              isIndex ? "index" : "stock",
              symbol,
              from,
              to,
            )
          : await provider.intradayBars(
              symbol,
              `${to} 00:00:00`,
              `${to} 23:59:59`,
              timeframe,
              exchange,
            );
    } catch (error) {
      req.log.warn(
        { symbol, timeframe, from, to, error },
        "Failed to load SSI market history",
      );
      res.status(502).json({
        error: "SSI FastConnect không thể tải đầy đủ lịch sử cho khoảng thời gian đã chọn. Hãy thử lại; dữ liệu chưa tải đầy đủ sẽ không được thay bằng số liệu mẫu.",
      });
      return;
    }
    const bars = [...rawBars]
      .sort((left, right) => left.time.localeCompare(right.time))
      .slice(timeframe === "1d" ? undefined : -250)
      .map((bar) => validateOhlcvBar(bar));
    const data = GetStockHistoryResponse.parse({
      symbol,
      timeframe,
      source,
      fetchedAt,
      bars,
      warnings: [],
    });
    req.log.info(
      { symbol, timeframe, count: data.bars.length, source, fetchedAt },
      "Returned SSI market history",
    );
    res.json(data);
    return;
  }

  const [stock] = await db
    .select({
      symbol: marketQuotesTable.symbol,
      exchange: marketQuotesTable.exchange,
      candles: marketQuotesTable.candles,
    })
    .from(marketQuotesTable)
    .where(and(eq(marketQuotesTable.symbol, symbol), eq(marketQuotesTable.isDemo, true)));
  if (!stock) {
    res.status(404).json({ error: "Stock was not found in the sample dataset." });
    return;
  }

  const from = "0001-01-01";
  const to = new Date().toISOString().slice(0, 10);
  const rawBars =
    timeframe === "1d"
      ? await provider.dailyBars(symbol, from, to)
      : await provider.intradayBars(
          symbol,
          `${to} 00:00:00`,
          `${to} 23:59:59`,
          timeframe,
           stock.exchange,
        );
  const bars = [...rawBars]
    .sort((left, right) => left.time.localeCompare(right.time))
    .slice(-250)
    .map((bar) =>
    validateOhlcvBar({
      ...bar,
      sourceTimestamp: bar.sourceTimestamp,
    }),
    );
  const invalidDates = stock.candles
    .filter((candle) => !isValidDemoCandle(candle))
    .map((candle) => candle.time);
  const expectedDates =
    timeframe === "1d" && bars.length
      ? await provider.expectedTradingDates(
          stock.exchange,
          bars[0]!.time,
          bars[bars.length - 1]!.time,
        )
      : [];
  const missingDates = findMissingExpectedSessions(
    expectedDates,
    bars.map((bar) => bar.time),
  ).filter((date) => !invalidDates.includes(date));

  const data = GetStockHistoryResponse.parse({
    symbol,
    timeframe,
    source: provider.source,
    fetchedAt,
    bars,
    warnings: [
      ...invalidDates.map(
        (date) => `Nến mẫu ngày ${date} không hợp lệ và đã được loại khỏi lịch sử.`,
      ),
      ...missingDates.map(
        (date) => `Không tìm thấy nến cho phiên giao dịch mẫu ngày ${date}.`,
      ),
    ],
  });
  req.log.info(
    { symbol, timeframe, count: data.bars.length, source: provider.source },
    "Returned normalized market history",
  );
  res.json(data);
});

export default router;
