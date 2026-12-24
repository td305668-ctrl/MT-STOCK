import app from "./app";
import { convertLegacyHoldingPricesToVnd } from "./lib/portfolio-units";
import { logger } from "./lib/logger";
import { ensureDemoHistoryIsNormalized } from "./lib/market-data/provider";
import { bootstrapSsiSymbolCatalogIfEmpty } from "./lib/market-data/symbol-catalog";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start(): Promise<void> {
  // Deliberately fatal: serving unconverted prices would show wrong profit and loss.
  const convertedHoldings = await convertLegacyHoldingPricesToVnd();
  if (convertedHoldings) {
    logger.info({ convertedHoldings }, "Converted portfolio prices to VND per share");
  }
  await ensureDemoHistoryIsNormalized();
  try {
    await bootstrapSsiSymbolCatalogIfEmpty();
  } catch (err) {
    logger.error(
      { err },
      "SSI symbol catalog bootstrap failed; server will continue",
    );
  }
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port }, "Server listening");
  });
}

void start().catch((err: unknown) => {
  logger.error({ err }, "API startup failed");
  process.exit(1);
});
