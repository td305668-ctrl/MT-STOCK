import { and, desc, eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  companyFinancialsTable,
  companyProfilesTable,
  db,
  type CompanyFinancial,
  type CompanyProfile,
} from "@workspace/db";
import {
  fetchPublicCompanyProfile,
  fetchPublicFinancials,
} from "./kbsec-public";
import {
  CAFEF_FUNDAMENTALS_SOURCE,
  fetchCafeFFinancials,
  type SecondaryFinancialPeriod,
} from "./cafef-public";

const PROFILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FINANCIALS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PERIOD_TYPES = ["quarter", "year"] as const;

export type CompanyFundamentalsResponse = {
  symbol: string;
  profile: CompanyProfile | null;
  financials: CompanyFinancial[];
  messages: string[];
};

function isFresh(updatedAt: Date | string | null | undefined, ttl: number) {
  if (!updatedAt) return false;
  const timestamp = new Date(updatedAt).getTime();
  return Number.isFinite(timestamp) && Date.now() - timestamp <= ttl;
}

async function readCachedCompanyData(symbol: string) {
  const [profileRows, financials] = await Promise.all([
    db
      .select()
      .from(companyProfilesTable)
      .where(eq(companyProfilesTable.symbol, symbol))
      .limit(1),
    db
      .select()
      .from(companyFinancialsTable)
      .where(eq(companyFinancialsTable.symbol, symbol))
      .orderBy(desc(companyFinancialsTable.period), desc(companyFinancialsTable.updatedAt)),
  ]);
  return { profile: profileRows[0] ?? null, financials };
}

async function saveProfile(
  profile: NonNullable<Awaited<ReturnType<typeof fetchPublicCompanyProfile>>>,
) {
  const updatedAt = new Date();
  await db
    .insert(companyProfilesTable)
    .values({ ...profile, updatedAt })
    .onConflictDoUpdate({
      target: companyProfilesTable.symbol,
      set: {
        companyName: profile.companyName,
        shortName: profile.shortName,
        exchange: profile.exchange,
        industry: profile.industry,
        subIndustry: profile.subIndustry,
        charterCapital: profile.charterCapital,
        listedShares: profile.listedShares,
        website: profile.website,
        description: profile.description,
        source: profile.source,
        updatedAt,
      },
    });
}

async function saveFinancialPeriods(
  symbol: string,
  rows: Awaited<ReturnType<typeof fetchPublicFinancials>>,
) {
  for (const row of rows) {
    const updatedAt = new Date();
    const existingRows = await db
      .select()
      .from(companyFinancialsTable)
      .where(
        and(
          eq(companyFinancialsTable.symbol, symbol),
          eq(companyFinancialsTable.period, row.period),
          eq(companyFinancialsTable.periodType, row.periodType),
        ),
      )
      .limit(1);
    const source = mergeSourceLabels(existingRows[0]?.source, row.source);
    await db
      .insert(companyFinancialsTable)
      .values({ symbol, ...row, source, updatedAt })
      .onConflictDoUpdate({
        target: [
          companyFinancialsTable.symbol,
          companyFinancialsTable.period,
          companyFinancialsTable.periodType,
        ],
        set: {
          revenue: preserveImportedValue(companyFinancialsTable.revenue, row.revenue),
          netProfit: preserveImportedValue(companyFinancialsTable.netProfit, row.netProfit),
          totalAssets: preserveImportedValue(companyFinancialsTable.totalAssets, row.totalAssets),
          totalEquity: preserveImportedValue(companyFinancialsTable.totalEquity, row.totalEquity),
          totalDebt: preserveImportedValue(companyFinancialsTable.totalDebt, row.totalDebt),
          cfo: preserveImportedValue(companyFinancialsTable.cfo, row.cfo),
          cfi: preserveImportedValue(companyFinancialsTable.cfi, row.cfi),
          cff: preserveImportedValue(companyFinancialsTable.cff, row.cff),
          eps: preserveImportedValue(companyFinancialsTable.eps, row.eps),
          pe: preserveImportedValue(companyFinancialsTable.pe, row.pe),
          pb: preserveImportedValue(companyFinancialsTable.pb, row.pb),
          roe: preserveImportedValue(companyFinancialsTable.roe, row.roe),
          roa: preserveImportedValue(companyFinancialsTable.roa, row.roa),
          source,
          updatedAt,
        },
      });
  }
}

