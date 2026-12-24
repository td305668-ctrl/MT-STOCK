import { and, asc, eq } from "drizzle-orm";
import { dailyOhlcvTable, db, marketSymbolsTable } from "@workspace/db";
import { calculateTechnicalIndicators } from "../analysis/technical";
import { completedDailyBars } from "./latest-close";

const SOURCE = "ssi_fastconnect";

export type StoredSsiDailyBar = {
  symbol: string;
  companyName: string;
  exchange: string;
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

const returnFromSessionsAgo = (
  bars: StoredSsiDailyBar[],
  sessionsAgo: number,
): number | null => {
  const reference = bars.at(-(sessionsAgo + 1));
  const latest = bars.at(-1);
  if (!reference || !latest || reference.close <= 0) return null;
  return ((latest.close - reference.close) / reference.close) * 100;
};

/** Creates a descriptive detail snapshot only from completed, persisted SSI bars. */
export function buildStoredStockDetail(input: StoredSsiDailyBar[]) {
  const bars = completedDailyBars([...input].sort((left, right) => left.time.localeCompare(right.time)));
  const latest = bars.at(-1);
  if (!latest) return null;

  const previous = bars.at(-2);
  const indicators = calculateTechnicalIndicators(bars);
  return {
    symbol: latest.symbol,
    companyName: latest.companyName,
    exchange: latest.exchange,
    source: SOURCE,
    dataDate: latest.time,
    bars: bars.map(({ time, open, high, low, close, volume }) => ({
      time,
      open,
      high,
      low,
      close,
      volume,
    })),
    open: latest.open,
    high: latest.high,
    low: latest.low,
    close: latest.close,
    changePercent: previous && previous.close > 0
      ? ((latest.close - previous.close) / previous.close) * 100
      : null,
    volume: latest.volume,
    averageVolume20: indicators.averageVolume20,
    rsi14: indicators.rsi14,
    performance: {
      oneWeekPct: returnFromSessionsAgo(bars, 5),
      oneMonthPct: returnFromSessionsAgo(bars, 21),
      threeMonthsPct: returnFromSessionsAgo(bars, 63),
      sixMonthsPct: returnFromSessionsAgo(bars, 126),
      oneYearPct: returnFromSessionsAgo(bars, 252),
    },
  };
}

export async function getStoredSsiStockDetail(symbol: string) {
  const rows = await db
    .select({
      symbol: dailyOhlcvTable.symbol,
      companyName: marketSymbolsTable.companyNameVi,
      exchange: marketSymbolsTable.exchange,
      time: dailyOhlcvTable.tradingDate,
      open: dailyOhlcvTable.open,
      high: dailyOhlcvTable.high,
      low: dailyOhlcvTable.low,
      close: dailyOhlcvTable.close,
      volume: dailyOhlcvTable.volume,
    })
    .from(dailyOhlcvTable)
    .innerJoin(
      marketSymbolsTable,
      and(
        eq(marketSymbolsTable.symbol, dailyOhlcvTable.symbol),
        eq(marketSymbolsTable.source, SOURCE),
      ),
    )
    .where(
      and(
        eq(dailyOhlcvTable.symbol, symbol.toUpperCase()),
        eq(dailyOhlcvTable.source, SOURCE),
      ),
    )
    .orderBy(asc(dailyOhlcvTable.tradingDate));

  return buildStoredStockDetail(rows);
}
