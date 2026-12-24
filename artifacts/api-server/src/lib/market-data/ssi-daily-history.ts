import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import {
  dailyIndexBarsTable,
  dailyOhlcvTable,
  db,
  marketDataSyncsTable,
  marketIndicesTable,
  marketSymbolsTable,
} from "@workspace/db";
import type { MarketDataProvider, ProviderBar } from "./provider";
import { splitSsiDailyRange, type SsiDateRange } from "./ssi-fastconnect";

const SOURCE = "ssi_fastconnect";
const HISTORY_DATASET_PREFIX = "daily-history-v1:";
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_DAYS_TO_REFRESH = 7;
const RECENT_CACHE_TTL_MS = 5 * 60 * 1000;

type HistoryKind = "stock" | "index";

function shiftDate(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + offset * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function findMissingDailyRanges(
  from: string,
  to: string,
  covered: SsiDateRange[],
): SsiDateRange[] {
  if (from > to) return [];
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  const intervals = covered
    .map((range) => ({
      start: Math.max(start, Date.parse(`${range.from}T00:00:00.000Z`)),
      end: Math.min(end, Date.parse(`${range.to}T00:00:00.000Z`)),
    }))
    .filter((range) => range.start <= range.end)
    .sort((left, right) => left.start - right.start);

  const missing: SsiDateRange[] = [];
  let cursor = start;
  for (const interval of intervals) {
    if (interval.start > cursor) {
      missing.push({
        from: new Date(cursor).toISOString().slice(0, 10),
        to: new Date(interval.start - DAY_MS).toISOString().slice(0, 10),
      });
    }
    cursor = Math.max(cursor, interval.end + DAY_MS);
    if (cursor > end) break;
  }
  if (cursor <= end) {
    missing.push({
      from: new Date(cursor).toISOString().slice(0, 10),
      to: new Date(end).toISOString().slice(0, 10),
    });
  }
  return missing;
}

function parseCachedRange(dataset: string, prefix: string): SsiDateRange | null {
  const value = dataset.slice(prefix.length);
  const [from, to, extra] = value.split(":");
  if (
    extra !== undefined ||
    !/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "")
  ) {
    return null;
  }
  return from <= to ? { from, to } : null;
}

function dedupeAndSort(bars: ProviderBar[]): ProviderBar[] {
  return [...new Map(bars.map((bar) => [bar.time, bar])).values()].sort(
    (left, right) => left.time.localeCompare(right.time),
  );
}

