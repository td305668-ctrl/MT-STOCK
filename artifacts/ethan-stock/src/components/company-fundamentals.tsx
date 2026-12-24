import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import {
  getCompanyFundamentals,
  getGetCompanyFundamentalsQueryKey,
  useGetCompanyFundamentals,
} from "@workspace/api-client-react";
import type {
  CompanyFinancial,
  CompanyFundamentalsResponse,
} from "@workspace/api-client-react";

type PeriodType = "quarter" | "year";

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function formatNumber(value: unknown, digits = 1) {
  if (!isFiniteNumber(value)) return "—";
  try {
    return new Intl.NumberFormat("vi-VN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return "—";
  }
}

function formatBillions(value: number | null | undefined) {
  return !isFiniteNumber(value)
    ? "Chưa có dữ liệu BCTC"
    : `${formatNumber(value / 1_000_000_000)} tỷ`;
}

function formatRatio(value: number | null | undefined, suffix = "") {
  return !isFiniteNumber(value)
    ? "Chưa có dữ liệu BCTC"
    : `${formatNumber(value, 2)}${suffix}`;
}

function formatProfileNumber(value: number | null | undefined) {
  return !isFiniteNumber(value) ? "Chưa có dữ liệu" : formatNumber(value, 0);
}

export function CompanyFundamentalsPanel({ symbol }: { symbol: string }) {
  const queryClient = useQueryClient();
  const safeSymbol = typeof symbol === "string" ? symbol.trim().toUpperCase() : "";
  const [periodType, setPeriodType] = useState<PeriodType>("quarter");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const query = useGetCompanyFundamentals(safeSymbol, undefined, {
    query: {
      enabled: Boolean(safeSymbol),
      staleTime: 5 * 60 * 1000,
    },
  });
  const data = query.data as CompanyFundamentalsResponse | undefined;
  const rawProfile: unknown = data?.profile;
  const profile =
    rawProfile && typeof rawProfile === "object" && !Array.isArray(rawProfile)
      ? (rawProfile as CompanyFundamentalsResponse["profile"])
      : null;
  const companyName =
    typeof profile?.companyName === "string" && profile.companyName.trim()
      ? profile.companyName
      : profile
        ? "Chưa có dữ liệu Hồ sơ doanh nghiệp"
        : safeSymbol;
  const exchange =
    typeof profile?.exchange === "string" && profile.exchange.trim()
      ? profile.exchange
      : "Chưa có dữ liệu";
  const industry =
    typeof profile?.industry === "string" && profile.industry.trim()
      ? profile.industry
      : "Chưa có dữ liệu";
  const financialRows = Array.isArray(data?.financials)
    ? data.financials.filter(
        (row): row is CompanyFinancial =>
          Boolean(row) &&
          typeof row === "object" &&
          typeof row.period === "string" &&
          (row.periodType === "quarter" || row.periodType === "year"),
      )
    : [];
  const periods = financialRows
    .filter((row) => row.periodType === periodType)
    .sort((left, right) => right.period.localeCompare(left.period));
  const messages = Array.isArray(data?.messages)
    ? data.messages.filter((message): message is string => typeof message === "string")
    : [];

  const refreshData = async () => {
    if (!safeSymbol || refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const refreshed = await getCompanyFundamentals(safeSymbol, { refresh: "true" });
      if (!refreshed || typeof refreshed !== "object") {
        throw new Error("Invalid company fundamentals response.");
      }
      queryClient.setQueryData(
        getGetCompanyFundamentalsQueryKey(safeSymbol),
        refreshed,
      );
    } catch {
      setRefreshError("Không thể cập nhật dữ liệu lúc này.");
    } finally {
      setRefreshing(false);
    }
  };

  const metric = (
    row: CompanyFinancial,
    key: "revenue" | "netProfit" | "totalAssets" | "totalEquity",
  ) => formatBillions(row[key]);

  return (
    <section
      className="panel company-fundamentals-panel"
      data-testid="panel-company-fundamentals"
    >
      <div className="detail-section-head company-fundamentals-head">
        <div>
          <span className="eyebrow">HỒ SƠ &amp; BCTC</span>
          <h2>{companyName}</h2>
        </div>
        <button
          className="company-refresh-button"
          type="button"
          data-testid="button-refresh-company-data"
          onClick={() => void refreshData()}
          disabled={refreshing || !safeSymbol}
          aria-label="Cập nhật dữ liệu doanh nghiệp"
        >
          <RefreshCw size={13} className={refreshing ? "is-spinning" : ""} />
          {refreshing ? "Đang cập nhật" : "Cập nhật dữ liệu"}
        </button>
      </div>

      {query.isLoading && !data ? (
        <div className="company-fundamentals-empty" data-testid="status-company-loading">
          Đang tải hồ sơ doanh nghiệp và BCTC…
        </div>
      ) : (
        <>
          {profile ? (
            <div className="company-profile-grid" data-testid="data-company-profile">
              <div>
                <span>Sàn</span>
                <b>{exchange}</b>
              </div>
              <div>
                <span>Ngành</span>
                <b>{industry}</b>
              </div>
              <div>
                <span>Vốn điều lệ</span>
                <b>
                  {!isFiniteNumber(profile.charterCapital)
                    ? "Chưa có dữ liệu"
                    : `${formatNumber(profile.charterCapital / 1_000_000_000, 0)} tỷ đồng`}
                </b>
              </div>
              <div>
                <span>Cổ phiếu lưu hành</span>
                <b>{formatProfileNumber(profile.listedShares)}</b>
              </div>
              {typeof profile.subIndustry === "string" && profile.subIndustry.trim() && (
                <div>
                  <span>Ngành phụ</span>
                  <b>{profile.subIndustry}</b>
                </div>
              )}
              {typeof profile.website === "string" && profile.website.trim() && (
                <div className="company-profile-wide">
                  <span>Website</span>
                  <b>{profile.website}</b>
                </div>
              )}
              {typeof profile.description === "string" && profile.description.trim() && (
                <p className="company-profile-description company-profile-wide">
                  {profile.description}
                </p>
              )}
            </div>
          ) : (
            <div className="company-fundamentals-empty" data-testid="status-company-profile-missing">
              Chưa có dữ liệu Hồ sơ doanh nghiệp.
            </div>
          )}

          <div className="company-financials-toolbar">
            <div>
              <span className="eyebrow">CHỈ TIÊU CƠ BẢN</span>
              <strong>Báo cáo tài chính</strong>
            </div>
            <div className="chart-tabs" role="group" aria-label="Loại kỳ báo cáo">
              {(["quarter", "year"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  className={`chart-tab ${periodType === type ? "active" : ""}`}
                  data-testid={`button-company-period-${type}`}
                  aria-pressed={periodType === type}
                  onClick={() => setPeriodType(type)}
                >
                  {type === "quarter" ? "Quý" : "Năm"}
                </button>
              ))}
            </div>
          </div>

          {periods.length ? (
            <div className="company-financials-table-wrap" data-testid="table-company-financials">
              <table className="company-financials-table">
                <thead>
                  <tr>
                    <th>Kỳ</th>
                    <th>Doanh thu</th>
                    <th>LNST</th>
                    <th>Tài sản</th>
                    <th>Vốn chủ</th>
                    <th>P/E</th>
                    <th>P/B</th>
                    <th>ROE</th>
                    <th>ROA</th>
                  </tr>
                </thead>
                <tbody>
                  {periods.map((row) => (
                    <tr key={`${row.periodType}-${row.period}`}>
                      <th scope="row">{row.period}</th>
                      <td>{metric(row, "revenue")}</td>
                      <td>{metric(row, "netProfit")}</td>
                      <td>{metric(row, "totalAssets")}</td>
                      <td>{metric(row, "totalEquity")}</td>
                      <td>{formatRatio(row.pe)}</td>
                      <td>{formatRatio(row.pb)}</td>
                      <td>{formatRatio(row.roe, "%")}</td>
                      <td>{formatRatio(row.roa, "%")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="company-fundamentals-empty" data-testid="status-company-financials-missing">
              Chưa có dữ liệu BCTC cho kỳ {periodType === "quarter" ? "quý" : "năm"}.
            </div>
          )}
        </>
      )}

      {messages.map((message, index) => (
        <p className="company-fundamentals-message" key={`${message}-${index}`} role="status">
          {message}
        </p>
      ))}
      {query.isError && data && (
        <p className="company-fundamentals-message" role="status">
          Không thể tải dữ liệu mới; đang hiển thị dữ liệu đã lưu.
        </p>
      )}
      {query.isError && !data && (
        <p className="company-fundamentals-message" role="alert">
          Không thể tải hồ sơ doanh nghiệp và BCTC.
        </p>
      )}
      {refreshError && (
        <p className="company-fundamentals-message" role="alert">
          {refreshError}
        </p>
      )}
    </section>
  );
}
