import { logger } from "../lib/logger";
import { syncSsiSymbolCatalog } from "../lib/market-data/symbol-catalog";

try {
  const result = await syncSsiSymbolCatalog();
  logger.info(
    {
      recordsFetched: result.recordsFetched,
      boardCounts: result.boardCounts,
      rateLimits: result.rateLimits,
    },
    "SSI listed securities sync completed",
  );
} catch (error) {
  logger.error(
    {
      error: error instanceof Error ? error.message : "Unknown SSI sync error.",
    },
    "SSI listed securities sync failed",
  );
  process.exitCode = 1;
}
