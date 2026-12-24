import { and, desc, eq, gte, like, sql } from "drizzle-orm";
import { dailyOhlcvTable, db, marketDataSyncsTable, marketSymbolsTable } from "@workspace/db";
import { logger } from "../logger";
import { calculateTechnicalIndicators } from "../analysis/technical";
import { completedDailyBars } from "./latest-close";
import { SsiFastConnectClient, splitSsiDailyRange, type SsiBar } from "./ssi-fastconnect";

export const STORED_SESSIONS = 40;
export const MIN_AVERAGE_VOLUME = 100_000;
const SOURCE = "ssi_fastconnect";
const BATCH_SIZE = 20;
// 61 calendar days comfortably cover 40 sessions; SSI chunks all daily requests at 360 days.
const LOOKBACK_DAYS = 61;

const DAY_MS = 86_400_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The most recent weekday whose session has closed (no holiday calendar). */
export function targetSessionDate(now = new Date()): string {
  const local = new Date(now.getTime() + 7 * 3_600_000);
  let time = local.getTime();
  if (local.toISOString().slice(11, 16) < "15:15") time -= DAY_MS;
  while ([0, 6].includes(new Date(time).getUTCDay())) time -= DAY_MS;
  return isoDay(time);
}

let client: SsiFastConnectClient | null = null;
let running = false;

async function fetchRange(symbol: string, from: string, to: string): Promise<SsiBar[]> {
  client ??= new SsiFastConnectClient();
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await client.getDailyOhlcv(symbol, from, to);
    } catch (error) {
      const limited = error instanceof Error && error.message.includes("status 429");
      if (!limited || attempt === 3) throw error;
      await sleep(1_500 * attempt);
    }
  }
}

async function storeSymbol(symbol: string, target: string): Promise<"succeeded" | "partial" | "failed"> {
  const startedAt = new Date();
  let status: "succeeded" | "partial" | "failed" = "failed";
  let records = 0;
  let errorSummary: string | null = null;
  try {
    const bars: SsiBar[] = [];
    for (const range of splitSsiDailyRange(isoDay(Date.parse(target) - LOOKBACK_DAYS * DAY_MS), target)) {
      bars.push(...(await fetchRange(symbol, range.from, range.to)));
    }
    const latest = completedDailyBars([...new Map(bars.map((bar) => [bar.time, bar])).values()])
      .sort((left, right) => left.time.localeCompare(right.time))
      .slice(-STORED_SESSIONS);
    if (latest.length) {
      await db
        .insert(dailyOhlcvTable)
        .values(
          latest.map((bar) => ({
            symbol,
            tradingDate: bar.time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume,
            adjustment: bar.adjustment,
            source: SOURCE,
          })),
        )
        .onConflictDoUpdate({
          target: [
            dailyOhlcvTable.symbol,
            dailyOhlcvTable.tradingDate,
            dailyOhlcvTable.adjustment,
            dailyOhlcvTable.source,
          ],
          set: {
            open: sql`excluded.open`,
            high: sql`excluded.high`,
            low: sql`excluded.low`,
            close: sql`excluded.close`,
            volume: sql`excluded.volume`,
          },
        });
    }
    records = latest.length;
    // "partial": SSI has no bar for the target session yet (or the symbol did not trade).
    status = latest.at(-1)?.time === target ? "succeeded" : "partial";
  } catch (error) {
    errorSummary = (error instanceof Error ? error.message : "Unknown error").slice(0, 300);
    logger.warn({ symbol, error: errorSummary }, "Daily bar sync failed for symbol");
  }
  await db.insert(marketDataSyncsTable).values({
    provider: SOURCE,
    dataset: `daily:${target}:${symbol}`,
    status,
    startedAt,
    finishedAt: new Date(),
    recordsFetched: records,
    errorSummary,
  });
  return status;
}

export type SyncProgress = {
  targetDate: string;
  runStartedAt: string;
  total: number;
  remaining: number;
  processed: number;
  failed: number;
};

/**
 * Processes one small batch. Symbols already complete for the target session are
 * skipped, so pressing the button again resumes. Returns null if a batch is running.
 */
