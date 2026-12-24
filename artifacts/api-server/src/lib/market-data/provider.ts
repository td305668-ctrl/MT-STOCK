import { and, asc, desc, eq } from "drizzle-orm";
import {
  dailyIndexBarsTable,
  dailyOhlcvTable,
  db,
  intradayOhlcvTable,
  marketDashboardTable,
  marketIndicesTable,
  marketQuotesTable,
  marketSymbolsTable,
} from "@workspace/db";
import {
  SsiFastConnectClient,
  splitSsiDailyRange,
} from "./ssi-fastconnect";
import { ohlcvBarSchema, type BarInterval, type MarketSource } from "./validation";
import { logger } from "../logger";

export type ProviderBar = {
  symbol: string;
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjustment: "raw" | "adjusted" | "unknown";
  source: MarketSource;
  sourceTimestamp: string | null;
};

export type MarketDataProvider = {
  readonly source: MarketSource;
  dailyBars(symbol: string, from: string, to: string): Promise<ProviderBar[]>;
  intradayBars(
    symbol: string,
    from: string,
    to: string,
    interval: Exclude<BarInterval, "1d">,
    exchange: string,
  ): Promise<ProviderBar[]>;
  expectedTradingDates(
    exchange: string,
    from: string,
    to: string,
  ): Promise<string[]>;
  indexBars(index: string, from: string, to: string): Promise<ProviderBar[]>;
};

class DemoDatabaseProvider implements MarketDataProvider {
  readonly source = "demo" as const;

  async dailyBars(symbol: string, from: string, to: string): Promise<ProviderBar[]> {
    const rows = await db
      .select()
      .from(dailyOhlcvTable)
      .where(
        and(
          eq(dailyOhlcvTable.symbol, symbol.toUpperCase()),
          eq(dailyOhlcvTable.source, "demo"),
        ),
      )
      .orderBy(asc(dailyOhlcvTable.tradingDate));
    return rows
      .filter((row) => row.tradingDate >= from && row.tradingDate <= to)
      .map((row) => ({
        symbol: row.symbol,
        time: row.tradingDate,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        adjustment: row.adjustment as ProviderBar["adjustment"],
        source: "demo",
        sourceTimestamp: row.sourceTimestamp?.toISOString() ?? null,
      }));
  }

  async intradayBars(
    symbol: string,
    _from: string,
    _to: string,
    interval: Exclude<BarInterval, "1d">,
  ): Promise<ProviderBar[]> {
    const rows = await db
      .select()
      .from(intradayOhlcvTable)
      .where(
        and(
          eq(intradayOhlcvTable.symbol, symbol.toUpperCase()),
          eq(intradayOhlcvTable.interval, interval),
          eq(intradayOhlcvTable.source, "demo"),
        ),
      )
      .orderBy(desc(intradayOhlcvTable.barAt));
    return rows.map((row) => ({
      symbol: row.symbol,
      time: row.barAt.toISOString(),
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      volume: row.volume,
      adjustment: row.adjustment as ProviderBar["adjustment"],
      source: "demo",
      sourceTimestamp: row.sourceTimestamp?.toISOString() ?? null,
    }));
  }

  async expectedTradingDates(
    exchange: string,
    from: string,
    to: string,
  ): Promise<string[]> {
    const rows = await db
      .selectDistinct({ tradingDate: dailyOhlcvTable.tradingDate })
      .from(dailyOhlcvTable)
      .innerJoin(
        marketSymbolsTable,
        eq(dailyOhlcvTable.symbol, marketSymbolsTable.symbol),
      )
      .where(
        and(
          eq(dailyOhlcvTable.source, "demo"),
          eq(marketSymbolsTable.exchange, exchange),
        ),
      )
      .orderBy(asc(dailyOhlcvTable.tradingDate));
    return rows
      .map((row) => row.tradingDate)
      .filter((date) => date >= from && date <= to);
  }