function preserveImportedValue(column: AnyPgColumn, incoming: number | null) {
  return sql`CASE WHEN ${companyFinancialsTable.source} LIKE '%manual_csv%' THEN COALESCE(${column}, ${incoming}) ELSE COALESCE(${incoming}, ${column}) END`;
}

function mergeSourceLabels(...sources: (string | null | undefined)[]): string {
  return [
    ...new Set(
      sources
        .flatMap((source) => source?.split("+") ?? [])
        .filter(Boolean),
    ),
  ].join("+");
}

export function needsSecondaryFinancialFallback(
  financials: Pick<CompanyFinancial, "cfo" | "cfi" | "cff" | "source">[],
): boolean {
  return (
    financials.length === 0 ||
    financials.some(
      (row) =>
        (row.cfo == null || row.cfi == null || row.cff == null) &&
        !row.source.split("+").includes(CAFEF_FUNDAMENTALS_SOURCE),
    )
  );
}

export function mergeFinancialPeriods(
  primary: CompanyFinancial[],
  secondary: SecondaryFinancialPeriod[],
): (CompanyFinancial | SecondaryFinancialPeriod)[] {
  const byKey = new Map<string, CompanyFinancial | SecondaryFinancialPeriod>();
  for (const row of [...primary, ...secondary]) {
    const key = `${row.periodType}:${row.period}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...row });
      continue;
    }
    for (const field of [
      "revenue", "netProfit", "totalAssets", "totalEquity", "totalDebt",
      "cfo", "cfi", "cff", "eps", "pe", "pb", "roe", "roa",
    ] as const) {
      if (existing[field] == null && row[field] != null) {
        existing[field] = row[field];
        existing.source = mergeSourceLabels(existing.source, row.source);
      }
    }
  }
  return [...byKey.values()].sort((left, right) =>
    right.period.localeCompare(left.period),
  );
}

// A fresh legacy cache may contain many CafeF rows but only four KB balances.
// Throttle retries for symbols with genuinely short or incomplete histories.
const backfillAttempts = new Map<string, number>();
export function needsHistoryBackfill(rows: CompanyFinancial[]) {
  const recent = rows.slice(0, 6); // PostgreSQL returns newest first
  return recent.length < 6 || recent.some((row, index) => {
    const newer = recent[index - 1];
    const ordinal = (period: string) => {
      const [year, quarter] = period.split("-Q");
      return quarter ? Number(year) * 4 + Number(quarter) : Number(year);
    };
    return row.netProfit == null || row.totalEquity == null || row.revenue == null ||
      (newer && ordinal(newer.period) - ordinal(row.period) !== 1);
  });
}

function latestUpdate(rows: CompanyFinancial[], periodType: "quarter" | "year") {
  return rows
    .filter((row) => row.periodType === periodType)
    .reduce<Date | null>(
      (latest, row) =>
        !latest || row.updatedAt.getTime() > latest.getTime()
          ? row.updatedAt
          : latest,
      null,
    );
}

export async function getCompanyFundamentals(
  rawSymbol: string,
  refresh = false,
): Promise<CompanyFundamentalsResponse> {
  const symbol = rawSymbol.toUpperCase();
  const messages: string[] = [];
  let cached = await readCachedCompanyData(symbol);

  if (refresh || !isFresh(cached.profile?.updatedAt, PROFILE_TTL_MS)) {
    try {
      const profile = await fetchPublicCompanyProfile(symbol);
      if (profile) {
        await saveProfile(profile);
        cached = await readCachedCompanyData(symbol);
      }
    } catch {
      messages.push(
        "Không cập nhật được hồ sơ từ nguồn công khai; đang hiển thị dữ liệu đã lưu nếu có.",
      );
    }
  }

  const financialTypesToRefresh = PERIOD_TYPES.filter((periodType) => {
    const updatedAt = latestUpdate(cached.financials, periodType);
    const key = `${symbol}:${periodType}`;
    const incomplete = needsHistoryBackfill(cached.financials.filter(row => row.periodType === periodType));
    const retry = incomplete && Date.now() - (backfillAttempts.get(key) ?? 0) > 3_600_000;
    if (refresh || retry || !isFresh(updatedAt, FINANCIALS_TTL_MS)) {
      if (backfillAttempts.size >= 4096) backfillAttempts.clear();
      backfillAttempts.set(key, Date.now());
      return true;
    }
    return false;
  });

  for (const periodType of financialTypesToRefresh) {
    try {
      const rows = await fetchPublicFinancials(symbol, periodType);
      if (rows.length) {
        await saveFinancialPeriods(symbol, rows);
      } else {
        messages.push(
          `KB Securities chưa cung cấp BCTC ${periodType === "quarter" ? "quý" : "năm"} cho ${symbol}; đang kiểm tra nguồn công khai bổ sung.`,
        );
      }
    } catch {
      messages.push(
        `Không cập nhật được BCTC ${periodType === "quarter" ? "quý" : "năm"} từ KB Securities; đang hiển thị dữ liệu đã lưu nếu có.`,
      );
    }
  }

  cached = await readCachedCompanyData(symbol);
  for (const periodType of PERIOD_TYPES) {
    const currentRows = cached.financials.filter(
      (row) => row.periodType === periodType,
    );
    const recheckHistory = financialTypesToRefresh.includes(periodType) &&
      (needsHistoryBackfill(currentRows) || currentRows.slice(0, 6).some(row =>
        row.cfo == null || row.cfi == null || row.cff == null));
    if (!recheckHistory && !needsSecondaryFinancialFallback(currentRows.slice(0, 8))) continue;
    try {
      const secondaryRows = await fetchCafeFFinancials(symbol, periodType);
      if (secondaryRows.length) {
        const merged = mergeFinancialPeriods(currentRows, secondaryRows);
        // Do not renew unrelated cached periods just because CafeF was queried.
        const changed = merged.filter(row => {
          const old = currentRows.find(item => item.period === row.period);
          return !old || Object.entries(row).some(([key, value]) => old[key as keyof CompanyFinancial] !== value);
        });
        await saveFinancialPeriods(symbol, changed);
      } else if (!currentRows.length) {
        messages.push(
          `CafeF chưa cung cấp dữ liệu BCTC ${periodType === "quarter" ? "quý" : "năm"} cho ${symbol}; các giá trị không có vẫn để trống.`,
        );
      }
    } catch {
      messages.push(
        `Không cập nhật được dữ liệu bổ sung CafeF cho BCTC ${periodType === "quarter" ? "quý" : "năm"}; giá trị chưa có vẫn để trống.`,
      );
    }
  }

  cached = await readCachedCompanyData(symbol);
  if (!cached.profile) {
    messages.push("Chưa có dữ liệu Hồ sơ doanh nghiệp.");
  } else if (!cached.profile.industry) {
    messages.push(
      "Nguồn KB Securities chưa cung cấp ngành doanh nghiệp; trường ngành được giữ trống vì chưa có nguồn xác minh.",
    );
  }
  if (!cached.financials.length) {
    messages.push("Chưa có dữ liệu BCTC.");
  } else if (
    cached.financials.some(
      (row) => row.cfo == null || row.cfi == null || row.cff == null,
    )
  ) {
    messages.push(
      "Một số giá trị CFO, CFI hoặc CFF chưa có từ nguồn đã xác minh; các giá trị đó được giữ trống.",
    );
  }

  return {
    symbol,
    profile: cached.profile,
    financials: cached.financials,
    messages: [...new Set(messages)],
  };
}