export async function syncDailyBarsBatch(since?: Date, batchSize = BATCH_SIZE): Promise<SyncProgress | null> {
  if (running) return null;
  running = true;
  try {
    const runStartedAt = since ?? new Date();
    const target = targetSessionDate();
    const symbols = await db
      .select({ symbol: marketSymbolsTable.symbol })
      .from(marketSymbolsTable)
      .where(eq(marketSymbolsTable.source, SOURCE))
      .orderBy(marketSymbolsTable.symbol);
    const attempts = await db
      .select({
        dataset: marketDataSyncsTable.dataset,
        status: marketDataSyncsTable.status,
        startedAt: marketDataSyncsTable.startedAt,
      })
      .from(marketDataSyncsTable)
      .where(like(marketDataSyncsTable.dataset, `daily:${target}:%`));
    const skip = new Set(
      attempts
        .filter((row) => row.status === "succeeded" || row.startedAt >= runStartedAt)
        .map((row) => row.dataset.split(":")[2]),
    );
    const pending = symbols.filter((row) => !skip.has(row.symbol));
    const batch = pending.slice(0, batchSize);
    let failed = 0;
    for (const { symbol } of batch) {
      if ((await storeSymbol(symbol, target)) === "failed") failed += 1;
    }
    return {
      targetDate: target,
      runStartedAt: runStartedAt.toISOString(),
      total: symbols.length,
      remaining: pending.length - batch.length,
      processed: batch.length,
      failed,
    };
  } finally {
    running = false;
  }
}

export type StoredBar = { symbol: string; exchange: string; companyName: string; time: string; close: number; volume: number };

export type MarketScreenerFilters = {
  exchange?: string;
  trend?: "above_ma20" | "below_ma20";
  rsiMin?: number;
  rsiMax?: number;
  minRelativeVolume?: number;
  sort?: "symbol" | "close" | "changePercent" | "volume" | "relativeVolume" | "rsi14";
  order?: "asc" | "desc";
};

export function findMarketScreenerRows(bars: StoredBar[], filters: MarketScreenerFilters = {}) {
  const bySymbol = new Map<string, StoredBar[]>();
  const latestByExchange = new Map<string, string>();
  for (const bar of bars) {
    const list = bySymbol.get(bar.symbol);
    if (list) list.push(bar);
    else bySymbol.set(bar.symbol, [bar]);
    if (bar.time > (latestByExchange.get(bar.exchange) ?? "")) latestByExchange.set(bar.exchange, bar.time);
  }

  const rows = [...bySymbol.values()].flatMap((list) => {
    list.sort((left, right) => left.time.localeCompare(right.time));
    const latest = list.at(-1)!;
    const previous = list.at(-2);
    if (filters.exchange && latest.exchange !== filters.exchange) return [];
    if (latest.time !== latestByExchange.get(latest.exchange) || !previous) return [];

    const indicators = calculateTechnicalIndicators(list);
    const { averageVolume20, relativeVolume, ma20, rsi14 } = indicators;
    if (
      averageVolume20 == null ||
      averageVolume20 < MIN_AVERAGE_VOLUME ||
      relativeVolume == null ||
      relativeVolume < (filters.minRelativeVolume ?? 1.5)
    ) return [];
    if (filters.trend === "above_ma20" && (ma20 == null || latest.close <= ma20)) return [];
    if (filters.trend === "below_ma20" && (ma20 == null || latest.close >= ma20)) return [];
    if (filters.rsiMin != null && (rsi14 == null || rsi14 < filters.rsiMin)) return [];
    if (filters.rsiMax != null && (rsi14 == null || rsi14 > filters.rsiMax)) return [];

    return [{
      symbol: latest.symbol,
      companyName: latest.companyName,
      exchange: latest.exchange,
      dataDate: latest.time,
      close: latest.close,
      changePercent: previous.close === 0 ? 0 : ((latest.close - previous.close) / previous.close) * 100,
      volume: latest.volume,
      averageVolume20,
      relativeVolume,
      ma20,
      rsi14,
    }];
  });

  const sort = filters.sort ?? "relativeVolume";
  const direction = (filters.order ?? (sort === "symbol" ? "asc" : "desc")) === "asc" ? 1 : -1;
  return rows.sort((left, right) => {
    if (sort === "symbol") return direction * left.symbol.localeCompare(right.symbol);
    const leftValue = left[sort];
    const rightValue = right[sort];
    if (leftValue == null && rightValue == null) return left.symbol.localeCompare(right.symbol);
    if (leftValue == null) return 1;
    if (rightValue == null) return -1;
    const difference = leftValue - Number(rightValue);
    return difference === 0 ? left.symbol.localeCompare(right.symbol) : direction * difference;
  });
}

