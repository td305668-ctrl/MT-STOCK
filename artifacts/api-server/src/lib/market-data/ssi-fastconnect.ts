import {
  normalizeTradingDate,
  ohlcvBarSchema,
  validateVietnamTradingSession,
  type BarInterval,
  type MarketSource,
  type PriceAdjustment,
} from "./validation";
import { logger } from "../logger";

const SSI_BASE_URL = "https://api.ssi.com.vn";
const SUPPORTED_INTRADAY = new Set<BarInterval>([
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
]);
export const SSI_OHLC_MAX_RANGE_DAYS = 360;
const SSI_DAILY_REQUEST_GAP_MS = 150;
const SSI_DAILY_MAX_PAGES_PER_CHUNK = 10;

let dailyRequestQueue: Promise<void> = Promise.resolve();
let lastDailyRequestAt = 0;

async function runRateLimitedDailyRequest<T>(request: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = dailyRequestQueue;
  dailyRequestQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const waitMs = SSI_DAILY_REQUEST_GAP_MS - (Date.now() - lastDailyRequestAt);
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    try {
      return await request();
    } finally {
      lastDailyRequestAt = Date.now();
    }
  } finally {
    release();
  }
}

export type SsiDateRange = { from: string; to: string };

export function splitSsiDailyRange(
  from: string,
  to: string,
  maxDays = SSI_OHLC_MAX_RANGE_DAYS,
): SsiDateRange[] {
  if (!Number.isInteger(maxDays) || maxDays < 1) {
    throw new Error("SSI OHLC range size must be a positive whole number of days.");
  }

  const start = Date.parse(`${normalizeTradingDate(from)}T00:00:00.000Z`);
  const end = Date.parse(`${normalizeTradingDate(to)}T00:00:00.000Z`);
  if (start > end) throw new Error("SSI OHLC start date must not be after its end date.");

  const dayMs = 24 * 60 * 60 * 1000;
  const ranges: SsiDateRange[] = [];
  let cursor = start;
  while (cursor <= end) {
    const rangeEnd = Math.min(cursor + (maxDays - 1) * dayMs, end);
    ranges.push({
      from: new Date(cursor).toISOString().slice(0, 10),
      to: new Date(rangeEnd).toISOString().slice(0, 10),
    });
    cursor = rangeEnd + dayMs;
  }
  return ranges;
}

function formatDailyTimestamp(date: string, time: "00:00:00" | "23:59:59") {
  return `${normalizeTradingDate(date).replace(/-/g, "/")} ${time}`;
}

type SsiEnvelope<T> = {
  data?: T[] | T;
  accessToken?: string;
  expiresAt?: number;
};

export type SsiSymbol = {
  symbol: string;
  companyNameVi: string;
  companyNameEn: string | null;
  exchange: string;
  sector: string | null;
  listingDate: string | null;
  source: MarketSource;
  sourceTimestamp: string | null;
};

export type SsiRateLimitInfo = {
  limit: string | null;
  remaining: string | null;
  reset: string | null;
};

export type SsiBar = {
  symbol: string;
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjustment: PriceAdjustment;
  source: MarketSource;
  sourceTimestamp: string | null;
};

export type SsiIndexSummary = {
  index: string;
  tradingDate: string;
  indexValue: number;
  indexChange: number;
  indexChangePercent: number;
  totalVolume: number;
  advancing: number;
  declining: number;
  unchanged: number;
};

function extractRows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (!value || typeof value !== "object") {
    throw new Error("SSI returned an unexpected response format (not an object).");
  }
  // SSI reports an empty range as code 204 with a message and no data field.
  if (!("data" in value) && (value as { code?: unknown }).code === 204) return [];
  if (!("data" in value)) {
    const shape = Object.entries(value)
      .map(([key, child]) => `${key}:${Array.isArray(child) ? "array" : typeof child}`)
      .join(",");
    throw new Error(`SSI returned an unexpected response format (field types: ${shape}).`);
  }
  const data = (value as SsiEnvelope<T>).data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return [data];
  throw new Error("SSI returned an empty or invalid response.");
}

function toFiniteNumber(value: unknown, field: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`SSI returned an invalid ${field} value.`);
  }
  return parsed;
}

function toVolume(value: unknown): number {
  const parsed = toFiniteNumber(value, "volume");
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("SSI returned an invalid volume value.");
  }
  return parsed;
}

