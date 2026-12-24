import { and, asc, eq } from "drizzle-orm";
import {
  db,
  marketQuotesTable,
  marketSymbolsTable,
  portfolioHoldingsTable,
  portfoliosTable,
  watchlistItemsTable,
  watchlistsTable,
} from "@workspace/db";
import { getConfiguredMarketSource } from "./market-data/provider";
import { getLatestClose } from "./market-data/latest-close";

const DEFAULT_WATCHLIST = "Danh sách theo dõi";
const DEFAULT_PORTFOLIO = "Danh mục mặc định";

type DemoQuote = typeof marketQuotesTable.$inferSelect;

async function getDemoQuote(symbol: string): Promise<DemoQuote | undefined> {
  const [quote] = await db
    .select()
    .from(marketQuotesTable)
    .where(
      and(
        eq(marketQuotesTable.symbol, symbol.toUpperCase()),
        eq(marketQuotesTable.isDemo, true),
      ),
    );
  return quote;
}

async function ensureDefaultWatchlist(userId: string) {
  const [existing] = await db
    .select()
    .from(watchlistsTable)
    .where(
      and(
        eq(watchlistsTable.userId, userId),
        eq(watchlistsTable.name, DEFAULT_WATCHLIST),
      ),
    );
  if (existing) return existing;

  const [created] = await db
    .insert(watchlistsTable)
    .values({ userId, name: DEFAULT_WATCHLIST })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [raced] = await db
    .select()
    .from(watchlistsTable)
    .where(
      and(
        eq(watchlistsTable.userId, userId),
        eq(watchlistsTable.name, DEFAULT_WATCHLIST),
      ),
    );
  if (!raced) throw new Error("Could not create the user's watchlist.");
  return raced;
}

async function ensureDefaultPortfolio(userId: string) {
  const [existing] = await db
    .select()
    .from(portfoliosTable)
    .where(
      and(
        eq(portfoliosTable.userId, userId),
        eq(portfoliosTable.name, DEFAULT_PORTFOLIO),
      ),
    );
  if (existing) return existing;

  const [created] = await db
    .insert(portfoliosTable)
    .values({ userId, name: DEFAULT_PORTFOLIO })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [raced] = await db
    .select()
    .from(portfoliosTable)
    .where(
      and(
        eq(portfoliosTable.userId, userId),
        eq(portfoliosTable.name, DEFAULT_PORTFOLIO),
      ),
    );
  if (!raced) throw new Error("Could not create the user's portfolio.");
  return raced;
}

async function ensureDemoSymbol(quote: DemoQuote): Promise<void> {
  await db
    .insert(marketSymbolsTable)
    .values({
      symbol: quote.symbol,
      companyNameVi: quote.companyName,
      exchange: quote.exchange,
      sector: quote.sector,
      source: "demo",
    })
    .onConflictDoNothing();
}

function quoteFields(quote: DemoQuote) {
  return {
    symbol: quote.symbol,
    companyName: quote.companyName,
    exchange: quote.exchange,
    sector: quote.sector,
    price: quote.price,
    change: quote.change,
    changePercent: quote.changePercent,
    volume: quote.volume,
    source: "demo" as const,
    sourceTimestamp: null,
    priceDate: null,
  };
}

