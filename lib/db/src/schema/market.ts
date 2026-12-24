import { boolean, integer, jsonb, pgTable, real, text } from "drizzle-orm/pg-core";

export type DemoCandle = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export const marketQuotesTable = pgTable("demo_market_quotes", {
  symbol: text("symbol").primaryKey(),
  companyName: text("company_name").notNull(),
  exchange: text("exchange").notNull(),
  sector: text("sector").notNull(),
  price: real("price").notNull(),
  change: real("change").notNull(),
  changePercent: real("change_percent").notNull(),
  volume: integer("volume").notNull(),
  marketCapBillion: real("market_cap_billion").notNull(),
  peRatio: real("pe_ratio").notNull(),
  eps: real("eps").notNull(),
  revenueBillion: real("revenue_billion").notNull(),
  profitMargin: real("profit_margin").notNull(),
  candles: jsonb("candles").$type<DemoCandle[]>().notNull(),
  isDemo: boolean("is_demo").notNull().default(true),
});

export const marketDashboardTable = pgTable("demo_market_dashboard", {
  id: integer("id").primaryKey(),
  dataMode: text("data_mode").notNull().default("demo"),
  asOf: text("as_of").notNull(),
  indexValue: real("index_value").notNull(),
  indexChange: real("index_change").notNull(),
  indexChangePercent: real("index_change_percent").notNull(),
  totalVolumeMillion: real("total_volume_million").notNull(),
  advancing: integer("advancing").notNull(),
  declining: integer("declining").notNull(),
  unchanged: integer("unchanged").notNull(),
  watchlistSymbols: jsonb("watchlist_symbols").$type<string[]>().notNull(),
  alerts: jsonb("alerts").$type<string[]>().notNull(),
  recentReports: jsonb("recent_reports").$type<string[]>().notNull(),
});