export async function listMarketScreenerRows(filters: MarketScreenerFilters = {}) {
  const bars = await db
    .select({
      symbol: dailyOhlcvTable.symbol,
      exchange: marketSymbolsTable.exchange,
      companyName: marketSymbolsTable.companyNameVi,
      time: dailyOhlcvTable.tradingDate,
      close: dailyOhlcvTable.close,
      volume: dailyOhlcvTable.volume,
    })
    .from(dailyOhlcvTable)
    .innerJoin(
      marketSymbolsTable,
      and(eq(marketSymbolsTable.symbol, dailyOhlcvTable.symbol), eq(marketSymbolsTable.source, SOURCE)),
    )
    .where(
      and(
        eq(dailyOhlcvTable.source, SOURCE),
        gte(dailyOhlcvTable.tradingDate, isoDay(Date.now() - LOOKBACK_DAYS * DAY_MS)),
      ),
    )
    .orderBy(desc(dailyOhlcvTable.tradingDate));
  return findMarketScreenerRows(bars, filters);
}

/** Spikes on each exchange's most recent stored session only, so stale symbols are left out. */
export function findVolumeSpikes(bars: StoredBar[], exchange?: string) {
  const bySymbol = new Map<string, StoredBar[]>();
  const latestByExchange = new Map<string, string>();
  for (const bar of bars) {
    const list = bySymbol.get(bar.symbol);
    if (list) list.push(bar);
    else bySymbol.set(bar.symbol, [bar]);
    if (bar.time > (latestByExchange.get(bar.exchange) ?? "")) latestByExchange.set(bar.exchange, bar.time);
  }
  return [...bySymbol.values()]
    .flatMap((list) => {
      list.sort((left, right) => left.time.localeCompare(right.time));
      const latest = list.at(-1)!;
      const previous = list.at(-2);
      if (exchange && latest.exchange !== exchange) return [];
      if (latest.time !== latestByExchange.get(latest.exchange)) return [];
      const indicators = calculateTechnicalIndicators(list);
      if (!indicators.volumeSpike || indicators.averageVolume20! < MIN_AVERAGE_VOLUME || !previous) return [];
      return [{
        symbol: latest.symbol,
        companyName: latest.companyName,
        exchange: latest.exchange,
        dataDate: latest.time,
        close: latest.close,
        changePercent: ((latest.close - previous.close) / previous.close) * 100,
        volume: latest.volume,
        averageVolume20: indicators.averageVolume20!,
        relativeVolume: indicators.relativeVolume!,
      }];
    })
    .sort((left, right) => right.relativeVolume - left.relativeVolume);
}

export async function listVolumeSpikes(exchange?: string) {
  const bars = await db
    .select({
      symbol: dailyOhlcvTable.symbol,
      exchange: marketSymbolsTable.exchange,
      companyName: marketSymbolsTable.companyNameVi,
      time: dailyOhlcvTable.tradingDate,
      close: dailyOhlcvTable.close,
      volume: dailyOhlcvTable.volume,
    })
    .from(dailyOhlcvTable)
    .innerJoin(
      marketSymbolsTable,
      and(eq(marketSymbolsTable.symbol, dailyOhlcvTable.symbol), eq(marketSymbolsTable.source, SOURCE)),
    )
    .where(
      and(
        eq(dailyOhlcvTable.source, SOURCE),
        gte(dailyOhlcvTable.tradingDate, isoDay(Date.now() - LOOKBACK_DAYS * DAY_MS)),
      ),
    )
    .orderBy(desc(dailyOhlcvTable.tradingDate));
  return findVolumeSpikes(bars, exchange);
}
