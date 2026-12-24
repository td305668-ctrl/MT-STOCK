import { eq, sql } from "drizzle-orm";
import { db, portfolioHoldingsTable } from "@workspace/db";

/**
 * Converts holdings saved in thousand VND to VND per share. The unit marker is
 * flipped in the same UPDATE, so repeated or concurrent runs cannot convert twice.
 */
export async function convertLegacyHoldingPricesToVnd(): Promise<number> {
  const converted = await db
    .update(portfolioHoldingsTable)
    .set({
      purchasePrice: sql`${portfolioHoldingsTable.purchasePrice} * 1000`,
      priceUnit: "vnd",
    })
    .where(eq(portfolioHoldingsTable.priceUnit, "thousand_vnd"))
    .returning({ id: portfolioHoldingsTable.id });
  return converted.length;
}
