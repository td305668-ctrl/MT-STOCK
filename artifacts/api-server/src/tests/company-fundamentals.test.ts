import assert from "node:assert/strict";
import { after, test } from "node:test";
import { GetCompanyFundamentalsResponse } from "@workspace/api-zod";
import type { CompanyFinancial } from "@workspace/db";
import {
  fetchPublicCompanyProfile,
  fetchPublicFinancials,
} from "../lib/company-fundamentals/kbsec-public";
import { fetchCafeFFinancials } from "../lib/company-fundamentals/cafef-public";
import {
  mergeFinancialPeriods,
  needsSecondaryFinancialFallback,
} from "../lib/company-fundamentals";
import {
  mergeManualFinancialFacts,
  parseCompanyFinancialCsv,
} from "../lib/company-fundamentals/csv-import";

const originalFetch = globalThis.fetch;

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

after(() => {
  globalThis.fetch = originalFetch;
});

test("maps verified public company profile fields and leaves unavailable industry null", async () => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/stockinfo/profile/")) {
      return jsonResponse({
        SB: "FPT",
        EX: "HOSE",
        CC: "18857",
        KLCPLH: "1885727648",
        URL: "https://fpt.com",
        SM: "<p>Technology &amp; services</p>",
      });
    }
    return jsonResponse([
      { symbol: "FPT", name: "Công ty Cổ phần FPT", exchange: "HOSE" },
    ]);
  }) as typeof fetch;

  const profile = await fetchPublicCompanyProfile("FPT");
  assert.deepEqual(profile, {
    symbol: "FPT",
    companyName: "Công ty Cổ phần FPT",
    shortName: null,
    exchange: "HOSE",
    industry: null,
    subIndustry: null,
    charterCapital: 18_857_000_000_000,
    listedShares: 1_885_727_648,
    website: "https://fpt.com/",
    description: "Technology & services",
    source: "kbsec_public_json",
  });
});

test("maps reported financials to VND and leaves absent fields null", async () => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const reportType = url.searchParams.get("type");
    const head = [
      { YearPeriod: 2026, TermCode: "Q3" },
      { YearPeriod: 2026, TermCode: "Q2" },
    ];
    if (reportType === "KQKD") {
      return jsonResponse({
        Head: head,
        Content: {
          rows: [
            { NameEn: "3. Net revenue", Value1: "16058", Value2: "15400" },
            { NameEn: "Net profit after tax", Value1: "2500", Value2: "2200" },
          ],
        },
      });
    }
    if (reportType === "CDKT") {
      return jsonResponse({
        Head: head,
        Content: {
          rows: [
            { NameEn: "A. TOTAL ASSETS", Value1: "80000", Value2: "79000" },
            { NameEn: "OWNER'S EQUITY", Value1: null, Value2: null },
            { NameEn: "D. OWNER'S EQUITY", Value1: "40000", Value2: "39000" },
            { NameEn: "C. LIABILITIES", Value1: "40000", Value2: "40000" },
          ],
        },
      });
    }
    return jsonResponse({
      Head: head,
      Content: {
        rows: [
          { NameEn: "Trailing EPS", Value1: "4560", Value2: "4400" },
          { NameEn: "P/E", Value1: "12.5", Value2: "12.7" },
          { NameEn: "P/B", Value1: "2.1", Value2: "2.2" },
          { NameEn: "ROE", Value1: "15.2", Value2: "14.9" },
        ],
      },
    });
  }) as typeof fetch;

  const periods = await fetchPublicFinancials("FPT", "quarter");
  assert.equal(periods.length, 2);
  assert.deepEqual(periods[0], {
    period: "2026-Q3",
    periodType: "quarter",
    revenue: 16_058_000_000_000,
    netProfit: 2_500_000_000_000,
    totalAssets: 80_000_000_000_000,
    totalEquity: 40_000_000_000_000,
    totalDebt: 40_000_000_000_000,
    cfo: null,
    cfi: null,
    cff: null,
    eps: 4560,
    pe: 12.5,
    pb: 2.1,
    roe: 15.2,
    roa: null,
    source: "kbsec_public_json",
  });
  assert.equal(periods[1].period, "2026-Q2");
});

test("generated API contract accepts null cash-flow values", () => {
  const response = GetCompanyFundamentalsResponse.parse({
    symbol: "FPT",
    profile: null,
    financials: [{
      id: 1,
      symbol: "FPT",
      period: "2026-Q3",
      periodType: "quarter",
      revenue: null,
      netProfit: null,
      totalAssets: null,
      totalEquity: null,
      totalDebt: null,
      cfo: null,
      cfi: null,
      cff: null,
      eps: null,
      pe: null,
      pb: null,
      roe: null,
      roa: null,
      source: "kbsec_public_json",
      updatedAt: new Date().toISOString(),
    }],
    messages: [],
  });
  assert.equal(response.financials[0].cfo, null);
  assert.equal(response.financials[0].cfi, null);
  assert.equal(response.financials[0].cff, null);
});

