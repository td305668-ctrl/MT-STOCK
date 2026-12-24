import { count, eq, sql } from "drizzle-orm";
import {
  db,
  marketDataSyncsTable,
  marketSymbolsTable,
} from "@workspace/db";
import { logger } from "../logger";
import {
  SsiFastConnectClient,
  type SsiSymbol,
} from "./ssi-fastconnect";
import { getConfiguredMarketSource } from "./provider";

const BOARDS = ["HOSE", "HNX", "UPCOM"] as const;
const UPSERT_BATCH_SIZE = 500;

export type SsiSymbolSyncResult = {
  runId: string;
  recordsFetched: number;
  boardCounts: Record<(typeof BOARDS)[number], number>;
  rateLimits: Record<
    (typeof BOARDS)[number],
    { limit: string | null; remaining: string | null; reset: string | null }
  >;
};

function toMarketSymbol(row: SsiSymbol) {
  return {
    symbol: row.symbol,
    companyNameVi: row.companyNameVi,
    companyNameEn: row.companyNameEn,
    exchange: row.exchange,
    sector: row.sector,
    listingDate: row.listingDate,
    source: "ssi_fastconnect",
    sourceTimestamp: null,
  } as const;
}

function toErrorSummary(error: unknown): string {
  const message =
    error instanceof Error ? error.message : "Unknown SSI symbol sync failure.";
  return message.replace(/\s+/g, " ").slice(0, 300);
}

export async function syncSsiSymbolCatalog(
  client = new SsiFastConnectClient(),
): Promise<SsiSymbolSyncResult> {
  const [syncRun] = await db
    .insert(marketDataSyncsTable)
    .values({
      provider: "ssi_fastconnect",
      dataset: "symbols:HOSE,HNX,UPCOM",
      status: "running",
    })
    .returning({ id: marketDataSyncsTable.id });

  if (!syncRun) throw new Error("Could not create SSI symbol sync record.");

  try {
    const boardCounts: SsiSymbolSyncResult["boardCounts"] = {
      HOSE: 0,
      HNX: 0,
      UPCOM: 0,
    };
    const rateLimits: SsiSymbolSyncResult["rateLimits"] = {
      HOSE: { limit: null, remaining: null, reset: null },
      HNX: { limit: null, remaining: null, reset: null },
      UPCOM: { limit: null, remaining: null, reset: null },
    };
    const allSymbols: SsiSymbol[] = [];

    for (const board of BOARDS) {
      const rows = await client.getSymbolsByBoard(board);
      boardCounts[board] = rows.length;
      rateLimits[board] = client.lastRateLimit;
      allSymbols.push(...rows);
    }

    const uniqueSymbols = [
      ...new Map(allSymbols.map((row) => [row.symbol, row])).values(),
    ];
    if (uniqueSymbols.length === 0) {
      throw new Error("SSI returned no listed securities for HOSE, HNX, or UPCOM.");
    }

    const records = uniqueSymbols.map(toMarketSymbol);
    await db.transaction(async (tx) => {
      for (let offset = 0; offset < records.length; offset += UPSERT_BATCH_SIZE) {
        const batch = records.slice(offset, offset + UPSERT_BATCH_SIZE);
        await tx
          .insert(marketSymbolsTable)
          .values(batch)
          .onConflictDoUpdate({
            target: marketSymbolsTable.symbol,
            set: {
              companyNameVi: sql`excluded.company_name_vi`,
              companyNameEn: sql`excluded.company_name_en`,
              exchange: sql`excluded.exchange`,
              sector: sql`excluded.sector`,
              listingDate: sql`excluded.listing_date`,
              source: sql`excluded.source`,
              sourceTimestamp: sql`excluded.source_timestamp`,
              updatedAt: new Date(),
            },
          });
      }

      await tx
        .update(marketDataSyncsTable)
        .set({
          status: "succeeded",
          finishedAt: new Date(),
          recordsFetched: uniqueSymbols.length,
          errorSummary: null,
        })
        .where(eq(marketDataSyncsTable.id, syncRun.id));
    });

    const result = {
      runId: syncRun.id,
      recordsFetched: uniqueSymbols.length,
      boardCounts,
      rateLimits,
    };
    logger.info(
      { runId: result.runId, recordsFetched: result.recordsFetched, boardCounts, rateLimits },
      "Synchronized SSI listed securities",
    );
    return result;
  } catch (error) {
    await db
      .update(marketDataSyncsTable)
      .set({
        status: "failed",
        finishedAt: new Date(),
        errorSummary: toErrorSummary(error),
      })
      .where(eq(marketDataSyncsTable.id, syncRun.id));
    throw error;
  }
}

export async function bootstrapSsiSymbolCatalogIfEmpty(): Promise<void> {
  if (getConfiguredMarketSource() !== "ssi_fastconnect") return;

  const [result] = await db
    .select({ value: count() })
    .from(marketSymbolsTable)
    .where(eq(marketSymbolsTable.source, "ssi_fastconnect"));
  if ((result?.value ?? 0) > 0) return;

  await syncSsiSymbolCatalog();
}