function toBar(row: Record<string, unknown>, interval: BarInterval): SsiBar {
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{1,12}$/.test(symbol)) {
    throw new Error("SSI returned an invalid security symbol.");
  }
  const rawTime = String(row.tradingDate ?? "");
  const date = normalizeTradingDate(rawTime);
  const time =
    interval === "1d"
      ? date
      : (() => {
          const normalizedTime = rawTime.replace(/\//g, "-");
          const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalizedTime);
          const parsed = new Date(
            hasTimezone ? normalizedTime : `${normalizedTime}+07:00`,
          );
          if (!Number.isFinite(parsed.getTime())) {
            throw new Error("SSI returned an invalid intraday timestamp.");
          }
          return parsed.toISOString();
        })();
  const bar: SsiBar = {
    symbol,
    time,
    open: toFiniteNumber(row.open, "open"),
    high: toFiniteNumber(row.high, "high"),
    low: toFiniteNumber(row.low, "low"),
    close: toFiniteNumber(row.close, "close"),
    volume: toVolume(row.volume),
    // SSI's documented OHLC response has no adjustment field, so do not guess.
    adjustment: "unknown",
    source: "ssi_fastconnect",
    sourceTimestamp: null,
  };
  return { symbol, ...ohlcvBarSchema.parse(bar) };
}

export class SsiFastConnectClient {
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;
  private rateLimitInfo: SsiRateLimitInfo = {
    limit: null,
    remaining: null,
    reset: null,
  };

  get lastRateLimit(): SsiRateLimitInfo {
    return { ...this.rateLimitInfo };
  }

  constructor(
    apiKey = process.env.SSI_API_KEY,
    apiSecret = process.env.SSI_API_SECRET,
  ) {
    if (!apiKey || !apiSecret) {
      throw new Error(
        "SSI FastConnect is not configured. Add SSI_API_KEY and SSI_API_SECRET through workspace secrets.",
      );
    }
    this.apiKey = apiKey;
    this.apiSecret = apiSecret;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() + 30_000 < this.tokenExpiresAt) {
      return this.cachedToken;
    }

