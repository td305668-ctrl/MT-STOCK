import { and, eq, sql } from "drizzle-orm";
import {
  companyFinancialsTable,
  db,
  type CompanyFinancial,
} from "@workspace/db";

export const MANUAL_CSV_SOURCE = "manual_csv";
export const MAX_CSV_CHARACTERS = 90_000;
export const MAX_CSV_DATA_ROWS = 500;

const REQUIRED_HEADERS = ["symbol", "period", "periodtype"] as const;
const NUMERIC_HEADERS = [
  "revenue",
  "netProfit",
  "totalAssets",
  "totalEquity",
  "totalDebt",
  "cfo",
  "cfi",
  "cff",
  "eps",
  "pe",
  "pb",
  "roe",
  "roa",
] as const;
const ALLOWED_HEADERS = new Set<string>([
  ...REQUIRED_HEADERS,
  ...NUMERIC_HEADERS,
].map((header) => header.toLowerCase()));

export type CsvFinancialInput = {
  symbol: string;
  period: string;
  periodType: "quarter" | "year";
} & Record<(typeof NUMERIC_HEADERS)[number], number | null>;

export type RejectedCsvRow = { row: number; message: string };

export type ParsedCompanyFinancialCsv = {
  rows: CsvFinancialInput[];
  rejectedRows: RejectedCsvRow[];
  error: string | null;
};

function decodeCsv(text: string): { rows: string[][]; error: string | null } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closedQuote = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        cell += character;
      }
    } else if (closedQuote && character !== "," && character !== "\n" && character !== "\r") {
      return { rows: [], error: "Chỉ tiêu CSV có ký tự thừa sau dấu ngoặc kép." };
    } else if (character === '"') {
      if (cell.length) {
        return { rows: [], error: "Dấu ngoặc kép CSV đặt sai vị trí." };
      }
      quoted = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
      closedQuote = false;
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
      closedQuote = false;
    } else {
      cell += character;
    }
  }
  if (quoted) return { rows: [], error: "CSV có ô chưa đóng dấu ngoặc kép." };
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return { rows, error: null };
}

export function parseCompanyFinancialCsv(
  text: string,
  selectedSymbol: string,
): ParsedCompanyFinancialCsv {
  if (text.length > MAX_CSV_CHARACTERS) {
    return {
      rows: [],
      rejectedRows: [],
      error: `CSV vượt quá giới hạn ${MAX_CSV_CHARACTERS.toLocaleString("vi-VN")} ký tự.`,
    };
  }
  const decoded = decodeCsv(text);
  if (decoded.error) {
    return { rows: [], rejectedRows: [], error: decoded.error };
  }
  if (!decoded.rows.length) {
    return { rows: [], rejectedRows: [], error: "CSV không có hàng tiêu đề." };
  }

  const headers = decoded.rows[0].map((header) => header.trim());
  const normalizedHeaders = headers.map((header) => header.toLowerCase());
  if (
    normalizedHeaders.some((header) => !header || !ALLOWED_HEADERS.has(header))
  ) {
    return {
      rows: [],
      rejectedRows: [],
      error: `Tiêu đề CSV chỉ được dùng: symbol, period, periodType, ${NUMERIC_HEADERS.join(", ")}.`,
    };
  }
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    return {
      rows: [],
      rejectedRows: [],
      error: "CSV không được có tiêu đề cột trùng lặp.",
    };
  }
  if (REQUIRED_HEADERS.some((header) => !normalizedHeaders.includes(header))) {
    return {
      rows: [],
      rejectedRows: [],
      error: "CSV cần có đủ cột symbol, period và periodType.",
    };
  }
  if (!NUMERIC_HEADERS.some((header) => normalizedHeaders.includes(header.toLowerCase()))) {
    return {
      rows: [],
      rejectedRows: [],
      error: "CSV cần có ít nhất một cột chỉ tiêu tài chính.",
    };
  }

  const rejectedRows: RejectedCsvRow[] = [];
  const rows: CsvFinancialInput[] = [];
  const seenPeriods = new Set<string>();
  const targetSymbol = selectedSymbol.trim().toUpperCase();
  const dataRows = decoded.rows.slice(1);
  if (dataRows.length > MAX_CSV_DATA_ROWS) {
    return {
      rows: [],
      rejectedRows: [],
      error: `CSV chỉ được có tối đa ${MAX_CSV_DATA_ROWS} hàng dữ liệu.`,
    };
  }

  for (const [index, cells] of dataRows.entries()) {
    const lineNumber = index + 2;
    if (cells.length !== normalizedHeaders.length) {
      rejectedRows.push({
        row: lineNumber,
        message: "Số ô không khớp với số cột tiêu đề.",
      });
      continue;
    }
    const values = Object.fromEntries(
      normalizedHeaders.map((header, cellIndex) => [
        header,
        cells[cellIndex]?.trim() ?? "",
      ]),
    ) as Record<string, string>;
    const symbol = values.symbol.toUpperCase();
    const period = values.period;
    const periodType = values.periodtype;
    if (!/^[A-Z0-9]{1,12}$/.test(symbol)) {
      rejectedRows.push({ row: lineNumber, message: "Mã cổ phiếu không hợp lệ." });
      continue;
    }
    if (symbol !== targetSymbol) {
      rejectedRows.push({
        row: lineNumber,
        message: `Mã trong CSV phải khớp với mã đang chọn (${targetSymbol}).`,
      });
      continue;
    }
    if (periodType !== "quarter" && periodType !== "year") {
      rejectedRows.push({
        row: lineNumber,
        message: "periodType chỉ nhận quarter hoặc year.",
      });
      continue;
    }
    const validPeriod =
      periodType === "year"
        ? /^\d{4}$/.test(period)
        : /^\d{4}-Q[1-4]$/.test(period);
    if (!validPeriod) {
      rejectedRows.push({
        row: lineNumber,
        message:
          periodType === "year"
            ? "Kỳ năm phải có dạng YYYY."
            : "Kỳ quý phải có dạng YYYY-Q1 đến YYYY-Q4.",
      });
      continue;
    }
    const key = `${periodType}:${period}`;
    if (seenPeriods.has(key)) {
      rejectedRows.push({
        row: lineNumber,
        message: "CSV có nhiều hàng trùng cùng kỳ báo cáo.",
      });
      continue;
    }

    const numericValues = Object.fromEntries(
      NUMERIC_HEADERS.map((header) => {
        const raw = values[header.toLowerCase()];
        if (!raw) return [header, null];
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) {
          return [header, Number.NaN];
        }
        const parsed = Number(raw);
        return [header, Number.isFinite(parsed) ? parsed : Number.NaN];
      }),
    ) as Record<(typeof NUMERIC_HEADERS)[number], number | null>;
    const invalidNumber = NUMERIC_HEADERS.find((header) =>
      Number.isNaN(numericValues[header]),
    );
    if (invalidNumber) {
      rejectedRows.push({
        row: lineNumber,
        message: `Giá trị ${invalidNumber} phải là số hữu hạn hoặc để trống.`,
      });
      continue;
    }
    if (!NUMERIC_HEADERS.some((header) => numericValues[header] != null)) {
      rejectedRows.push({
        row: lineNumber,
        message: "Hàng cần có ít nhất một chỉ tiêu số.",
      });
      continue;
    }
    seenPeriods.add(key);
    rows.push({
      symbol,
      period,
      periodType,
      ...numericValues,
    });
  }
  return { rows, rejectedRows, error: null };
}