export async function getUserWatchlist(userId: string) {
  const list = await ensureDefaultWatchlist(userId);
  if (getConfiguredMarketSource() === "ssi_fastconnect") {
    const items = await db
      .select({
        symbol: watchlistItemsTable.symbol,
        addedAt: watchlistItemsTable.addedAt,
        symbolInfo: {
          companyNameVi: marketSymbolsTable.companyNameVi,
          exchange: marketSymbolsTable.exchange,
          sector: marketSymbolsTable.sector,
        },
      })
      .from(watchlistItemsTable)
      .leftJoin(
        marketSymbolsTable,
        and(
          eq(watchlistItemsTable.symbol, marketSymbolsTable.symbol),
          eq(marketSymbolsTable.source, "ssi_fastconnect"),
        ),
      )
      .where(eq(watchlistItemsTable.watchlistId, list.id))
      .orderBy(asc(watchlistItemsTable.addedAt));
    return {
      id: list.id,
      name: list.name,
      items: await Promise.all(items.map(async ({ symbol, addedAt, symbolInfo }) => {
        const close = await getLatestClose(symbol);
        return {
        symbol,
        companyName: symbolInfo?.companyNameVi ?? symbol,
        exchange: symbolInfo?.exchange ?? "",
        sector: symbolInfo?.sector ?? "",
        price: close?.price ?? null,
        priceDate: close?.date ?? null,
        change: null,
        changePercent: null,
        volume: null,
        source: "ssi_fastconnect" as const,
        sourceTimestamp: null,
        addedAt,
        };
      })),
    };
  }

  const items = await db
    .select({
      symbol: watchlistItemsTable.symbol,
      addedAt: watchlistItemsTable.addedAt,
      quote: marketQuotesTable,
    })
    .from(watchlistItemsTable)
    .innerJoin(
      marketQuotesTable,
      eq(watchlistItemsTable.symbol, marketQuotesTable.symbol),
    )
    .where(
      and(
        eq(watchlistItemsTable.watchlistId, list.id),
        eq(marketQuotesTable.isDemo, true),
      ),
    )
    .orderBy(asc(watchlistItemsTable.addedAt));

  return {
    id: list.id,
    name: list.name,
    items: items.map(({ quote, addedAt }) => ({
      ...quoteFields(quote),
      addedAt,
    })),
  };
}

export async function addUserWatchlistItem(userId: string, symbol: string) {
  const normalized = symbol.trim().toUpperCase();
  if (getConfiguredMarketSource() === "ssi_fastconnect") {
    const [listedSymbol] = await db
      .select({ symbol: marketSymbolsTable.symbol })
      .from(marketSymbolsTable)
      .where(
        and(
          eq(marketSymbolsTable.symbol, normalized),
          eq(marketSymbolsTable.source, "ssi_fastconnect"),
        ),
      );
    if (!listedSymbol) return null;

    const list = await ensureDefaultWatchlist(userId);
    await db
      .insert(watchlistItemsTable)
      .values({ watchlistId: list.id, symbol: normalized })
      .onConflictDoNothing();
    return getUserWatchlist(userId);
  }

  const quote = await getDemoQuote(normalized);
  if (!quote) return null;

  await ensureDemoSymbol(quote);
  const list = await ensureDefaultWatchlist(userId);
  await db
    .insert(watchlistItemsTable)
    .values({ watchlistId: list.id, symbol: normalized })
    .onConflictDoNothing();
  return getUserWatchlist(userId);
}

export async function removeUserWatchlistItem(userId: string, symbol: string) {
  const list = await ensureDefaultWatchlist(userId);
  await db
    .delete(watchlistItemsTable)
    .where(
      and(
        eq(watchlistItemsTable.watchlistId, list.id),
        eq(watchlistItemsTable.symbol, symbol.trim().toUpperCase()),
      ),
    );
  return getUserWatchlist(userId);
}

