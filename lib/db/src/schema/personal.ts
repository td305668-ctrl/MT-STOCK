import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { marketSymbolsTable } from "./market-data";

export const watchlistsTable = pgTable(
  "user_watchlists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_watchlists_user_name_uq").on(table.userId, table.name),
    index("user_watchlists_user_idx").on(table.userId),
  ],
);

export const watchlistItemsTable = pgTable(
  "user_watchlist_items",
  {
    id: serial("id").primaryKey(),
    watchlistId: uuid("watchlist_id")
      .notNull()
      .references(() => watchlistsTable.id, { onDelete: "cascade" }),
    symbol: text("symbol")
      .notNull()
      .references(() => marketSymbolsTable.symbol, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_watchlist_items_list_symbol_uq").on(table.watchlistId, table.symbol),
    index("user_watchlist_items_symbol_idx").on(table.symbol),
  ],
);

export const insertWatchlistSchema = createInsertSchema(watchlistsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertWatchlist = z.infer<typeof insertWatchlistSchema>;
export type Watchlist = typeof watchlistsTable.$inferSelect;

export const portfoliosTable = pgTable(
  "user_portfolios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_portfolios_user_name_uq").on(table.userId, table.name),
    index("user_portfolios_user_idx").on(table.userId),
  ],
);

export const portfolioHoldingsTable = pgTable(
  "user_portfolio_holdings",
  {
    id: serial("id").primaryKey(),
    portfolioId: uuid("portfolio_id")
      .notNull()
      .references(() => portfoliosTable.id, { onDelete: "cascade" }),
    symbol: text("symbol")
      .notNull()
      .references(() => marketSymbolsTable.symbol, { onDelete: "restrict" }),
    purchasePrice: numeric("purchase_price", { precision: 20, scale: 6, mode: "number" }).notNull(),
    // purchasePrice is VND per share. The default marks rows written by older code,
    // which used thousand VND, so they are converted exactly once at API startup.
    priceUnit: text("price_unit").notNull().default("thousand_vnd"),
    quantity: numeric("quantity", { precision: 24, scale: 0, mode: "number" }).notNull(),
    acquiredOn: date("acquired_on", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_portfolio_holdings_portfolio_symbol_uq").on(
      table.portfolioId,
      table.symbol,
    ),
    check("user_portfolio_holdings_price_positive", sql`${table.purchasePrice} > 0`),
    check("user_portfolio_holdings_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

export const insertPortfolioSchema = createInsertSchema(portfoliosTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPortfolio = z.infer<typeof insertPortfolioSchema>;
export type Portfolio = typeof portfoliosTable.$inferSelect;

export const insertPortfolioHoldingSchema = createInsertSchema(portfolioHoldingsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPortfolioHolding = z.infer<typeof insertPortfolioHoldingSchema>;
export type PortfolioHolding = typeof portfolioHoldingsTable.$inferSelect;
