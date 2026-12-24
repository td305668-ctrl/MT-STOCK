import { z } from "zod/v4";

export type PriceAdjustment = "raw" | "adjusted" | "unknown";
export type BarInterval = "1d" | "1m" | "3m" | "5m" | "15m" | "30m" | "1h";
export type MarketSource = "demo" | "ssi_fastconnect";

export const ohlcvBarSchema = z
  .object({
    time: z.string().min(1),
    open: z.number().finite().positive(),
    high: z.number().finite().positive(),
    low: z.number().finite().positive(),
    close: z.number().finite().positive(),
    volume: z.number().finite().int().nonnegative(),
    adjustment: z.enum(["raw", "adjusted", "unknown"]),
    source: z.enum(["demo", "ssi_fastconnect"]),
    sourceTimestamp: z.string().datetime().nullable(),
  })
  .superRefine((bar, context) => {
    if (bar.high < Math.max(bar.open, bar.close)) {
      context.addIssue({
        code: "custom",
        path: ["high"],
        message: "High must be at least the open and close.",
      });
    }
    if (bar.low > Math.min(bar.open, bar.close)) {
      context.addIssue({
        code: "custom",
        path: ["low"],
        message: "Low must be no greater than the open and close.",
      });
    }
    if (bar.low > bar.high) {
      context.addIssue({
        code: "custom",
        path: ["low"],
        message: "Low must not exceed high.",
      });
    }
  });

export type ValidatedOhlcvBar = z.infer<typeof ohlcvBarSchema>;

export function normalizeTradingDate(value: string): string {
  const trimmed = value.trim();
  const match = /^(\d{4})[/-](\d{2})[/-](\d{2})/.exec(trimmed);
  if (!match) throw new Error("Market data returned an invalid trading date.");
  const [, year, month, day] = match;
  const normalized = `${year}-${month}-${day}`;
  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== normalized
  ) {
    throw new Error("Market data returned an invalid trading date.");
  }
  return normalized;
}

export function validateVietnamTradingSession(
  value: Date,
  exchange: string,
): boolean {
  if (!Number.isFinite(value.getTime())) return false;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  const weekday = part("weekday");
  if (weekday === "Sat" || weekday === "Sun") return false;
  const hour = Number(part("hour"));
  const minute = Number(part("minute"));
  const localMinute = hour * 60 + minute;
  const closingMinute = exchange.toUpperCase() === "UPCOM" ? 15 * 60 : 14 * 60 + 45;
  return (
    (localMinute >= 9 * 60 && localMinute <= 11 * 60 + 30) ||
    (localMinute >= 13 * 60 && localMinute <= closingMinute)
  );
}

export function findMissingExpectedSessions(
  expectedTradingDates: string[],
  observedTradingDates: string[],
): string[] {
  const observed = new Set(observedTradingDates.map(normalizeTradingDate));
  return [...new Set(expectedTradingDates.map(normalizeTradingDate))]
    .filter((date) => !observed.has(date))
    .sort();
}

export function validateOhlcvBar(bar: unknown): ValidatedOhlcvBar {
  return ohlcvBarSchema.parse(bar);
}
