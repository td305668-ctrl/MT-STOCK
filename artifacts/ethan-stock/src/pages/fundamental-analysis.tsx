import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getCompanyFundamentals,
  getGetCompanyFundamentalsQueryKey,
  getGetStockHistoryQueryKey,
  getGetStocksQueryKey,
  importCompanyFinancialCsv,
  useGetCompanyFundamentals,
  useGetStockHistory,
  useGetStocks,
} from "@workspace/api-client-react";
import type {
  CompanyFinancial,
  CompanyFundamentalsResponse,
  CompanyProfile,
  GetStocksParams,
  StockListItem,
} from "@workspace/api-client-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertCircle, Building2, FileUp, RefreshCw, Search } from "lucide-react";

type PeriodType = "quarter" | "year";
type NumericField = "revenue" | "netProfit" | "totalAssets" | "totalEquity" | "totalDebt" | "eps" | "pe" | "pb" | "roe" | "roa";

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function safeText(value: unknown, fallback = "—"): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function numberText(value: unknown, digits = 1): string {
  if (!isFiniteNumber(value)) return "—";
  return new Intl.NumberFormat("vi-VN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function amountText(value: unknown): string {
  if (!isFiniteNumber(value)) return "—";
  return `${numberText(value / 1_000_000_000, 1)} tỷ`;
}

function percentText(value: unknown, digits = 1): string {
  return isFiniteNumber(value) ? `${numberText(value, digits)}%` : "—";
}

function inputNumber(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function vietnamDateString(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

function sourceLabel(source: string): string {
  const labels: Record<string, string> = {
    kbsec_public_json: "KB Securities",
    cafef_public_api: "CafeF",
    manual_csv: "CSV thủ công",
    ssi_fastconnect: "SSI FastConnect",
  };
  return labels[source] ?? source;
}

function errorText(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === "object" && "error" in data) {
      const message = (data as { error?: unknown }).error;
      if (typeof message === "string" && message.trim()) return message;
    }
  }
  return fallback;
}

function growth(current: unknown, previous: unknown): number | null {
  if (!isFiniteNumber(current) || !isFiniteNumber(previous) || previous === 0) return null;
  const result = ((current - previous) / Math.abs(previous)) * 100;
  return Number.isFinite(result) ? result : null;
}

const DISPLAY_COUNT = 5;

function periodNumber(row: CompanyFinancial) {
  const [year, quarter] = row.period.split("-Q");
  return row.periodType === "quarter" ? Number(year) * 4 + Number(quarter) : Number(year);
}

function validRows(value: unknown): CompanyFinancial[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is CompanyFinancial =>
    Boolean(row) &&
    typeof row === "object" &&
    typeof row.period === "string" &&
    (row.periodType === "quarter" || row.periodType === "year"),
  );
}

function validProfile(value: unknown): CompanyProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as CompanyProfile;
}