export async function getUserPortfolio(userId: string) {
  const portfolio = await ensureDefaultPortfolio(userId);
  if (getConfiguredMarketSource() === "ssi_fastconnect") {
    const rows = await db
      .select({
        symbol: portfolioHoldingsTable.symbol,
        purchasePrice: portfolioHoldingsTable.purchasePrice,
        quantity: portfolioHoldingsTable.quantity,
        acquiredOn: portfolioHoldingsTable.acquiredOn,
        updatedAt: portfolioHoldingsTable.updatedAt,
        companyName: marketSymbolsTable.companyNameVi,
      })
      .from(portfolioHoldingsTable)
      .leftJoin(
        marketSymbolsTable,
        and(
          eq(portfolioHoldingsTable.symbol, marketSymbolsTable.symbol),
          eq(marketSymbolsTable.source, "ssi_fastconnect"),
        ),
      )
      .where(eq(portfolioHoldingsTable.portfolioId, portfolio.id))
      .orderBy(asc(portfolioHoldingsTable.symbol));
    return {
      id: portfolio.id,
      name: portfolio.name,
      holdings: await Promise.all(rows.map(async (row) => {
        const close = await getLatestClose(row.symbol);
        return {
          ...row,
          companyName: row.companyName ?? row.symbol,
          currentPrice: close?.price ?? null,
          priceDate: close?.date ?? null,
        };
      })),
    };
  }

  const rows = await db
    .select({
      symbol: portfolioHoldingsTable.symbol,
      purchasePrice: portfolioHoldingsTable.purchasePrice,
      quantity: portfolioHoldingsTable.quantity,
      acquiredOn: portfolioHoldingsTable.acquiredOn,
      updatedAt: portfolioHoldingsTable.updatedAt,
      companyName: marketQuotesTable.companyName,
      demoPrice: marketQuotesTable.price,
    })
    .from(portfolioHoldingsTable)
    .leftJoin(
      marketQuotesTable,
      and(
        eq(portfolioHoldingsTable.symbol, marketQuotesTable.symbol),
        eq(marketQuotesTable.isDemo, true),
      ),
    )
    .where(eq(portfolioHoldingsTable.portfolioId, portfolio.id))
    .orderBy(asc(portfolioHoldingsTable.symbol));

  return {
    id: portfolio.id,
    name: portfolio.name,
    holdings: rows.map((row) => ({
      symbol: row.symbol,
      companyName: row.companyName ?? row.symbol,
      purchasePrice: row.purchasePrice,
      quantity: row.quantity,
      acquiredOn: row.acquiredOn,
      updatedAt: row.updatedAt,
      // Sample quotes are stored in thousand VND.
      currentPrice: row.demoPrice == null ? null : row.demoPrice * 1000,
      priceDate: null,
    })),
  };
}

export async function saveUserPortfolioHolding(
  userId: string,
  symbol: string,
  input: {
    purchasePrice: number;
    quantity: number;
    acquiredOn: string | null;
  },
) {
  const normalized = symbol.trim().toUpperCase();
  if (getConfiguredMarketSource() === "demo") {
    const quote = await getDemoQuote(normalized);
    if (!quote) return null;
    await ensureDemoSymbol(quote);
  } else {
    const [listedSymbol] = await db
      .select({ symbol: marketSymbolsTable.symbol })
      .from(marketSymbolsTable)
      .where(
        and(
          eq(marketSymbolsTable.symbol, normalized),
          eq(marketSymbolsTable.source, "ssi_fastconnect"),
        ),
      );
    if (!listedSymbol) return null;
  }

  const portfolio = await ensureDefaultPortfolio(userId);
  await db
    .insert(portfolioHoldingsTable)
    .values({
      portfolioId: portfolio.id,
      symbol: normalized,
      purchasePrice: input.purchasePrice,
      priceUnit: "vnd",
      quantity: input.quantity,
      acquiredOn: input.acquiredOn,
    })
    .onConflictDoUpdate({
      target: [portfolioHoldingsTable.portfolioId, portfolioHoldingsTable.symbol],
      set: {
        purchasePrice: input.purchasePrice,
        priceUnit: "vnd",
        quantity: input.quantity,
        acquiredOn: input.acquiredOn,
        updatedAt: new Date(),
      },
    });
  return getUserPortfolio(userId);
}

export async function removeUserPortfolioHolding(userId: string, symbol: string) {
  const portfolio = await ensureDefaultPortfolio(userId);
  await db
    .delete(portfolioHoldingsTable)
    .where(
      and(
        eq(portfolioHoldingsTable.portfolioId, portfolio.id),
        eq(portfolioHoldingsTable.symbol, symbol.trim().toUpperCase()),
      ),
    );
  return getUserPortfolio(userId);
}
