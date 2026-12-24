import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const marketSymbolsTable = pgTable("market_symbols", {
  symbol: text("symbol").primaryKey(),
  companyNameVi: text("company_name_vi").notNull(),
  companyNameEn: text("company_name_en"),
  exchange: text("exchange").notNull(),
  sector: text("sector"),
  listingDate: date("listing_date", { mode: "string" }),
  source: text("source").notNull(),
  sourceTimestamp: timestamp("source_timestamp", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertMarketSymbolSchema = createInsertSchema(marketSymbolsTable).omit({
  createdAt: true,
  updatedAt: true,
});
export type InsertMarketSymbol = z.infer<typeof insertMarketSymbolSchema>;
export type MarketSymbol = typeof marketSymbolsTable.$inferSelect;

export const dailyOhlcvTable = pgTable(
  "market_daily_ohlcv",
  {
    symbol: text("symbol")
      .notNull()
      .references(() => marketSymbolsTable.symbol, { onDelete: "cascade" }),
    tradingDate: date("trading_date", { mode: "string" }).notNull(),
    open: numeric("open", { precision: 20, scale: 6, mode: "number" }).notNull(),
    high: numeric("high", { precision: 20, scale: 6, mode: "number" }).notNull(),
    low: numeric("low", { precision: 20, scale: 6, mode: "number" }).notNull(),
    close: numeric("close", { precision: 20, scale: 6, mode: "number" }).notNull(),
    volume: numeric("volume", { precision: 24, scale: 0, mode: "number" }).notNull(),
    adjustment: text("adjustment").notNull().default("unknown"),
    source: text("source").notNull(),
    sourceTimestamp: timestamp("source_timestamp", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.symbol, table.tradingDate, table.adjustment, table.source] }),
    index("market_daily_ohlcv_date_idx").on(table.tradingDate),
    check(
      "market_daily_ohlcv_prices_positive",
      sql`${table.open} > 0 AND ${table.high} > 0 AND ${table.low} > 0 AND ${table.close} > 0`,
    ),
    check(
      "market_daily_ohlcv_price_range",
      sql`${table.high} >= GREATEST(${table.open}, ${table.close}) AND ${table.low} <= LEAST(${table.open}, ${table.close}) AND ${table.high} >= ${table.low}`,
    ),
    check("market_daily_ohlcv_volume_nonnegative", sql`${table.volume} >= 0`),
    check(
      "market_daily_ohlcv_adjustment_valid",
      sql`${table.adjustment} IN ('raw', 'adjusted', 'unknown')`,
    ),
  ],
);

export const insertDailyOhlcvSchema = createInsertSchema(dailyOhlcvTable).omit({
  receivedAt: true,
});
export type InsertDailyOhlcv = z.infer<typeof insertDailyOhlcvSchema>;
export type DailyOhlcv = typeof dailyOhlcvTable.$inferSelect;

export const intradayOhlcvTable = pgTable(
  "market_intraday_ohlcv",
  {
    symbol: text("symbol")
      .notNull()
      .references(() => marketSymbolsTable.symbol, { onDelete: "cascade" }),
    interval: text("interval").notNull(),
    barAt: timestamp("bar_at", { withTimezone: true }).notNull(),
    open: numeric("open", { precision: 20, scale: 6, mode: "number" }).notNull(),
    high: numeric("high", { precision: 20, scale: 6, mode: "number" }).notNull(),
    low: numeric("low", { precision: 20, scale: 6, mode: "number" }).notNull(),
    close: numeric("close", { precision: 20, scale: 6, mode: "number" }).notNull(),
    volume: numeric("volume", { precision: 24, scale: 0, mode: "number" }).notNull(),
    adjustment: text("adjustment").notNull().default("unknown"),
    source: text("source").notNull(),
    sourceTimestamp: timestamp("source_timestamp", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.symbol, table.interval, table.barAt, table.adjustment, table.source],
    }),
    check(
      "market_intraday_interval_valid",
      sql`${table.interval} IN ('1m', '3m', '5m', '15m', '30m', '1h')`,
    ),
    check(
      "market_intraday_ohlcv_prices_positive",
      sql`${table.open} > 0 AND ${table.high} > 0 AND ${table.low} > 0 AND ${table.close} > 0`,
    ),
    check(
      "market_intraday_ohlcv_price_range",
      sql`${table.high} >= GREATEST(${table.open}, ${table.close}) AND ${table.low} <= LEAST(${table.open}, ${table.close}) AND ${table.high} >= ${table.low}`,
    ),
    check("market_intraday_ohlcv_volume_nonnegative", sql`${table.volume} >= 0`),
    check(
      "market_intraday_adjustment_valid",
      sql`${table.adjustment} IN ('raw', 'adjusted', 'unknown')`,
    ),
  ],
);