function Field({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return <div className="fundamental-profile-field" data-testid={testId}>
    <span>{label}</span>
    <strong>{value}</strong>
  </div>;
}

function MetricGroup({
  title,
  items,
}: {
  title: string;
  items: { label: string; value: string; note?: string; progress?: number | null }[];
}) {
  return <section className="fundamental-metric-group" data-testid={`group-${title.toLowerCase()}`}>
    <h3>{title}</h3>
    <div className="fundamental-metric-list">
      {items.map((item) => <div className="fundamental-metric" key={item.label} data-testid={`metric-${item.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>
        <span>{item.label}</span>
        <strong>{item.value}</strong>
        {(item.note || isFiniteNumber(item.progress)) && <div className="fundamental-metric-support">
          {isFiniteNumber(item.progress) && <span className="fundamental-metric-progress" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} /></span>}
          {item.note && <small>{item.note}</small>}
        </div>}
      </div>)}
    </div>
  </section>;
}

function FinancialTable({
  columns,
  rows,
  testId,
}: {
  columns: { label: string; value: (row: CompanyFinancial, index: number) => string }[];
  rows: CompanyFinancial[];
  testId: string;
}) {
  return rows.length ? <div className="fundamental-table-scroll" data-testid={testId}>
      <table className="fundamental-table">
        <thead><tr><th>Kỳ</th>{columns.map((column) => <th key={column.label}>{column.label}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={`${row.periodType}-${row.period}`} data-testid={`row-${testId}-${row.period}`}>
          <th scope="row">{row.period}</th>
          {columns.map((column) => <td key={column.label}>{column.value(row, index)}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <div className="fundamental-empty" data-testid={`empty-${testId}`}>Chưa có dữ liệu BCTC cho kỳ đã chọn.</div>;
}

export default function FundamentalAnalysisPage() {
  const queryClient = useQueryClient();
  const csvFileInput = useRef<HTMLInputElement>(null);
  const [symbol, setSymbol] = useState("FPT");
  const [search, setSearch] = useState("");
  const [periodType, setPeriodType] = useState<PeriodType>("quarter");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvFeedback, setCsvFeedback] = useState<{
    kind: "status" | "error" | "success";
    text: string;
  } | null>(null);
  const [valuationDraft, setValuationDraft] = useState<{
    key: string;
    eps: string;
    bvps: string;
    sharePrice: string;
    growth: string;
    wacc: string;
    targetPe: string;
  } | null>(null);
  const stockParams: GetStocksParams = useMemo(
    () => ({ search: search.trim() || undefined, limit: search.trim() ? 8 : 50 }),
    [search],
  );
  const stockQuery = useGetStocks(stockParams, {
    query: {
      enabled: true,
      queryKey: getGetStocksQueryKey(stockParams),
    },
  });
  const safeSymbol = symbol.trim().toUpperCase();
  const fundamentalsQuery = useGetCompanyFundamentals(safeSymbol, undefined, {
    query: {
      enabled: Boolean(safeSymbol),
      queryKey: getGetCompanyFundamentalsQueryKey(safeSymbol),
      staleTime: 5 * 60 * 1000,
    },
  });
  const historyQuery = useGetStockHistory(safeSymbol, "1d", undefined, {
    query: {
      enabled: Boolean(safeSymbol),
      queryKey: getGetStockHistoryQueryKey(safeSymbol, "1d", undefined),
      staleTime: 5 * 60 * 1000,
      retry: false,
    },
  });
  const response = fundamentalsQuery.data as CompanyFundamentalsResponse | undefined;
  const profile = validProfile(response?.profile);
  const allFinancials = validRows(response?.financials);
  const selectedRows = useMemo(
    () => allFinancials
      .filter((row) => row.periodType === periodType)
      .sort((a, b) => periodNumber(a) - periodNumber(b))
      .slice(-(DISPLAY_COUNT + 1)),
    [allFinancials, periodType],
  );
  const periods = selectedRows.map((row, index) => {
    const previous = selectedRows[index - 1];
    const prior = previous && periodNumber(row) - periodNumber(previous) === 1 ? previous : undefined;
    return {
      ...row,
      revenueGrowth: growth(row.revenue, prior?.revenue),
      netProfitGrowth: growth(row.netProfit, prior?.netProfit),
      equityGrowth: growth(row.totalEquity, prior?.totalEquity),
    };
  });
  const latestRows = periods.slice(-DISPLAY_COUNT);
  const latest = latestRows[latestRows.length - 1];
  const vietnamToday = vietnamDateString();
  const latestSsiClose = historyQuery.data?.source === "ssi_fastconnect"
    ? historyQuery.data.bars
      .slice()
      .reverse()
      .find((bar) =>
        typeof bar.time === "string" &&
        bar.time.slice(0, 10) < vietnamToday &&
        isFiniteNumber(bar.close),
      )?.close ?? null
    : null;
  const chartRows = useMemo(() => latestRows.map((row) => {
    return {
      period: row.period,
      revenue: isFiniteNumber(row.revenue) ? row.revenue / 1_000_000_000 : null,
      netProfit: isFiniteNumber(row.netProfit) ? row.netProfit / 1_000_000_000 : null,
      netProfitGrowth: row.netProfitGrowth,
      totalAssets: isFiniteNumber(row.totalAssets) ? row.totalAssets / 1_000_000_000 : null,
      totalEquity: isFiniteNumber(row.totalEquity) ? row.totalEquity / 1_000_000_000 : null,
      equityGrowth: row.equityGrowth,
    };
  }), [latestRows]);
  const consolidatedSources = [...new Set([
    profile?.source,
    ...selectedRows.map((row) => row.source),
    latestSsiClose !== null ? historyQuery.data?.source : undefined,
  ].filter((source): source is string => typeof source === "string" && Boolean(source.trim())))]
    .map(sourceLabel);
  const stockOptions = Array.isArray(stockQuery.data) ? stockQuery.data as StockListItem[] : [];
  const matchingStock = stockOptions.find((stock) => stock.symbol === safeSymbol);
  const annualEps = [...allFinancials]
    .filter((row) => row.periodType === "year" && isFiniteNumber(row.eps))
    .sort((left, right) => right.period.localeCompare(left.period))[0]?.eps;
  const valuationEps = isFiniteNumber(annualEps) ? annualEps : latest?.eps;
  const valuationBvps =
    isFiniteNumber(latest?.totalEquity) &&
    latest.totalEquity > 0 &&
    isFiniteNumber(profile?.listedShares) &&
    profile.listedShares > 0
      ? latest.totalEquity / profile.listedShares
      : null;
  const valuationPrice = isFiniteNumber(latestSsiClose) ? latestSsiClose : null;
  const valuationKey = `${safeSymbol}:${latest?.period ?? "none"}:${periodType}`;
  const valuationValues =
    valuationDraft?.key === valuationKey
      ? valuationDraft
      : {
          key: valuationKey,
          eps: isFiniteNumber(valuationEps) ? String(valuationEps) : "",
          bvps: isFiniteNumber(valuationBvps) ? String(valuationBvps) : "",
          sharePrice: isFiniteNumber(valuationPrice) ? String(valuationPrice) : "",
          growth: "5",
          wacc: "10",
          targetPe: "15",
        };
  const epsInput = inputNumber(valuationValues.eps);
  const growthInput = inputNumber(valuationValues.growth);
  const waccInput = inputNumber(valuationValues.wacc);
  const targetPeInput = inputNumber(valuationValues.targetPe);
  const priceInput = inputNumber(valuationValues.sharePrice);
  const peFairValue =
    epsInput != null && epsInput > 0 && targetPeInput != null && targetPeInput > 0
      ? epsInput * targetPeInput
      : null;
  const dcfFairValue = (() => {
    if (
      epsInput == null || epsInput <= 0 ||
      growthInput == null || growthInput <= -100 ||
      growthInput > 100 ||
      waccInput == null || waccInput < 0 ||
      waccInput > 100 ||
      targetPeInput == null || targetPeInput <= 0
    ) return null;
    const growthRate = growthInput / 100;
    const discountRate = waccInput / 100;
    if (discountRate <= -1) return null;
    let presentValue = 0;
    let yearFiveEps = epsInput;
    for (let year = 1; year <= 5; year += 1) {
      yearFiveEps *= 1 + growthRate;
      presentValue += yearFiveEps / (1 + discountRate) ** year;
    }
    const terminalValue = yearFiveEps * targetPeInput;
    const result = presentValue + terminalValue / (1 + discountRate) ** 5;
    return Number.isFinite(result) && result > 0 ? result : null;
  })();
  const marginOfSafety = (fairValue: number | null) =>
    fairValue != null && fairValue > 0 && priceInput != null && priceInput >= 0
      ? ((fairValue - priceInput) / fairValue) * 100
      : null;

  const refreshData = async () => {
    if (!safeSymbol || refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const refreshed = await getCompanyFundamentals(safeSymbol, { refresh: "true" });
      if (!refreshed || typeof refreshed !== "object") throw new Error("Invalid response");
      queryClient.setQueryData(getGetCompanyFundamentalsQueryKey(safeSymbol), refreshed);
    } catch {
      setRefreshError("Không thể cập nhật dữ liệu doanh nghiệp. Dữ liệu đã lưu vẫn được giữ nguyên.");
    } finally {
      setRefreshing(false);
    }
  };

  const updateValuation = (
    field: "eps" | "bvps" | "sharePrice" | "growth" | "wacc" | "targetPe",
    value: string,
  ) => {
    setValuationDraft({ ...valuationValues, [field]: value });
  };

  const importCsv = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setCsvFeedback(null);
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setCsvFeedback({ kind: "error", text: "Chỉ nhận tệp .csv." });
      return;
    }
    if (file.size > 90_000) {
      setCsvFeedback({ kind: "error", text: "Tệp CSV vượt quá giới hạn 90 KB." });
      return;
    }

    setCsvImporting(true);
    setCsvFeedback({ kind: "status", text: "Đang đọc và kiểm tra tệp CSV…" });
    try {
      const csv = await file.text();
      if (!csv.trim()) {
        setCsvFeedback({ kind: "error", text: "Tệp CSV không có nội dung." });
        return;
      }
      setCsvFeedback({
        kind: "status",
        text: "Đang kiểm tra mã, kỳ báo cáo, tiêu đề và chỉ tiêu…",
      });
      const result = await importCompanyFinancialCsv(safeSymbol, { csv });
      await queryClient.invalidateQueries({
        queryKey: getGetCompanyFundamentalsQueryKey(safeSymbol),
      });
      const rejected = result.rejectedRows
        .slice(0, 3)
        .map((row) => `Hàng ${row.row}: ${row.message}`)
        .join(" ");
      const remainingRejected = Math.max(0, result.rejectedRows.length - 3);
      setCsvFeedback({
        kind: result.rejectedRows.length ? "status" : "success",
        text: !result.importedRows && !result.rejectedRows.length
          ? "CSV hợp lệ nhưng không có hàng dữ liệu để nhập."
          : result.rejectedRows.length
          ? `PostgreSQL đã xác nhận ${result.importedRows} hàng; ${result.rejectedRows.length} hàng bị từ chối. ${rejected}${remainingRejected ? ` Còn ${remainingRejected} hàng bị từ chối.` : ""}`
          : `PostgreSQL đã xác nhận nhập ${result.importedRows} hàng cho ${result.symbol}.`,
      });
    } catch (error) {
      setCsvFeedback({
        kind: "error",
        text: errorText(
          error,
          "Không thể xác nhận dữ liệu đã lưu. Chưa ghi nhận kết quả nhập; hãy thử lại.",
        ),
      });
    } finally {
      setCsvImporting(false);
    }
  };

  const metricFor = (field: NumericField, mode: "ratio" | "amount" | "number" = "ratio") => {
    const raw = latest?.[field];
    if (mode === "amount") return amountText(raw);
    if (mode === "number") return numberText(raw, 0);
    return numberText(raw, 2);
  };
  const netMargin = latest && isFiniteNumber(latest.netProfit) && isFiniteNumber(latest.revenue) && latest.revenue !== 0
    ? (latest.netProfit / latest.revenue) * 100 : null;
  const turnoverResult = latest && isFiniteNumber(latest.revenue) && isFiniteNumber(latest.totalAssets) && latest.totalAssets > 0
    ? latest.revenue / latest.totalAssets : null;
  const assetTurnover = isFiniteNumber(turnoverResult) ? turnoverResult : null;
  const debtEquityResult = latest && isFiniteNumber(latest.totalDebt) && isFiniteNumber(latest.totalEquity) && latest.totalEquity > 0
    ? latest.totalDebt / latest.totalEquity : null;
  const debtEquity = isFiniteNumber(debtEquityResult) ? debtEquityResult : null;
  const debtAssetsResult = latest && isFiniteNumber(latest.totalDebt) && isFiniteNumber(latest.totalAssets) && latest.totalAssets > 0
    ? (latest.totalDebt / latest.totalAssets) * 100 : null;
  const debtAssets = isFiniteNumber(debtAssetsResult) ? debtAssetsResult : null;

  const revenueGrowth = latest?.revenueGrowth ?? null;
  const profitGrowth = latest?.netProfitGrowth ?? null;
  const equityGrowth = latest?.equityGrowth ?? null;
  const relativeWidth = (value: unknown, values: unknown[]) => {
    if (!isFiniteNumber(value)) return null;
    const maxMagnitude = values.reduce<number>((max, item) =>
      isFiniteNumber(item) ? Math.max(max, Math.abs(item)) : max, 0);
    if (!Number.isFinite(maxMagnitude) || maxMagnitude === 0) return 0;
    const width = (Math.abs(value) / maxMagnitude) * 100;
    return Number.isFinite(width) ? Math.max(0, Math.min(100, width)) : null;
  };
  const historicalWidth = (field: NumericField) =>
    relativeWidth(latest?.[field], latestRows.map((row) => row[field]));
  const derivedNetMargins = latestRows.map((row) =>
    isFiniteNumber(row.netProfit) && isFiniteNumber(row.revenue) && row.revenue !== 0
      ? (row.netProfit / row.revenue) * 100
      : null);
  const derivedDebtEquity = latestRows.map((row) =>
    isFiniteNumber(row.totalDebt) && isFiniteNumber(row.totalEquity) && row.totalEquity > 0
      ? row.totalDebt / row.totalEquity
      : null);
  const derivedDebtAssets = latestRows.map((row) =>
    isFiniteNumber(row.totalDebt) && isFiniteNumber(row.totalAssets) && row.totalAssets > 0
      ? (row.totalDebt / row.totalAssets) * 100
      : null);

  return <main className="content fundamental-page" data-testid="page-fundamental-analysis">
    <div className="fundamental-terminal-bar">
      <div className="fundamental-terminal-row">
        <label className="fundamental-terminal-search">
          <Search size={15} aria-hidden="true" />
          <input
            className="fundamental-search"
            data-testid="input-fundamental-symbol"
            value={search}
            onChange={(event) => setSearch(event.target.value.toUpperCase())}
            onKeyDown={(event) => {
              if (event.key === "Enter" && search.trim()) {
                setSymbol(search.trim().toUpperCase());
                setSearch("");
                setRefreshError(null);
              }
            }}
            placeholder="Tìm mã hoặc tên doanh nghiệp"
            aria-label="Tìm mã cổ phiếu"
          />
        </label>
        <div className="fundamental-terminal-identity" data-testid="text-selected-symbol" aria-label={`Mã đang xem ${safeSymbol || "chưa chọn"}`}>
          <h1 className="fundamental-terminal-ticker">{safeSymbol || "—"}</h1>
          <span className="fundamental-terminal-company">{safeText(matchingStock?.companyName ?? profile?.shortName ?? profile?.companyName, "Chọn mã để xem dữ liệu")}</span>
          <span className="fundamental-exchange">{safeText(profile?.exchange ?? matchingStock?.exchange)}</span>
        </div>
        <div className="fundamental-terminal-meta">
          <small>Cập nhật: {safeText(latest?.updatedAt ?? profile?.updatedAt, "—")}</small>
        </div>
        <div className="fundamental-terminal-actions">
          <div className="fundamental-period-toggle" role="group" aria-label="Loại kỳ báo cáo">
            {(["quarter", "year"] as const).map((type) => <button type="button" key={type} className={periodType === type ? "active" : ""} data-testid={`button-period-${type}`} aria-pressed={periodType === type} onClick={() => setPeriodType(type)}>{type === "quarter" ? "Theo quý" : "Theo năm"}</button>)}
          </div>
          <button type="button" className="btn fundamental-refresh" data-testid="button-refresh-fundamentals" onClick={() => void refreshData()} disabled={!safeSymbol || refreshing}>
            <RefreshCw size={14} className={refreshing ? "fundamental-spin" : ""} />
            {refreshing ? "Đang cập nhật" : "Cập nhật dữ liệu"}
          </button>
          <input
            ref={csvFileInput}
            className="fundamental-file-input"
            type="file"
            accept=".csv,text/csv"
            data-testid="input-fundamental-csv"
            onChange={(event) => void importCsv(event)}
            aria-label="Chọn tệp CSV chỉ tiêu tài chính"
          />
          <button
            type="button"
            className="btn fundamental-csv-button"
            data-testid="button-import-fundamental-csv"
            onClick={() => csvFileInput.current?.click()}
            disabled={!safeSymbol || csvImporting}
          >
            <FileUp size={14} />
            {csvImporting ? "Đang nhập CSV" : "Nhập CSV"}
          </button>
        </div>
      </div>
      <section className="fundamental-selector" aria-label="Mã cổ phiếu có sẵn">
        <div className="fundamental-stock-options" data-testid="list-fundamental-stocks">
          {stockQuery.isLoading ? <div className="fundamental-option-note">Đang tải danh sách mã…</div>
            : stockQuery.isError ? <div className="fundamental-option-note fundamental-option-error">Không tải được danh sách mã. <button type="button" onClick={() => void stockQuery.refetch()} data-testid="button-retry-stock-search">Thử lại</button></div>
            : stockOptions.length ? stockOptions.slice(0, search.trim() ? 8 : 7).map((stock) => <button
              type="button"
              key={stock.symbol}
              className={`fundamental-stock-chip ${stock.symbol === safeSymbol ? "selected" : ""}`}
              data-testid={`button-select-symbol-${stock.symbol}`}
              aria-pressed={stock.symbol === safeSymbol}
              onClick={() => { setSymbol(stock.symbol); setSearch(""); setRefreshError(null); }}
            ><strong>{stock.symbol}</strong><span>{stock.exchange}</span></button>)
            : <div className="fundamental-option-note">Không tìm thấy mã phù hợp.</div>}
        </div>
      </section>
    </div>

    {refreshError && <div className="fundamental-alert" role="alert" data-testid="status-refresh-error"><AlertCircle size={15} />{refreshError}</div>}
    {csvFeedback && <div
      className={`fundamental-alert ${csvFeedback.kind === "error" ? "is-error" : ""}`}
      role={csvFeedback.kind === "error" ? "alert" : "status"}
      data-testid="status-csv-import"
    >{csvFeedback.text}</div>}
    {fundamentalsQuery.isLoading && !response ? <div className="fundamental-loading" data-testid="status-fundamentals-loading">
      <div className="fundamental-skeleton hero" /><div className="fundamental-skeleton" /><div className="fundamental-skeleton" />
    </div> : null}
    {fundamentalsQuery.isError && !response ? <div className="fundamental-alert is-error" role="alert" data-testid="status-fundamentals-error">
      <AlertCircle size={16} /><span>Không thể tải hồ sơ và báo cáo tài chính cho {safeSymbol || "mã đã chọn"}.</span>
      <button type="button" className="text-button" data-testid="button-retry-fundamentals" onClick={() => void fundamentalsQuery.refetch()}>Thử lại</button>
    </div> : null}
    {fundamentalsQuery.isError && response ? <div className="fundamental-alert" role="status" data-testid="status-fundamentals-stale">
      <AlertCircle size={15} />Không thể làm mới; đang hiển thị dữ liệu đã lưu gần nhất.
    </div> : null}

    {response && !fundamentalsQuery.isLoading && <>
      <section className="fundamental-company-banner" data-testid="data-company-profile">
        <div className="fundamental-company-mark"><Building2 size={19} /></div>
        <div className="fundamental-company-name">
          <h2>{safeText(profile?.companyName, "Chưa có dữ liệu Hồ sơ doanh nghiệp")}</h2>
          <div className="fundamental-tags"><span>{safeText(profile?.symbol, safeSymbol)}</span><span>{safeText(profile?.exchange)}</span><span>{safeText(profile?.industry)}</span></div>
        </div>
      </section>

      {!profile && <div className="fundamental-empty profile-missing" role="status" data-testid="status-company-profile-missing">Chưa có dữ liệu Hồ sơ doanh nghiệp. Các chỉ tiêu tài chính vẫn được hiển thị nếu đã có trong kho dữ liệu.</div>}
      {profile && <section className="fundamental-profile-strip">
        <Field label="Tên viết tắt" value={safeText(profile.shortName)} testId="field-company-short-name" />
        <Field label="Ngành phụ" value={safeText(profile.subIndustry)} testId="field-company-sub-industry" />
        <Field label="Vốn điều lệ" value={amountText(profile.charterCapital)} testId="field-company-charter-capital" />
        <Field label="CP lưu hành" value={isFiniteNumber(profile.listedShares) ? numberText(profile.listedShares, 0) : "—"} testId="field-company-listed-shares" />
        <Field label="Website" value={safeText(profile.website)} testId="field-company-website" />
      </section>}
      {typeof profile?.description === "string" && profile.description.trim() && <p className="fundamental-description" data-testid="text-company-description">{profile.description}</p>}

      {!allFinancials.length && <div className="fundamental-empty fundamental-no-financials" role="status" data-testid="status-financials-missing">Chưa có dữ liệu báo cáo tài chính được lưu cho {safeSymbol}.</div>}
      {allFinancials.length > 0 && !selectedRows.length && <div className="fundamental-empty fundamental-no-financials" role="status" data-testid="status-period-missing">Chưa có dữ liệu BCTC cho kỳ {periodType === "quarter" ? "quý" : "năm"}.</div>}

      <div className="fundamental-dashboard-grid">
        <div className="fundamental-main-column">
          <section className="fundamental-card" data-testid="card-income-statement">
            <header className="fundamental-card-head">
              <div><h2>Kết quả kinh doanh</h2></div>
              <span className="fundamental-unit">Tỷ đồng · kỳ gần nhất</span>
            </header>
            <div className="fundamental-kpi-strip">
              <div className="fundamental-kpi"><span>Doanh thu thuần</span><strong>{amountText(latest?.revenue)}</strong><small className={revenueGrowth !== null && revenueGrowth < 0 ? "down" : revenueGrowth !== null ? "up" : ""}>So với kỳ trước: {percentText(revenueGrowth)}</small></div>
              <div className="fundamental-kpi"><span>Lợi nhuận sau thuế</span><strong>{amountText(latest?.netProfit)}</strong><small className={profitGrowth !== null && profitGrowth < 0 ? "down" : profitGrowth !== null ? "up" : ""}>Tăng trưởng: {percentText(profitGrowth)}</small></div>
            </div>
            {chartRows.some((row) => row.revenue !== null || row.netProfit !== null) ? <div className="fundamental-chart-area">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartRows} margin={{ left: 8, right: 8, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#b9c4cd" strokeDasharray="3 4" opacity={0.35} />
                  <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fill: "#536273", fontSize: 12 }} />
                  <YAxis yAxisId="amount" domain={[0, "auto"]} tickLine={false} axisLine={false} tick={{ fill: "#536273", fontSize: 12 }} tickFormatter={(value: number) => Number.isFinite(value) ? numberText(value, 0) : "—"} width={72} />
                  <YAxis yAxisId="growth" orientation="right" domain={["auto", "auto"]} tickLine={false} axisLine={false} tick={{ fill: "#536273", fontSize: 12 }} tickFormatter={(value: number) => Number.isFinite(value) ? `${numberText(value, 0)}%` : "—"} width={48} />
                  <Tooltip formatter={(value: unknown, name: string) => [isFiniteNumber(value) ? name === "netProfitGrowth" ? percentText(value) : `${numberText(value, 1)} tỷ đồng` : "—", name === "revenue" ? "Doanh thu" : name === "netProfit" ? "LN sau thuế" : "Tăng trưởng LNST"]} labelStyle={{ color: "#243443", fontWeight: 600 }} contentStyle={{ border: "1px solid #cbd5dc", borderRadius: 5, fontSize: 12, background: "#fff", boxShadow: "0 4px 14px rgba(31,45,58,.08)" }} />
                  <Legend formatter={(value: string) => value === "revenue" ? "Doanh thu" : value === "netProfit" ? "LN sau thuế" : "Tăng trưởng LNST"} wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="amount" dataKey="revenue" name="revenue" fill="#334c65" radius={[3, 3, 0, 0]} maxBarSize={28} />
                  <Bar yAxisId="amount" dataKey="netProfit" name="netProfit" fill="#66727e" radius={[3, 3, 0, 0]} maxBarSize={28} />
                  <Line yAxisId="growth" type="monotone" dataKey="netProfitGrowth" name="netProfitGrowth" stroke="#059669" strokeWidth={2} dot={{ r: 3, fill: "#059669" }} activeDot={{ r: 4 }} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div> : <div className="fundamental-empty" data-testid="empty-fundamental-chart">Chưa đủ số liệu hữu hạn cho biểu đồ doanh thu và lợi nhuận.</div>}
            <div className="fundamental-chart-foot">Tăng trưởng LNST được tính từ kỳ liền trước khi dữ liệu hợp lệ.</div>
            <FinancialTable testId="table-income-statement" rows={[...latestRows].reverse()} columns={[
              { label: "Doanh thu", value: row => amountText(row.revenue) },
              { label: "Lợi nhuận ròng", value: row => amountText(row.netProfit) },
              { label: "Tăng trưởng LNST", value: (_, index) => percentText(latestRows[latestRows.length - 1 - index].netProfitGrowth) },
              { label: "EPS (đ)", value: row => numberText(row.eps, 0) },
            ]} />
          </section>

          <section className="fundamental-card" data-testid="card-balance-sheet">
            <header className="fundamental-card-head">
              <div><h2>Cân đối kế toán</h2></div>
              <span className="fundamental-unit">Tỷ đồng · kỳ gần nhất</span>
            </header>
            <div className="fundamental-kpi-strip">
              <div className="fundamental-kpi"><span>Tổng tài sản</span><strong>{amountText(latest?.totalAssets)}</strong><small>Giá trị theo kỳ báo cáo</small></div>
              <div className="fundamental-kpi"><span>Vốn chủ sở hữu</span><strong>{amountText(latest?.totalEquity)}</strong><small className={equityGrowth !== null && equityGrowth < 0 ? "down" : equityGrowth !== null ? "up" : ""}>So với kỳ trước: {percentText(equityGrowth)}</small></div>
            </div>
            {chartRows.some((row) => row.totalAssets !== null || row.totalEquity !== null) ? <div className="fundamental-chart-area">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartRows} margin={{ left: 8, right: 8, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#b9c4cd" strokeDasharray="3 4" opacity={0.35} />
                  <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fill: "#536273", fontSize: 12 }} />
                  <YAxis yAxisId="amount" domain={[0, "auto"]} tickLine={false} axisLine={false} tick={{ fill: "#536273", fontSize: 12 }} tickFormatter={(value: number) => Number.isFinite(value) ? numberText(value, 0) : "—"} width={72} />
                  <YAxis yAxisId="growth" orientation="right" domain={["auto", "auto"]} tickLine={false} axisLine={false} tick={{ fill: "#536273", fontSize: 12 }} tickFormatter={(value: number) => Number.isFinite(value) ? `${numberText(value, 0)}%` : "—"} width={48} />
                  <Tooltip formatter={(value: unknown, name: string) => [isFiniteNumber(value) ? name === "equityGrowth" ? percentText(value) : `${numberText(value, 1)} tỷ đồng` : "—", name === "totalAssets" ? "Tổng tài sản" : name === "totalEquity" ? "Vốn chủ sở hữu" : "Tăng trưởng vốn chủ"]} labelStyle={{ color: "#243443", fontWeight: 600 }} contentStyle={{ border: "1px solid #cbd5dc", borderRadius: 5, fontSize: 12, background: "#fff", boxShadow: "0 4px 14px rgba(31,45,58,.08)" }} />
                  <Legend formatter={(value: string) => value === "totalAssets" ? "Tổng tài sản" : value === "totalEquity" ? "Vốn chủ sở hữu" : "Tăng trưởng vốn chủ"} wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="amount" dataKey="totalAssets" name="totalAssets" fill="#334c65" radius={[3, 3, 0, 0]} maxBarSize={28} />
                  <Bar yAxisId="amount" dataKey="totalEquity" name="totalEquity" fill="#66727e" radius={[3, 3, 0, 0]} maxBarSize={28} />
                  <Line yAxisId="growth" type="monotone" dataKey="equityGrowth" name="equityGrowth" stroke="#059669" strokeWidth={2} dot={{ r: 3, fill: "#059669" }} activeDot={{ r: 4 }} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div> : <div className="fundamental-empty" data-testid="empty-balance-chart">Chưa đủ số liệu hữu hạn cho biểu đồ tài sản và vốn chủ.</div>}
            <div className="fundamental-chart-foot">Tăng trưởng vốn chủ được tính từ kỳ liền trước khi dữ liệu hợp lệ.</div>
            <FinancialTable testId="table-balance-sheet" rows={[...latestRows].reverse()} columns={[
              { label: "Tổng tài sản", value: row => amountText(row.totalAssets) },
              { label: "Nợ phải trả", value: row => amountText(row.totalDebt) },
              { label: "Vốn chủ sở hữu", value: row => amountText(row.totalEquity) },
              { label: "Tăng trưởng vốn chủ", value: (_, index) => percentText(latestRows[latestRows.length - 1 - index].equityGrowth) },
            ]} />
          </section>
          <section className="fundamental-card fundamental-cashflow" data-testid="panel-cash-flow">
            <header className="fundamental-card-head"><div><h2>Lưu chuyển tiền tệ</h2></div><span className="fundamental-unit">Tỷ đồng · kỳ gần nhất</span></header>
            {latestRows.some((row) => isFiniteNumber(row.cfo) || isFiniteNumber(row.cfi) || isFiniteNumber(row.cff))
              ? <FinancialTable testId="table-cash-flow" rows={[...latestRows].reverse()} columns={[
                  { label: "CFO · Kinh doanh", value: row => amountText(row.cfo) },
                  { label: "CFI · Đầu tư", value: row => amountText(row.cfi) },
                  { label: "CFF · Tài chính", value: row => amountText(row.cff) },
                ]} />
              : <div className="fundamental-cashflow-empty" data-testid="status-cash-flow-unavailable">
                  <span className="cashflow-rule" />
                  <div><strong>Chưa có dữ liệu lưu chuyển tiền tệ</strong><p>Chưa có giá trị CFO, CFI hoặc CFF cho kỳ đang chọn.</p></div>
                  <span className="cashflow-mark">—</span>
                </div>}
          </section>
        </div>

        <aside className="fundamental-side-column">
          <section className="fundamental-card fundamental-metrics-card" data-testid="panel-financial-metrics">
            <header className="fundamental-card-head"><div><h2>Chỉ tiêu tài chính</h2></div></header>
            {latest ? <div className="fundamental-metric-groups">
              <MetricGroup title="Định giá" items={[
                { label: "P/E", value: metricFor("pe"), progress: historicalWidth("pe") },
                { label: "P/B", value: metricFor("pb"), progress: historicalWidth("pb") },
                { label: "EPS", value: isFiniteNumber(latest.eps) ? `${numberText(latest.eps, 0)} đ` : "—", progress: historicalWidth("eps") },
                { label: "P/S", value: "—" },
              ]} />
              <MetricGroup title="Khả năng sinh lợi" items={[
                { label: "ROE", value: percentText(latest.roe, 2), progress: historicalWidth("roe") },
                { label: "ROA", value: percentText(latest.roa, 2), progress: historicalWidth("roa") },
                { label: "Biên lợi nhuận gộp", value: "—" },
                { label: "Biên lợi nhuận ròng", value: percentText(netMargin), progress: relativeWidth(netMargin, derivedNetMargins) },
              ]} />
              <MetricGroup title="Hiệu quả quản lý" items={[
                { label: "Vòng quay tài sản", value: assetTurnover === null ? "—" : `${numberText(assetTurnover, 2)}x`, progress: relativeWidth(assetTurnover, latestRows.map((row) => isFiniteNumber(row.revenue) && isFiniteNumber(row.totalAssets) && row.totalAssets > 0 ? row.revenue / row.totalAssets : null)) },
                { label: "ROIC", value: "—" },
              ]} />
              <MetricGroup title="Đòn bẩy" items={[
                { label: "Nợ / Vốn chủ", value: debtEquity === null ? "—" : `${numberText(debtEquity, 2)}x`, progress: relativeWidth(debtEquity, derivedDebtEquity) },
                { label: "Nợ / Tài sản", value: percentText(debtAssets), progress: relativeWidth(debtAssets, derivedDebtAssets) },
                { label: "Nợ phải trả", value: amountText(latest.totalDebt), progress: historicalWidth("totalDebt") },
              ]} />
            </div> : <div className="fundamental-empty">Chưa có chỉ tiêu tài chính cho kỳ này.</div>}
            <p className="fundamental-progress-note">Thanh thể hiện giá trị tương đối trong tối đa 5 kỳ đang hiển thị; không phải điểm chuẩn ngành. Chỉ tiêu thiếu dữ liệu được ký hiệu —.</p>
          </section>

          <section className="fundamental-card fundamental-valuation-card" data-testid="panel-quick-valuation">
            <header className="fundamental-card-head">
              <div><h2>Định giá nhanh</h2><small>Ước tính theo giả định người dùng</small></div>
              <span className="fundamental-period-tag">DCF / P/E</span>
            </header>
            <div className="fundamental-valuation-inputs">
              <label><span>EPS cơ sở (đ)</span><input
                type="number" min="0" step="any" value={valuationValues.eps}
                onChange={(event) => updateValuation("eps", event.target.value)}
                aria-label="EPS cơ sở"
              /></label>
              <div className="fundamental-valuation-reference" data-testid="text-valuation-bvps">
                <span>BVPS tham chiếu</span><strong>{isFiniteNumber(valuationBvps) ? `${numberText(valuationBvps, 0)} đ` : "Chưa có dữ liệu"}</strong>
              </div>
              <label><span>Giá hiện tại (đ)</span><input
                type="number" min="0" step="any" value={valuationValues.sharePrice}
                onChange={(event) => updateValuation("sharePrice", event.target.value)}
                aria-label="Giá cổ phiếu hiện tại"
                placeholder="Chưa có giá đóng cửa SSI"
              /></label>
              <label><span>Tăng trưởng EPS / năm (%)</span><input
                type="number" min="-99" max="100" step="0.1" value={valuationValues.growth}
                onChange={(event) => updateValuation("growth", event.target.value)}
                aria-label="Tăng trưởng EPS hằng năm"
              /></label>
              <label><span>WACC (%)</span><input
                type="number" min="0" max="100" step="0.1" value={valuationValues.wacc}
                onChange={(event) => updateValuation("wacc", event.target.value)}
                aria-label="WACC"
              /></label>
              <label><span>P/E mục tiêu</span><input
                type="number" min="0.1" max="1000" step="0.1" value={valuationValues.targetPe}
                onChange={(event) => updateValuation("targetPe", event.target.value)}
                aria-label="P/E mục tiêu"
              /></label>
            </div>
            <div className="fundamental-valuation-results">
              <div><span>Giá hợp lý P/E</span><strong data-testid="text-valuation-pe">{peFairValue != null ? `${numberText(peFairValue, 0)} đ` : "Chưa đủ dữ liệu hợp lệ"}</strong></div>
              <div><span>Biên an toàn P/E</span><strong data-testid="text-valuation-pe-margin">{percentText(marginOfSafety(peFairValue))}</strong></div>
              <div><span>Giá hợp lý DCF</span><strong data-testid="text-valuation-dcf">{dcfFairValue != null ? `${numberText(dcfFairValue, 0)} đ` : "Chưa đủ dữ liệu hợp lệ"}</strong></div>
              <div><span>Biên an toàn DCF</span><strong data-testid="text-valuation-dcf-margin">{percentText(marginOfSafety(dcfFairValue))}</strong></div>
            </div>
            <p className="fundamental-valuation-note">
              P/E = EPS × P/E mục tiêu. DCF dùng EPS năm gần nhất (nếu thiếu thì dùng kỳ đang chọn), chiết khấu 5 EPS năm tăng theo giả định và cộng giá trị cuối kỳ = EPS năm 5 × P/E mục tiêu. Biên an toàn = (giá hợp lý − giá hiện tại) / giá hợp lý. EPS/BVPS/giá chỉ điền khi có dữ liệu lưu; giả định ban đầu: tăng trưởng 5%, WACC 10%, P/E 15x.
            </p>
          </section>

          <section className="fundamental-card fundamental-summary-card" data-testid="panel-period-summary">
            <header className="fundamental-card-head"><div><h2>Kỳ gần nhất</h2></div><span className="fundamental-period-tag">{latest?.period ?? "—"}</span></header>
            <div className="fundamental-growth-list">
              <div><span>Doanh thu so với kỳ trước</span><strong className={revenueGrowth !== null && revenueGrowth < 0 ? "down" : revenueGrowth !== null ? "up" : ""}>{percentText(revenueGrowth)}</strong></div>
              <div><span>Lợi nhuận so với kỳ trước</span><strong className={profitGrowth !== null && profitGrowth < 0 ? "down" : profitGrowth !== null ? "up" : ""}>{percentText(profitGrowth)}</strong></div>
              <div><span>Số kỳ có dữ liệu</span><strong>{latestRows.length} / {DISPLAY_COUNT}</strong></div>
            </div>
            <p className="fundamental-summary-note">Tăng trưởng được tính từ hai kỳ liền trước cùng loại khi cả hai giá trị hữu hạn và mẫu số khác 0.</p>
          </section>

        </aside>
      </div>
      {Array.isArray(response.messages) && response.messages.filter((message) => typeof message === "string" && message.trim()).map((message, index) =>
        <p className="fundamental-message" key={`${message}-${index}`} data-testid={`text-fundamentals-message-${index}`}>{message}</p>)}
      <footer className="fundamental-disclaimer">Thông tin chỉ phục vụ tham khảo. Giá trị — biểu thị dữ liệu không có hoặc không đủ điều kiện tính toán; không thay thế tư vấn đầu tư.</footer>
    </>}
    <footer className="fundamental-source-footer" data-testid="text-fundamental-sources">
      <span>Nguồn dữ liệu</span>
      <span>{consolidatedSources.length ? consolidatedSources.join(" · ") : "Chưa ghi nhận dữ liệu nguồn."}</span>
    </footer>
  </main>;
}
