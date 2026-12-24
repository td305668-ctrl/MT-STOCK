import { logger } from "../logger";
import { SsiFastConnectClient, type SsiBar } from "./ssi-fastconnect";

export type LatestClose = { price: number; date: string };

const LOOKBACK_DAYS = 30;
const CACHE_MS = 5 * 60_000;
const FAILURE_CACHE_MS = 30_000;
const REQUEST_GAP_MS = 100;
// All three boards have finished their sessions by 15:00 Vietnam time.
const CLOSE_PUBLISHED_AFTER = "15:15";

const cache = new Map<string, { expires: number; value: Promise<LatestClose | null> }>();
let client: SsiFastConnectClient | null = null;
let queue: Promise<unknown> = Promise.resolve();

function vietnamIso(now: Date): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString();
}

/** Today's daily bar is still forming before the market closes, so it is skipped. */
export function completedDailyBars<T extends { time: string }>(bars: T[], now = new Date()): T[] {
  const local = vietnamIso(now);
  const today = local.slice(0, 10);
  const closed = local.slice(11, 16) >= CLOSE_PUBLISHED_AFTER;
  return bars.filter((bar) => bar.time < today || (closed && bar.time === today));
}

export function pickLatestClose(
  bars: Pick<SsiBar, "time" | "close">[],
  now = new Date(),
): LatestClose | null {
  const latest = completedDailyBars(bars, now)
    .sort((left, right) => left.time.localeCompare(right.time))
    .at(-1);
  return latest ? { price: latest.close, date: latest.time } : null;
}

async function fetchLatestClose(symbol: string): Promise<LatestClose | null> {
  client ??= new SsiFastConnectClient();
  const now = new Date();
  const to = vietnamIso(now).slice(0, 10);
  const from = vietnamIso(new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000)).slice(0, 10);
  try {
    return pickLatestClose(await client.getDailyOhlcv(symbol, from, to), now);
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("status 429"))) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    return pickLatestClose(await client.getDailyOhlcv(symbol, from, to), now);
  }
}

/** Cached and spaced out so a long list stays within SSI's request limit. */
export function getLatestClose(symbol: string): Promise<LatestClose | null> {
  const cached = cache.get(symbol);
  if (cached && cached.expires > Date.now()) return cached.value;

  const entry = { expires: Date.now() + CACHE_MS, value: Promise.resolve<LatestClose | null>(null) };
  const turn = queue.then(() => new Promise((resolve) => setTimeout(resolve, REQUEST_GAP_MS)));
  queue = turn;
  entry.value = turn
    .then(() => fetchLatestClose(symbol))
    .catch((error: unknown) => {
      entry.expires = Date.now() + FAILURE_CACHE_MS;
      logger.warn(
        { symbol, error: error instanceof Error ? error.message : "Unknown error" },
        "Could not load the latest SSI close",
      );
      return null;
    });
  cache.set(symbol, entry);
  return entry.value;
}