type ManualFinancialValues = Pick<
  CsvFinancialInput,
  | "revenue"
  | "netProfit"
  | "totalAssets"
  | "totalEquity"
  | "totalDebt"
  | "cfo"
  | "cfi"
  | "cff"
  | "eps"
  | "pe"
  | "pb"
  | "roe"
  | "roa"
>;

export function mergeManualFinancialFacts(
  existing: (CompanyFinancial & { source: string }) | null,
  incoming: CsvFinancialInput,
): ManualFinancialValues & { source: string } {
  const values = Object.fromEntries(
    NUMERIC_HEADERS.map((field) => [
      field,
      existing?.[field] ?? incoming[field],
    ]),
  ) as ManualFinancialValues;
  const sourceLabels = new Set(
    existing?.source.split("+").filter(Boolean) ?? [],
  );
  if (NUMERIC_HEADERS.some((field) => existing?.[field] == null && incoming[field] != null)) {
    sourceLabels.add(MANUAL_CSV_SOURCE);
  }
  return { ...values, source: [...sourceLabels].join("+") || MANUAL_CSV_SOURCE };
}

export async function persistCompanyFinancialCsv(
  selectedSymbol: string,
  rows: CsvFinancialInput[],
): Promise<number> {
  await db.transaction(async (transaction) => {
    for (const row of rows) {
      const [existing] = await transaction
        .select()
        .from(companyFinancialsTable)
        .where(
          and(
            eq(companyFinancialsTable.symbol, selectedSymbol),
            eq(companyFinancialsTable.period, row.period),
            eq(companyFinancialsTable.periodType, row.periodType),
          ),
        )
        .limit(1);
      const merged = mergeManualFinancialFacts(existing ?? null, row);
      await transaction
        .insert(companyFinancialsTable)
        .values({
          symbol: selectedSymbol,
          period: row.period,
          periodType: row.periodType,
          ...merged,
        })
        .onConflictDoUpdate({
          target: [
            companyFinancialsTable.symbol,
            companyFinancialsTable.period,
            companyFinancialsTable.periodType,
          ],
          set: {
            revenue: sql`COALESCE(${companyFinancialsTable.revenue}, EXCLUDED.revenue)`,
            netProfit: sql`COALESCE(${companyFinancialsTable.netProfit}, EXCLUDED.net_profit)`,
            totalAssets: sql`COALESCE(${companyFinancialsTable.totalAssets}, EXCLUDED.total_assets)`,
            totalEquity: sql`COALESCE(${companyFinancialsTable.totalEquity}, EXCLUDED.total_equity)`,
            totalDebt: sql`COALESCE(${companyFinancialsTable.totalDebt}, EXCLUDED.total_debt)`,
            cfo: sql`COALESCE(${companyFinancialsTable.cfo}, EXCLUDED.cfo)`,
            cfi: sql`COALESCE(${companyFinancialsTable.cfi}, EXCLUDED.cfi)`,
            cff: sql`COALESCE(${companyFinancialsTable.cff}, EXCLUDED.cff)`,
            eps: sql`COALESCE(${companyFinancialsTable.eps}, EXCLUDED.eps)`,
            pe: sql`COALESCE(${companyFinancialsTable.pe}, EXCLUDED.pe)`,
            pb: sql`COALESCE(${companyFinancialsTable.pb}, EXCLUDED.pb)`,
            roe: sql`COALESCE(${companyFinancialsTable.roe}, EXCLUDED.roe)`,
            roa: sql`COALESCE(${companyFinancialsTable.roa}, EXCLUDED.roa)`,
            source: sql`CASE WHEN POSITION('manual_csv' IN ${companyFinancialsTable.source}) > 0 THEN ${companyFinancialsTable.source} ELSE ${companyFinancialsTable.source} || '+manual_csv' END`,
            updatedAt: new Date(),
          },
        });
    }
  });
  return rows.length;
}
