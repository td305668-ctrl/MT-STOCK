export const COMPANY_FUNDAMENTALS_SOURCE = "kbsec_public_json";

const KBSEC_BASE_URL =
  "https://kbbuddywts.kbsec.com.vn/iis-server/investment";
const CATALOG_TTL_MS = 60 * 60 * 1000;

export type PublicCompanyProfile = {
  symbol: string;
  companyName: string | null;
  shortName: string | null;
  exchange: string | null;
  industry: string | null;
  subIndustry: string | null;
  charterCapital: number | null;
  listedShares: number | null;
  website: string | null;
  description: string | null;
  source: string;
};

export type PublicFinancialPeriod = {
  period: string;
  periodType: "quarter" | "year";
  revenue: number | null;
  netProfit: number | null;
  totalAssets: number | null;
  totalEquity: number | null;
  totalDebt: number | null;
  cfo: number | null;
  cfi: number | null;
  cff: number | null;
  eps: number | null;
  pe: number | null;
  pb: number | null;
  roe: number | null;
  roa: number | null;
  source: string;
};

type CompanyCatalogEntry = {
  companyName: string | null;
  shortName: string | null;
  exchange: string | null;
};

type KbsReportHeader = {
  YearPeriod?: unknown;
  TermCode?: unknown;
};

type KbsReportRow = {
  Name?: unknown;
  NameEn?: unknown;
  Value1?: unknown;
  Value2?: unknown;
  Value3?: unknown;
  Value4?: unknown;
};

type KbsReport = {
  Head?: unknown;
  Content?: unknown;
};

let catalogCache:
  | { expiresAt: number; entries: Map<string, CompanyCatalogEntry> }
  | undefined;
let catalogRequest: Promise<Map<string, CompanyCatalogEntry>> | undefined;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const valueText = String(value).trim();
  return valueText || null;
}

function numberValue(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      accept: "application/json",
      "accept-language": "vi-VN,vi;q=0.9,en;q=0.8",
      "user-agent": "MT-STOCK/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`Public company data source returned HTTP ${response.status}.`);
  }
  return response.json();
}

async function loadCatalog(): Promise<Map<string, CompanyCatalogEntry>> {
  if (catalogCache && catalogCache.expiresAt > Date.now()) {
    return catalogCache.entries;
  }
  if (catalogRequest) return catalogRequest;

  catalogRequest = (async () => {
    const payload = await getJson(`${KBSEC_BASE_URL}/stock/search/data`);
    const records = Array.isArray(payload)
      ? payload
      : Array.isArray(asRecord(payload)?.data)
        ? (asRecord(payload)?.data as unknown[])
        : [];
    const entries = new Map<string, CompanyCatalogEntry>();
    for (const value of records) {
      const row = asRecord(value);
      const symbol = textValue(row?.symbol)?.toUpperCase();
      if (!symbol) continue;
      entries.set(symbol, {
        companyName: textValue(row?.name),
        shortName: textValue(row?.shortName),
        exchange: textValue(row?.exchange),
      });
    }
    catalogCache = { entries, expiresAt: Date.now() + CATALOG_TTL_MS };
    return entries;
  })();

  try {
    return await catalogRequest;
  } finally {
    catalogRequest = undefined;
  }
}

function plainDescription(value: unknown): string | null {
  const source = textValue(value);
  if (!source) return null;
  const result = source
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return result || null;
}

