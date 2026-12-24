export const CAFEF_FUNDAMENTALS_SOURCE = "cafef_public_api";

const CAFEF_BASE_URL = "https://apiweb.cafef.vn";
const ENDPOINTS = {
  income: "/api/v1/BCTC/GetReportDetail",
  cashFlow: "/api/v1/BCTC/GetReportLCTT",
} as const;

type PeriodType = "quarter" | "year";

export type SecondaryFinancialPeriod = {
  period: string;
  periodType: PeriodType;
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

type MetricMap = Map<string, number | null>;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const normalized = typeof value === "string" ? value.trim() : value;
  if (normalized === "") return null;
  const result = typeof normalized === "number" ? normalized : Number(normalized);
  return Number.isFinite(result) ? result : null;
}

function normalizePeriod(value: unknown, periodType: PeriodType): string | null {
  if (typeof value !== "string") return null;
  const label = value.trim();
  if (periodType === "year") {
    return /^\d{4}$/.test(label) ? label : null;
  }
  const quarter = label.match(/^Q([1-4])-(\d{4})$/);
  return quarter ? `${quarter[2]}-Q${quarter[1]}` : null;
}

async function fetchReport(
  symbol: string,
  periodType: PeriodType,
  endpoint: string,
  reportType: "ALL" | "KQKD",
): Promise<unknown> {
  const url = new URL(endpoint, CAFEF_BASE_URL);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("pageIndex", "1");
  url.searchParams.set("pageSize", "20");
  url.searchParams.set("reportType", reportType);
  url.searchParams.set("TypeTime", periodType === "quarter" ? "QUY" : "NAM");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      accept: "application/json",
      "user-agent": "MT-STOCK/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`CafeF returned HTTP ${response.status}.`);
  }
  return response.json();
}

function extractMetric(
  payload: unknown,
  periodType: PeriodType,
  codes: Set<string>,
): MetricMap {
  const root = record(payload);
  const value = record(root?.value);
  if (root?.isSuccess !== true || !value || !Array.isArray(value.data)) {
    throw new Error("CafeF returned an unrecognized financial statement.");
  }

  const result: MetricMap = new Map();
  for (const groupValue of value.data) {
    const group = record(groupValue);
    if (!Array.isArray(group?.data)) continue;
    for (const periodValue of group.data) {
      const periodRecord = record(periodValue);
      const period = normalizePeriod(periodRecord?.time, periodType);
      if (!period || !Array.isArray(periodRecord?.data)) continue;
      for (const metricValue of periodRecord.data) {
        const metric = record(metricValue);
        if (typeof metric?.code !== "string" || !codes.has(metric.code)) continue;
        const parsed = finiteNumber(metric.value);
        if (parsed != null) result.set(`${period}:${metric.code}`, parsed);
      }
    }
  }
  return result;
}

export async function fetchCafeFFinancials(
  rawSymbol: string,
  periodType: PeriodType,
): Promise<SecondaryFinancialPeriod[]> {
  const symbol = rawSymbol.trim().toUpperCase();
  const [incomePayload, cashFlowPayload] = await Promise.all([
    fetchReport(symbol, periodType, ENDPOINTS.income, "KQKD"),
    fetchReport(symbol, periodType, ENDPOINTS.cashFlow, "ALL"),
  ]);

  const income = extractMetric(
    incomePayload,
    periodType,
    new Set(["10", "60", "70"]),
  );
  const cashFlow = extractMetric(
    cashFlowPayload,
    periodType,
    new Set(["HDKD_20", "HDDT_29", "HDTC_38"]),
  );
  const periods = new Set(
    [...income.keys(), ...cashFlow.keys()].map((key) => key.slice(0, key.indexOf(":"))),
  );
  return [...periods]
    .sort((left, right) => right.localeCompare(left))
    .map((period) => ({
      period,
      periodType,
      revenue: income.get(`${period}:10`) ?? null,
      netProfit: income.get(`${period}:60`) ?? null,
      totalAssets: null,
      totalEquity: null,
      totalDebt: null,
      eps: income.get(`${period}:70`) ?? null,
      cfo: cashFlow.get(`${period}:HDKD_20`) ?? null,
      cfi: cashFlow.get(`${period}:HDDT_29`) ?? null,
      cff: cashFlow.get(`${period}:HDTC_38`) ?? null,
      pe: null,
      pb: null,
      roe: null,
      roa: null,
      source: CAFEF_FUNDAMENTALS_SOURCE,
    }));
}