export const insertIntradayOhlcvSchema = createInsertSchema(intradayOhlcvTable).omit({
  receivedAt: true,
});
export type InsertIntradayOhlcv = z.infer<typeof insertIntradayOhlcvSchema>;
export type IntradayOhlcv = typeof intradayOhlcvTable.$inferSelect;

export const marketIndicesTable = pgTable("market_indices", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  exchange: text("exchange").notNull(),
  source: text("source").notNull(),
  sourceTimestamp: timestamp("source_timestamp", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertMarketIndexSchema = createInsertSchema(marketIndicesTable).omit({
  updatedAt: true,
});
export type InsertMarketIndex = z.infer<typeof insertMarketIndexSchema>;
export type MarketIndex = typeof marketIndicesTable.$inferSelect;

export const dailyIndexBarsTable = pgTable(
  "market_index_daily_ohlcv",
  {
    indexCode: text("index_code")
      .notNull()
      .references(() => marketIndicesTable.code, { onDelete: "cascade" }),
    tradingDate: date("trading_date", { mode: "string" }).notNull(),
    open: numeric("open", { precision: 20, scale: 6, mode: "number" }).notNull(),
    high: numeric("high", { precision: 20, scale: 6, mode: "number" }).notNull(),
    low: numeric("low", { precision: 20, scale: 6, mode: "number" }).notNull(),
    close: numeric("close", { precision: 20, scale: 6, mode: "number" }).notNull(),
    volume: numeric("volume", { precision: 24, scale: 0, mode: "number" }),
    source: text("source").notNull(),
    sourceTimestamp: timestamp("source_timestamp", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.indexCode, table.tradingDate, table.source] }),
    index("market_index_daily_date_idx").on(table.tradingDate),
    check(
      "market_index_daily_ohlcv_prices_positive",
      sql`${table.open} > 0 AND ${table.high} > 0 AND ${table.low} > 0 AND ${table.close} > 0`,
    ),
    check(
      "market_index_daily_ohlcv_price_range",
      sql`${table.high} >= GREATEST(${table.open}, ${table.close}) AND ${table.low} <= LEAST(${table.open}, ${table.close}) AND ${table.high} >= ${table.low}`,
    ),
    check(
      "market_index_daily_volume_nonnegative",
      sql`${table.volume} IS NULL OR ${table.volume} >= 0`,
    ),
  ],
);

export const marketDataSyncsTable = pgTable("market_data_syncs", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  dataset: text("dataset").notNull(),
  status: text("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  sourceTimestamp: timestamp("source_timestamp", { withTimezone: true }),
  recordsFetched: integer("records_fetched").notNull().default(0),
  errorSummary: text("error_summary"),
});

export const insertMarketDataSyncSchema = createInsertSchema(marketDataSyncsTable).omit({
  id: true,
  startedAt: true,
});
export type InsertMarketDataSync = z.infer<typeof insertMarketDataSyncSchema>;
export type MarketDataSync = typeof marketDataSyncsTable.$inferSelect;
