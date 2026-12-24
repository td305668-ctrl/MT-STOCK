export type OhlcvCandle = {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type CandleRangeSummary = {
  candleCount: number;
  firstClose: number;
  lastClose: number;
  high: number;
  low: number;
  averageVolume: number;
  changePercent: number;
};

/**
 * Calculates descriptive range statistics only; it does not produce a signal
 * or investment recommendation.
 */
export function summarizeCandleRange(
  candles: OhlcvCandle[],
): CandleRangeSummary | null {
  if (candles.length === 0) return null;

  const firstClose = candles[0].close;
  const lastClose = candles[candles.length - 1].close;
  const high = Math.max(...candles.map((candle) => candle.high));
  const low = Math.min(...candles.map((candle) => candle.low));
  const averageVolume =
    candles.reduce((sum, candle) => sum + candle.volume, 0) / candles.length;

  return {
    candleCount: candles.length,
    firstClose,
    lastClose,
    high,
    low,
    averageVolume,
    changePercent:
      firstClose === 0 ? 0 : ((lastClose - firstClose) / firstClose) * 100,
  };
}

export const VOLUME_SPIKE_THRESHOLD = 2;

export type DailyIndicatorBar = { time: string; close: number; volume: number };

export type TechnicalIndicators = {
  dataDate: string | null;
  sessions: number;
  ma20: number | null;
  rsi14: number | null;
  averageVolume20: number | null;
  latestVolume: number | null;
  relativeVolume: number | null;
  volumeSpike: boolean | null;
};

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Wilder's RSI: seeded with a simple average, then smoothed. A flat series reads 50. */
function relativeStrengthIndex(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  const changes = closes.slice(1).map((close, index) => close - closes[index]!);
  let gain = mean(changes.slice(0, period).map((change) => Math.max(change, 0)));
  let loss = mean(changes.slice(0, period).map((change) => Math.max(-change, 0)));
  for (const change of changes.slice(period)) {
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (gain === 0 && loss === 0) return 50;
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

/**
 * Descriptive indicators from completed daily bars; no signal or recommendation.
 * A value is null when there are not enough sessions to compute it.
 */
export function calculateTechnicalIndicators(bars: DailyIndicatorBar[]): TechnicalIndicators {
  const sorted = [...bars].sort((left, right) => left.time.localeCompare(right.time));
  const latest = sorted.at(-1);
  const closes = sorted.map((bar) => bar.close);
  // The latest session is compared with the 20 sessions before it, not including itself.
  const previous = sorted.slice(-21, -1);
  const averageVolume20 = previous.length === 20 ? mean(previous.map((bar) => bar.volume)) : null;
  const relativeVolume = latest && averageVolume20 ? latest.volume / averageVolume20 : null;
  return {
    dataDate: latest?.time ?? null,
    sessions: sorted.length,
    ma20: closes.length >= 20 ? mean(closes.slice(-20)) : null,
    rsi14: relativeStrengthIndex(closes),
    averageVolume20,
    latestVolume: latest?.volume ?? null,
    relativeVolume,
    volumeSpike: relativeVolume == null ? null : relativeVolume >= VOLUME_SPIKE_THRESHOLD,
  };
}