function mergeAdjacentRanges(ranges: SsiDateRange[]): SsiDateRange[] {
  const sorted = [...ranges].sort((left, right) => left.from.localeCompare(right.from));
  const merged: SsiDateRange[] = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.from <= shiftDate(previous.to, 1)) {
      previous.to = range.to > previous.to ? range.to : previous.to;
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

async function storeChunk(
  kind: HistoryKind,
  symbol: string,
  range: SsiDateRange,
  bars: ProviderBar[],
): Promise<void> {
  const dataset = `${HISTORY_DATASET_PREFIX}${kind}:${symbol}:${range.from}:${range.to}`;
  await db.transaction(async (tx) => {
    if (kind === "index") {
      if (symbol === "VNINDEX") {
        await tx
          .insert(marketIndicesTable)
          .values({
            code: "VNINDEX",
            name: "VN-Index",
            exchange: "HOSE",
            source: SOURCE,
          })
          .onConflictDoNothing();
      }
      if (bars.length) {
        await tx
          .insert(dailyIndexBarsTable)
          .values(
            bars.map((bar) => ({
              indexCode: symbol,
              tradingDate: bar.time,
              open: bar.open,
              high: bar.high,
              low: bar.low,
              close: bar.close,
              volume: bar.volume,
              source: SOURCE,
              sourceTimestamp: bar.sourceTimestamp ? new Date(bar.sourceTimestamp) : null,
            })),
          )
          .onConflictDoUpdate({
            target: [
              dailyIndexBarsTable.indexCode,
              dailyIndexBarsTable.tradingDate,
              dailyIndexBarsTable.source,
            ],
            set: {
              open: sql`excluded.open`,
              high: sql`excluded.high`,
              low: sql`excluded.low`,
              close: sql`excluded.close`,
              volume: sql`excluded.volume`,
              sourceTimestamp: sql`excluded.source_timestamp`,
            },
          });
      }
    } else if (bars.length) {
      await tx
        .insert(dailyOhlcvTable)
        .values(
          bars.map((bar) => ({
            symbol,
            tradingDate: bar.time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume,
            adjustment: bar.adjustment,
            source: SOURCE,
            sourceTimestamp: bar.sourceTimestamp ? new Date(bar.sourceTimestamp) : null,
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
            sourceTimestamp: sql`excluded.source_timestamp`,
          },
        });
    }

    await tx.insert(marketDataSyncsTable).values({
      provider: SOURCE,
      dataset,
      status: "succeeded",
      finishedAt: new Date(),
      recordsFetched: bars.length,
      errorSummary: null,
    });
  });
}

async function readStoredHistory(
  kind: HistoryKind,
  symbol: string,
  from: string,
  to: string,
): Promise<ProviderBar[]> {
  if (kind === "index") {
    const rows = await db
      .select()
      .from(dailyIndexBarsTable)
      .where(
        and(
          eq(dailyIndexBarsTable.indexCode, symbol),
          eq(dailyIndexBarsTable.source, SOURCE),
          gte(dailyIndexBarsTable.tradingDate, from),
          lte(dailyIndexBarsTable.tradingDate, to),
        ),
      )
      .orderBy(asc(dailyIndexBarsTable.tradingDate));
    return rows.map((bar) => ({
      symbol,
      time: bar.tradingDate,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume ?? 0,
      adjustment: "unknown",
      source: SOURCE,
      sourceTimestamp: bar.sourceTimestamp?.toISOString() ?? null,
    }));
  }

  const rows = await db
    .select()
    .from(dailyOhlcvTable)
    .where(
      and(
        eq(dailyOhlcvTable.symbol, symbol),
        eq(dailyOhlcvTable.source, SOURCE),
        gte(dailyOhlcvTable.tradingDate, from),
        lte(dailyOhlcvTable.tradingDate, to),
      ),
    )
    .orderBy(asc(dailyOhlcvTable.tradingDate));
  return rows.map((bar) => ({
    symbol,
    time: bar.tradingDate,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    adjustment: bar.adjustment as ProviderBar["adjustment"],
    source: SOURCE,
    sourceTimestamp: bar.sourceTimestamp?.toISOString() ?? null,
  }));
}

export async function getCachedSsiDailyHistory(
  provider: MarketDataProvider,
  kind: HistoryKind,
  symbol: string,
  from: string,
  to: string,
): Promise<ProviderBar[]> {
  const normalizedSymbol = symbol.toUpperCase();
  if (kind === "stock") {
    const [listedSymbol] = await db
      .select({ symbol: marketSymbolsTable.symbol })
      .from(marketSymbolsTable)
      .where(
        and(
          eq(marketSymbolsTable.symbol, normalizedSymbol),
          eq(marketSymbolsTable.source, SOURCE),
        ),
      );
    // Keep the existing direct-history behavior for non-catalog symbols without
    // attempting a cache insert that would violate the candle table's FK.
    if (!listedSymbol) {
      return dedupeAndSort(await provider.dailyBars(normalizedSymbol, from, to));
    }
  }

  const prefix = `${HISTORY_DATASET_PREFIX}${kind}:${normalizedSymbol}:`;
  const syncRows = await db
    .select({
      dataset: marketDataSyncsTable.dataset,
      status: marketDataSyncsTable.status,
      finishedAt: marketDataSyncsTable.finishedAt,
    })
    .from(marketDataSyncsTable)
    .where(
      and(
        eq(marketDataSyncsTable.provider, SOURCE),
        sql`left(${marketDataSyncsTable.dataset}, ${prefix.length}) = ${prefix}`,
      ),
    );
  const cachedRanges = syncRows
    .filter((row) => row.status === "succeeded")
    .flatMap((row) => {
      const range = parseCachedRange(row.dataset, prefix);
      return range ? [range] : [];
    });
  const freshCachedRanges = syncRows
    .filter(
      (row) =>
        row.status === "succeeded" &&
        row.finishedAt != null &&
        row.finishedAt.getTime() >= Date.now() - RECENT_CACHE_TTL_MS,
    )
    .flatMap((row) => {
      const range = parseCachedRange(row.dataset, prefix);
      return range ? [range] : [];
    });

  const todayInVietnam = new Date(Date.now() + 7 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const refreshRecentTail = to >= shiftDate(todayInVietnam, -(RECENT_DAYS_TO_REFRESH - 1));
  const recentCandidate = shiftDate(to, -(RECENT_DAYS_TO_REFRESH - 1));
  const refreshFrom = from > recentCandidate ? from : recentCandidate;
  const stableTo = refreshRecentTail ? shiftDate(refreshFrom, -1) : to;
  const missingStableRanges = findMissingDailyRanges(
    from,
    stableTo,
    cachedRanges,
  );
  const missingRecentRanges = refreshRecentTail
    ? findMissingDailyRanges(refreshFrom, to, freshCachedRanges)
    : [];
  const missingRanges = mergeAdjacentRanges([
    ...missingStableRanges,
    ...missingRecentRanges,
  ]);

  for (const missing of missingRanges) {
    for (const chunk of splitSsiDailyRange(missing.from, missing.to)) {
      try {
        const bars = dedupeAndSort(
          await provider.dailyBars(normalizedSymbol, chunk.from, chunk.to),
        );
        await storeChunk(kind, normalizedSymbol, chunk, bars);
      } catch (error) {
        await db.insert(marketDataSyncsTable).values({
          provider: SOURCE,
          dataset: `${prefix}${chunk.from}:${chunk.to}`,
          status: "failed",
          finishedAt: new Date(),
          recordsFetched: 0,
          errorSummary: (error instanceof Error ? error.message : "Unknown SSI error").slice(0, 300),
        });
        throw error;
      }
    }
  }

  return readStoredHistory(kind, normalizedSymbol, from, to);
}