  async indexBars(index: string, from: string, to: string): Promise<ProviderBar[]> {
    const rows = await db
      .select()
      .from(dailyIndexBarsTable)
      .where(
        and(
          eq(dailyIndexBarsTable.indexCode, index.toUpperCase()),
          eq(dailyIndexBarsTable.source, "demo"),
        ),
      )
      .orderBy(asc(dailyIndexBarsTable.tradingDate));
    return rows
      .filter((row) => row.tradingDate >= from && row.tradingDate <= to)
      .map((row) => ({
        symbol: index.toUpperCase(),
        time: row.tradingDate,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume ?? 0,
        adjustment: "unknown",
        source: "demo",
        sourceTimestamp: row.sourceTimestamp?.toISOString() ?? null,
      }));
  }
}

class SsiMarketDataProvider implements MarketDataProvider {
  readonly source = "ssi_fastconnect" as const;
  private readonly client = new SsiFastConnectClient();

  async dailyBars(symbol: string, from: string, to: string): Promise<ProviderBar[]> {
    const ranges = splitSsiDailyRange(from, to);
    const bars: ProviderBar[] = [];
    for (const range of ranges) {
      bars.push(
        ...(await this.client.getDailyOhlcv(symbol, range.from, range.to)),
      );
    }
    return [...new Map(bars.map((bar) => [bar.time, bar])).values()].sort(
      (left, right) => left.time.localeCompare(right.time),
    );
  }

  async intradayBars(
    symbol: string,
    from: string,
    to: string,
    interval: Exclude<BarInterval, "1d">,
    exchange: string,
  ): Promise<ProviderBar[]> {
    return this.client.getIntradayOhlcv(symbol, from, to, interval, 1, 500, exchange);
  }

  async expectedTradingDates(
    _exchange: string,
    _from: string,
    _to: string,
  ): Promise<string[]> {
    return [];
  }

  async indexBars(index: string, _from: string, _to: string): Promise<ProviderBar[]> {
    // SSI's index summary endpoint does not document OHLC fields. Do not
    // derive or fabricate an index candle from its current index value.
    void index;
    void _from;
    void _to;
    return [];
  }
}

export function getConfiguredMarketSource(): MarketSource {
  const configured = process.env.MARKET_DATA_PROVIDER ?? "demo";
  if (configured === "demo") return "demo";
  if (configured === "ssi_fastconnect") return "ssi_fastconnect";
  throw new Error(
    "MARKET_DATA_PROVIDER must be either 'demo' or 'ssi_fastconnect'.",
  );
}

export function createMarketDataProvider(): MarketDataProvider {
  return getConfiguredMarketSource() === "demo"
    ? new DemoDatabaseProvider()
    : new SsiMarketDataProvider();
}

export async function ensureDemoHistoryIsNormalized(): Promise<void> {
  if (getConfiguredMarketSource() !== "demo") return;

  const quotes = await db
    .select()
    .from(marketQuotesTable)
    .where(eq(marketQuotesTable.isDemo, true));

  for (const quote of quotes) {
    await db
      .insert(marketSymbolsTable)
      .values({
        symbol: quote.symbol,
        companyNameVi: quote.companyName,
        exchange: quote.exchange,
        sector: quote.sector,
        source: "demo",
      })
      .onConflictDoNothing();

    const invalidDates: string[] = [];
    const bars = quote.candles.flatMap((candle) => {
      const bar = {
        time: candle.time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
        adjustment: "unknown" as const,
        source: "demo" as const,
        sourceTimestamp: null,
      };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(candle.time) || !ohlcvBarSchema.safeParse(bar).success) {
        invalidDates.push(candle.time);
        return [];
      }
      return [{
        symbol: quote.symbol,
        tradingDate: candle.time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
        adjustment: "unknown" as const,
        source: "demo",
      }];
    });

    if (invalidDates.length) {
      logger.warn(
        { symbol: quote.symbol, invalidDates },
        "Skipped invalid demo OHLCV rows during normalization",
      );
    }

    if (bars.length) {
      await db.insert(dailyOhlcvTable).values(bars).onConflictDoNothing();
    }
  }

  const [dashboard] = await db
    .select()
    .from(marketDashboardTable)
    .where(eq(marketDashboardTable.id, 1));
  if (dashboard) {
    await db
      .insert(marketIndicesTable)
      .values({
        code: "VNINDEX",
        name: "VN-Index",
        exchange: "HOSE",
        source: "demo",
      })
      .onConflictDoNothing();
  }
}