    const response = await fetch(`${SSI_BASE_URL}/api/v3/auth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: this.apiKey, apiSecret: this.apiSecret }),
    });
    if (!response.ok) {
      throw new Error(`SSI authentication failed with status ${response.status}.`);
    }
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") {
      throw new Error("SSI authentication returned an invalid response.");
    }
    const token = (body as SsiEnvelope<never>).accessToken;
    const expiresAt = (body as SsiEnvelope<never>).expiresAt;
    const parsedExpiry =
      typeof expiresAt === "number" && Number.isFinite(expiresAt)
        ? expiresAt * 1000
        : NaN;
    if (!token || !Number.isFinite(parsedExpiry)) {
      throw new Error("SSI authentication returned an invalid token response.");
    }
    this.cachedToken = token;
    this.tokenExpiresAt = parsedExpiry;
    return token;
  }

  private async get<T>(
    path: string,
    params: Record<string, string | number | undefined>,
  ): Promise<T> {
    const url = new URL(`${SSI_BASE_URL}/api/v3/data/${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const token = await this.getAccessToken();
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
    });
    this.rateLimitInfo = {
      limit: response.headers.get("x-ratelimit-limit"),
      remaining: response.headers.get("x-ratelimit-remaining"),
      reset: response.headers.get("x-ratelimit-reset"),
    };
    if (!response.ok) {
      let providerMessage = "";
      try {
        const errorBody = (await response.json()) as Record<string, unknown>;
        const message = ["msg", "message", "error", "detail", "description"]
          .map((key) => errorBody[key])
          .find((value): value is string => typeof value === "string");
        providerMessage = message ?? "";
      } catch {
        // Keep the status as the reliable diagnostic if the provider body is not JSON.
      }
      providerMessage = providerMessage
        .replaceAll(this.apiKey, "[redacted]")
        .replaceAll(this.apiSecret, "[redacted]")
        .replaceAll(token, "[redacted]")
        .slice(0, 300);
      throw new Error(
        `SSI market data request failed with status ${response.status}${providerMessage ? `: ${providerMessage}` : "."}`,
      );
    }
    return (await response.json()) as T;
  }

  async getSymbolsByBoard(board: "HOSE" | "HNX" | "UPCOM"): Promise<SsiSymbol[]> {
    const payload = await this.get<unknown>("securitiesByBoard", { board });
    const records = extractRows<Record<string, unknown>>(payload);
    let skippedNonTickers = 0;
    const symbols = records.flatMap((row) => {
      if (
        String(row.cwUnderlyingSymbol ?? "").trim() ||
        String(row.maturityDate ?? "").trim()
      ) {
        return [];
      }
      const symbol = String(row.symbol ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9._-]{0,19}$/.test(symbol)) {
        skippedNonTickers += 1;
        return [];
      }
      // securitiesByBoard also returns derivative contracts for some boards.
      if (String(row.board ?? board).trim().toUpperCase() !== board) return [];
      const rawListingDate = row.firstTradingDate;
      let listingDate: string | null = null;
      if (typeof rawListingDate === "string" && rawListingDate.trim()) {
        try {
          listingDate = normalizeTradingDate(rawListingDate);
        } catch {
          listingDate = null;
        }
      }
      return [{
        symbol,
        companyNameVi: String(row.symbolNameVi ?? symbol).trim() || symbol,
        companyNameEn:
          typeof row.symbolNameEn === "string" ? row.symbolNameEn : null,
        exchange: String(row.board ?? board).trim().toUpperCase(),
        sector: typeof row.icbName === "string" ? row.icbName : null,
        listingDate,
        source: "ssi_fastconnect" as const,
        sourceTimestamp: null,
      }];
    });
    if (skippedNonTickers > 0) {
      logger.warn(
        { board, skippedNonTickers },
        "Ignored non-ticker records from SSI securitiesByBoard",
      );
    }
    return symbols;
  }

  async getDailyOhlcv(
    symbol: string,
    from: string,
    to: string,
    pageIndex = 1,
    pageSize = 100,
  ): Promise<SsiBar[]> {
    if (!Number.isInteger(pageIndex) || pageIndex < 1) {
      throw new Error("SSI daily history page index must be a positive whole number.");
    }
    if (!Number.isInteger(pageSize) || pageSize < 1) {
      throw new Error("SSI daily history page size must be a positive whole number.");
    }

    const bars: SsiBar[] = [];
    for (const range of splitSsiDailyRange(from, to)) {
      for (let pageOffset = 0; ; pageOffset += 1) {
        if (pageOffset >= SSI_DAILY_MAX_PAGES_PER_CHUNK) {
          throw new Error("SSI daily history exceeded the expected page limit for a 360-day chunk.");
        }
        const payload = await runRateLimitedDailyRequest(() =>
          this.get<unknown>("ohlc", {
            symbol: symbol.toUpperCase(),
            from: formatDailyTimestamp(range.from, "00:00:00"),
            to: formatDailyTimestamp(range.to, "23:59:59"),
            timeFrame: "1d",
            pageIndex: pageIndex + pageOffset,
            pageSize,
          }),
        );
        const records = extractRows<Record<string, unknown>>(payload);
        bars.push(...records.map((row) => toBar(row, "1d")));
        if (records.length < pageSize) break;
      }
    }
    return [...new Map(bars.map((bar) => [bar.time, bar])).values()].sort(
      (left, right) => left.time.localeCompare(right.time),
    );
  }

  async getIntradayOhlcv(
    symbol: string,
    from: string,
    to: string,
    interval: BarInterval,
    pageIndex = 1,
    pageSize = 500,
    exchange = "HOSE",
  ): Promise<SsiBar[]> {
    if (!SUPPORTED_INTRADAY.has(interval)) {
      throw new Error("SSI does not document that intraday interval.");
    }
    const payload = await this.get<unknown>("ohlc", {
      symbol: symbol.toUpperCase(),
      from: from.replace(/-/g, "/"),
      to: to.replace(/-/g, "/"),
      timeFrame: interval,
      pageIndex,
      pageSize,
    });
    return extractRows<Record<string, unknown>>(payload)
      .map((row) => toBar(row, interval))
      .filter((bar) => validateVietnamTradingSession(new Date(bar.time), exchange));
  }

  async getIndexSummary(index: string): Promise<SsiIndexSummary> {
    const payload = await this.get<unknown>("indexSummary", { index });
    const [row] = extractRows<Record<string, unknown>>(payload);
    if (!row) throw new Error("SSI returned no index summary.");
    return {
      index,
      tradingDate: normalizeTradingDate(String(row.tradingDate ?? "")),
      indexValue: toFiniteNumber(row.indexValue, "index value"),
      indexChange: toFiniteNumber(row.indexChange, "index change"),
      indexChangePercent: toFiniteNumber(
        row.indexChangePercentage,
        "index change percentage",
      ),
      // Matched plus put-through, the same total SSI reports on the index daily bar.
      totalVolume: toVolume(row.totalTrade),
      advancing: toVolume(row.totalAdvanceStock),
      declining: toVolume(row.totalDeclineStock),
      unchanged: toVolume(row.totalNoChangeStock),
    };
  }
}