test("requests the secondary financial source only for periods with unfilled cash flow", () => {
  assert.equal(needsSecondaryFinancialFallback([]), true);
  assert.equal(
    needsSecondaryFinancialFallback([
      { cfo: null, cfi: null, cff: null, source: "kbsec_public_json" },
    ]),
    true,
  );
  assert.equal(
    needsSecondaryFinancialFallback([
      {
        cfo: 10,
        cfi: null,
        cff: 20,
        source: "kbsec_public_json+cafef_public_api",
      },
    ]),
    false,
  );
});

test("maps CafeF statement codes and stores the exact secondary source", async () => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/GetReportDetail")) {
      return jsonResponse({
        isSuccess: true,
        value: {
          data: [{
            data: [{
              time: "Q3-2026",
              data: [
                { code: "10", value: 1000 },
                { code: "60", value: 120 },
                { code: "70", value: 4500 },
              ],
            }],
          }],
        },
      });
    }
    return jsonResponse({
      isSuccess: true,
      value: {
        data: [
          { data: [{ time: "Q3-2026", data: [{ code: "HDKD_20", value: 130 }] }] },
          { data: [{ time: "Q3-2026", data: [{ code: "HDDT_29", value: -40 }] }] },
          { data: [{ time: "Q3-2026", data: [{ code: "HDTC_38", value: 60 }] }] },
        ],
      },
    });
  }) as typeof fetch;

  const rows = await fetchCafeFFinancials("FPT", "quarter");
  assert.deepEqual(rows, [{
    period: "2026-Q3",
    periodType: "quarter",
    revenue: 1000,
    netProfit: 120,
    totalAssets: null,
    totalEquity: null,
    totalDebt: null,
    eps: 4500,
    cfo: 130,
    cfi: -40,
    cff: 60,
    pe: null,
    pb: null,
    roe: null,
    roa: null,
    source: "cafef_public_api",
  }]);
});

test("secondary facts fill nulls without replacing KB facts and preserve both sources", () => {
  const primary: CompanyFinancial = {
    id: 1,
    symbol: "FPT",
    period: "2026-Q3",
    periodType: "quarter",
    revenue: 100,
    netProfit: 20,
    totalAssets: 400,
    totalEquity: 200,
    totalDebt: 200,
    cfo: null,
    cfi: null,
    cff: null,
    eps: 500,
    pe: 10,
    pb: 2,
    roe: 12,
    roa: 6,
    source: "kbsec_public_json",
    updatedAt: new Date("2026-10-01T00:00:00Z"),
  };
  const secondary = {
    period: "2026-Q3",
    periodType: "quarter" as const,
    revenue: 900,
    netProfit: 90,
    totalAssets: null,
    totalEquity: null,
    totalDebt: null,
    cfo: 30,
    cfi: -10,
    cff: 8,
    eps: 600,
    pe: null,
    pb: null,
    roe: null,
    roa: null,
    source: "cafef_public_api",
  };
  const [merged] = mergeFinancialPeriods([primary], [secondary]);
  assert.equal(merged.revenue, 100);
  assert.equal(merged.eps, 500);
  assert.equal(merged.cfo, 30);
  assert.equal(merged.source, "kbsec_public_json+cafef_public_api");
});

test("validates CSV columns, selected symbol, periods, and finite values", () => {
  const headers = "symbol,period,periodType,revenue,cfo";
  const result = parseCompanyFinancialCsv(
    `${headers}\nFPT,2026-Q3,quarter,100,12\n`,
    "FPT",
  );
  assert.equal(result.error, null);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].cfo, 12);

  const rejected = parseCompanyFinancialCsv(
    `${headers}\nABC,2026-Q3,quarter,Infinity,12\nFPT,2026-Q3,quarter,Infinity,12\nFPT,2026-Q5,quarter,3,4\n`,
    "FPT",
  );
  assert.equal(rejected.rows.length, 0);
  assert.equal(rejected.rejectedRows.length, 3);
  assert.match(rejected.rejectedRows[0].message, /mã đang chọn/);
  assert.match(rejected.rejectedRows[1].message, /hữu hạn/);
  assert.match(rejected.rejectedRows[2].message, /YYYY-Q1/);
  assert.match(
    parseCompanyFinancialCsv("symbol,period,periodType,other\nFPT,2026,year,1", "FPT").error ?? "",
    /Tiêu đề CSV/,
  );
});

test("manual imports preserve populated facts and add the manual source label", () => {
  const existing: CompanyFinancial = {
    id: 1,
    symbol: "FPT",
    period: "2026-Q3",
    periodType: "quarter",
    revenue: 100,
    netProfit: null,
    totalAssets: null,
    totalEquity: 200,
    totalDebt: null,
    cfo: null,
    cfi: null,
    cff: null,
    eps: 500,
    pe: null,
    pb: null,
    roe: null,
    roa: null,
    source: "kbsec_public_json",
    updatedAt: new Date("2026-10-01T00:00:00Z"),
  };
  const incoming = parseCompanyFinancialCsv(
    "symbol,period,periodType,revenue,cfo\nFPT,2026-Q3,quarter,999,20",
    "FPT",
  ).rows[0];
  const merged = mergeManualFinancialFacts(existing, incoming);
  assert.equal(merged.revenue, 100);
  assert.equal(merged.cfo, 20);
  assert.equal(merged.source, "kbsec_public_json+manual_csv");
});