function websiteValue(value: unknown): string | null {
  const raw = textValue(value);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export async function fetchPublicCompanyProfile(
  symbol: string,
): Promise<PublicCompanyProfile | null> {
  const normalizedSymbol = symbol.toUpperCase();
  const [profilePayload, catalog] = await Promise.all([
    getJson(`${KBSEC_BASE_URL}/stockinfo/profile/${encodeURIComponent(normalizedSymbol)}?l=1`),
    loadCatalog().catch(() => new Map<string, CompanyCatalogEntry>()),
  ]);
  const profile = asRecord(profilePayload);
  if (!profile || textValue(profile.SB)?.toUpperCase() !== normalizedSymbol) {
    return null;
  }
  const catalogEntry = catalog.get(normalizedSymbol);
  const charterCapitalInBillions = numberValue(profile.CC);
  return {
    symbol: normalizedSymbol,
    companyName: catalogEntry?.companyName ?? null,
    shortName: catalogEntry?.shortName ?? null,
    exchange: textValue(profile.EX) ?? catalogEntry?.exchange ?? null,
    // KB Securities' public profile response does not expose an industry field.
    industry: null,
    subIndustry: null,
    charterCapital:
      charterCapitalInBillions == null
        ? null
        : charterCapitalInBillions * 1_000_000_000,
    listedShares: numberValue(profile.KLCPLH),
    website: websiteValue(profile.URL),
    description: plainDescription(profile.SM),
    source: COMPANY_FUNDAMENTALS_SOURCE,
  };
}

function reportPeriod(
  headerValue: unknown,
  periodType: "quarter" | "year",
): string | null {
  const header = asRecord(headerValue) as KbsReportHeader | null;
  const year = numberValue(header?.YearPeriod);
  if (!year || !Number.isInteger(year)) return null;
  if (periodType === "year") return String(year);
  const termCode = textValue(header?.TermCode)?.toUpperCase();
  const quarter = termCode?.match(/Q([1-4])/)?.[1];
  return quarter ? `${year}-Q${quarter}` : null;
}

function reportRows(report: KbsReport): KbsReportRow[] {
  const content = asRecord(report.Content);
  if (!content) return [];
  return Object.values(content).flatMap((value) =>
    Array.isArray(value)
      ? value.map(asRecord).filter((row): row is Record<string, unknown> => row != null) as KbsReportRow[]
      : [],
  );
}

function normalizeLabel(value: unknown): string {
  return (textValue(value) ?? "")
    .toLowerCase()
    .replace(/^[a-z0-9]+\.\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function findMetricRow(
  rows: KbsReportRow[],
  matches: (label: string) => boolean,
): KbsReportRow | undefined {
  const candidates = rows.filter(
    (row) =>
      matches(normalizeLabel(row.NameEn)) || matches(normalizeLabel(row.Name)),
  );
  return (
    candidates.find((row) =>
      [row.Value1, row.Value2, row.Value3, row.Value4].some(
        (value) => value != null && value !== "",
      ),
    ) ?? candidates[0]
  );
}

function valueAt(row: KbsReportRow | undefined, index: number): number | null {
  if (!row) return null;
  const raw = row[`Value${index + 1}` as keyof KbsReportRow];
  return numberValue(raw);
}

function metricMap(
  reports: KbsReport[],
  periodType: "quarter" | "year",
  matches: (label: string) => boolean,
  amountInBillions = false,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const report of reports) {
    const headers = Array.isArray(report.Head) ? report.Head : [];
    const row = findMetricRow(reportRows(report), matches);
    headers.forEach((header, index) => {
      const period = reportPeriod(header, periodType);
      const value = valueAt(row, index);
      if (!period || value == null || result.has(period)) return;
      const amount = amountInBillions ? value * 1_000_000_000 : value;
      if (Number.isFinite(amount)) result.set(period, amount);
    });
  }
  return result;
}

async function fetchFinancialReport(
  symbol: string,
  reportType: "KQKD" | "CDKT" | "CSTC",
  periodType: "quarter" | "year",
  page: number,
): Promise<KbsReport> {
  const url = new URL(`${KBSEC_BASE_URL}/stock/finance-info/${encodeURIComponent(symbol)}`);
  url.searchParams.set("type", reportType);
  url.searchParams.set("termtype", periodType === "quarter" ? "2" : "1");
  url.searchParams.set("termType", periodType === "quarter" ? "2" : "1");
  url.searchParams.set("code", symbol);
  url.searchParams.set("page", String(page));
  url.searchParams.set("pageSize", "4");
  url.searchParams.set("unit", reportType === "CSTC" ? "1" : "1000000000");
  url.searchParams.set("languageid", "1");
  const report = asRecord(await getJson(url.toString()));
  if (!report) throw new Error(`Public ${reportType} report returned invalid JSON.`);
  return report as KbsReport;
}

export async function fetchPublicFinancials(
  symbol: string,
  periodType: "quarter" | "year",
): Promise<PublicFinancialPeriod[]> {
  // KB returns four value columns per page. Keep successful statements even
  // when another statement or the older page is unavailable.
  const reports: Record<"KQKD" | "CDKT" | "CSTC", KbsReport[]> = {
    KQKD: [], CDKT: [], CSTC: [],
  };
  for (const page of [1, 2]) {
    const types = ["KQKD", "CDKT", "CSTC"] as const;
    const results = await Promise.allSettled(
      types.map(type => fetchFinancialReport(symbol, type, periodType, page)),
    );
    results.forEach((result, index) => {
      if (result.status === "fulfilled") reports[types[index]].push(result.value);
    });
  }
  const { KQKD: income, CDKT: balance, CSTC: ratios } = reports;
  if (!income.length && !balance.length && !ratios.length) {
    throw new Error("KB financial statements unavailable");
  }

  const metrics = {
    revenue: metricMap(income, periodType, (label) =>
      label.includes("net revenue") && !label.includes("growth"),
      true,
    ),
    netProfit: metricMap(income, periodType, (label) =>
      label.includes("net profit after tax") &&
      !label.includes("shareholders of parent"),
      true,
    ),
    totalAssets: metricMap(balance, periodType, (label) =>
      label === "total assets",
      true,
    ),
    totalEquity: metricMap(balance, periodType, (label) =>
      label === "owner's equity" || label === "total equity",
      true,
    ),
    totalDebt: metricMap(balance, periodType, (label) =>
      label === "liabilities" || label === "total debt",
      true,
    ),
    eps: metricMap(ratios, periodType, (label) =>
      label === "trailing eps" || label === "eps",
    ),
    pe: metricMap(ratios, periodType, (label) => label === "p/e"),
    pb: metricMap(ratios, periodType, (label) => label === "p/b"),
    roe: metricMap(ratios, periodType, (label) => label === "roe"),
    roa: metricMap(ratios, periodType, (label) => label === "roa"),
  };
  const periods = new Set(Object.values(metrics).flatMap((values) => [...values.keys()]));
  return [...periods]
    .sort((left, right) => right.localeCompare(left))
    .map((period) => ({
      period,
      periodType,
      revenue: metrics.revenue.get(period) ?? null,
      netProfit: metrics.netProfit.get(period) ?? null,
      totalAssets: metrics.totalAssets.get(period) ?? null,
      totalEquity: metrics.totalEquity.get(period) ?? null,
      totalDebt: metrics.totalDebt.get(period) ?? null,
      cfo: null,
      cfi: null,
      cff: null,
      eps: metrics.eps.get(period) ?? null,
      pe: metrics.pe.get(period) ?? null,
      pb: metrics.pb.get(period) ?? null,
      roe: metrics.roe.get(period) ?? null,
      roa: metrics.roa.get(period) ?? null,
      source: COMPANY_FUNDAMENTALS_SOURCE,
    }));
}
