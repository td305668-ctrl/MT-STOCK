import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const companyProfilesTable = pgTable(
  "company_profiles",
  {
    symbol: text("symbol").primaryKey(),
    companyName: text("company_name"),
    shortName: text("short_name"),
    exchange: text("exchange"),
    industry: text("industry"),
    subIndustry: text("sub_industry"),
    charterCapital: numeric("charter_capital", {
      precision: 30,
      scale: 0,
      mode: "number",
    }),
    listedShares: numeric("listed_shares", {
      precision: 30,
      scale: 0,
      mode: "number",
    }),
    website: text("website"),
    description: text("description"),
    source: text("source").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("company_profiles_updated_at_idx").on(table.updatedAt)],
);

export const insertCompanyProfileSchema = createInsertSchema(
  companyProfilesTable,
).omit({ updatedAt: true });
export type InsertCompanyProfile = z.infer<typeof insertCompanyProfileSchema>;
export type CompanyProfile = typeof companyProfilesTable.$inferSelect;

export const companyFinancialsTable = pgTable(
  "company_financials",
  {
    id: serial("id").primaryKey(),
    symbol: text("symbol").notNull(),
    period: text("period").notNull(),
    periodType: text("period_type").$type<"quarter" | "year">().notNull(),
    revenue: numeric("revenue", { precision: 30, scale: 0, mode: "number" }),
    netProfit: numeric("net_profit", { precision: 30, scale: 0, mode: "number" }),
    totalAssets: numeric("total_assets", { precision: 30, scale: 0, mode: "number" }),
    totalEquity: numeric("total_equity", { precision: 30, scale: 0, mode: "number" }),
    totalDebt: numeric("total_debt", { precision: 30, scale: 0, mode: "number" }),
    cfo: numeric("cfo", { precision: 30, scale: 0, mode: "number" }),
    cfi: numeric("cfi", { precision: 30, scale: 0, mode: "number" }),
    cff: numeric("cff", { precision: 30, scale: 0, mode: "number" }),
    eps: numeric("eps", { precision: 20, scale: 6, mode: "number" }),
    pe: numeric("pe", { precision: 20, scale: 6, mode: "number" }),
    pb: numeric("pb", { precision: 20, scale: 6, mode: "number" }),
    roe: numeric("roe", { precision: 20, scale: 6, mode: "number" }),
    roa: numeric("roa", { precision: 20, scale: 6, mode: "number" }),
    source: text("source").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("company_financials_symbol_period_type_unique").on(
      table.symbol,
      table.period,
      table.periodType,
    ),
    index("company_financials_symbol_updated_at_idx").on(
      table.symbol,
      table.updatedAt,
    ),
    check(
      "company_financials_period_type_valid",
      sql`${table.periodType} IN ('quarter', 'year')`,
    ),
  ],
);

export const insertCompanyFinancialSchema = createInsertSchema(
  companyFinancialsTable,
).omit({ id: true, updatedAt: true });
export type InsertCompanyFinancial = z.infer<typeof insertCompanyFinancialSchema>;
export type CompanyFinancial = typeof companyFinancialsTable.$inferSelect;
