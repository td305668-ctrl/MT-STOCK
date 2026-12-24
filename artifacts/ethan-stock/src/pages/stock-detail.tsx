import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowLeft, ChartNoAxesCombined, RotateCcw } from 'lucide-react';
import { CandlestickSeries, HistogramSeries, LineSeries, createChart } from 'lightweight-charts';
import { getGetStockDetailQueryKey, useGetStockDetail } from '@workspace/api-client-react';
import type { StockDetail } from '@workspace/api-client-react';
import { CompanyFundamentalsPanel } from '../components/company-fundamentals';

const MISSING = 'Chưa có dữ liệu SSI';
const formatNumber = (value: unknown, digits = 0) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  try {
    return new Intl.NumberFormat('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  } catch {
    return '—';
  }
};
const formatPct = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? MISSING : `${value > 0 ? '+' : ''}${formatNumber(value, 2)}%`;
const formatPrice = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? MISSING : `${formatNumber(value)} đ`;
const changeClass = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '' : value >= 0 ? 'positive' : 'negative';
const displayText = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value : fallback;

type Point = { time: string; open: number; high: number; low: number; close: number; volume: number };
type LegendPoint = Point | null;
type CrosshairHandler = Parameters<ReturnType<typeof createChart>['subscribeCrosshairMove']>[0];
const EMPTY_BARS: Point[] = [];

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function chartTimeToDate(value: unknown): string | null {
  if (isIsoDate(value)) return value;
  if (!value || typeof value !== 'object') return null;
  const time = value as { year?: unknown; month?: unknown; day?: unknown };
  if (
    !Number.isInteger(time.year) ||
    !Number.isInteger(time.month) ||
    !Number.isInteger(time.day) ||
    typeof time.year !== 'number' ||
    typeof time.month !== 'number' ||
    typeof time.day !== 'number'
  ) {
    return null;
  }
  const date = `${String(time.year).padStart(4, '0')}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
  return isIsoDate(date) ? date : null;
}

function isValidPoint(value: unknown): value is Point {
  if (!value || typeof value !== 'object') return false;
  const point = value as Partial<Point>;
  return (
    isIsoDate(point.time) &&
    typeof point.open === 'number' &&
    Number.isFinite(point.open) &&
    typeof point.high === 'number' &&
    Number.isFinite(point.high) &&
    typeof point.low === 'number' &&
    Number.isFinite(point.low) &&
    typeof point.close === 'number' &&
    Number.isFinite(point.close) &&
    typeof point.volume === 'number' &&
    Number.isFinite(point.volume) &&
    point.volume >= 0 &&
    point.high >= Math.max(point.open, point.close) &&
    point.low <= Math.min(point.open, point.close) &&
    point.high >= point.low
  );
}

function DetailChart({ data, symbol }: { data?: StockDetail; symbol: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const maSeriesRef = useRef<ReturnType<ReturnType<typeof createChart>['addSeries']> | null>(null);
  const [showMa, setShowMa] = useState(true);
  const [period, setPeriod] = useState('All');
  const [point, setPoint] = useState<LegendPoint>(null);
  const [chartError, setChartError] = useState<string | null>(null);
  const bars = useMemo(() => {
    const rawBars: unknown[] = Array.isArray(data?.bars) ? data.bars : [];
    const deduplicated = new Map<string, Point>();
    for (const value of rawBars) {
      if (isValidPoint(value)) deduplicated.set(value.time, value);
    }
    return deduplicated.size
      ? [...deduplicated.values()].sort((left, right) => left.time.localeCompare(right.time))
      : EMPTY_BARS;
  }, [data?.bars]);
  const movingAverage = useMemo(() => bars.flatMap((bar, index) => {
    if (index < 19) return [];
    const window = bars.slice(index - 19, index + 1);
    const closes = window.map((item) => item.close);
    if (closes.some((value) => !Number.isFinite(value))) return [];
    const value = closes.reduce((total, close) => total + close, 0) / 20;
    return Number.isFinite(value) ? [{ time: bar.time, value }] : [];
  }), [bars]);

  useEffect(() => {
    const container = containerRef.current;
    const latest = bars[bars.length - 1] ?? null;
    setPoint(latest);
    setChartError(null);
    if (!container || !bars.length) return;

    let chart: ReturnType<typeof createChart> | null = null;
    let active = true;
    let crosshairHandler: CrosshairHandler | null = null;
    try {
      chart = createChart(container, {
        autoSize: true,
        layout: { background: { color: '#fff' }, textColor: '#817d76', fontFamily: 'IBM Plex Mono', fontSize: 10, attributionLogo: false },
        grid: { vertLines: { color: '#f5f3ef' }, horzLines: { color: '#eeece7' } },
        rightPriceScale: { borderColor: '#e9e5de', scaleMargins: { top: 0.08, bottom: 0.27 } },
        timeScale: { borderColor: '#e9e5de', minBarSpacing: 1, timeVisible: false },
        crosshair: { mode: 0, vertLine: { color: '#b92b35', labelBackgroundColor: '#b92b35' }, horzLine: { color: '#b92b35', labelBackgroundColor: '#b92b35' } },
        localization: { locale: 'vi-VN', priceFormatter: (value: number) => formatNumber(value) },
        handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
        handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: true },
      });
      chartRef.current = chart;
      const candles = chart.addSeries(CandlestickSeries, {
        upColor: '#3c8c68', downColor: '#b92b35', borderVisible: false,
        wickUpColor: '#3c8c68', wickDownColor: '#b92b35',
        priceFormat: { type: 'custom', minMove: 1, formatter: (value: number) => formatNumber(value) },
      });
      candles.setData(bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
      const ma = chart.addSeries(LineSeries, {
        color: '#c7903b', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      });
      ma.setData(movingAverage);
      ma.applyOptions({ visible: showMa });
      maSeriesRef.current = ma;
      const volume = chart.addSeries(HistogramSeries, {
        priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false,
      });
      volume.setData(bars.map((bar) => ({
        time: bar.time,
        value: bar.volume,
        color: bar.close >= bar.open ? 'rgba(60,140,104,.48)' : 'rgba(185,43,53,.42)',
      })));
      chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.78, bottom: 0.02 }, borderVisible: false });
      chart.timeScale().fitContent();
      crosshairHandler = (event) => {
        if (!active) return;
        try {
          if (!event.time) {
            setPoint(latest);
            return;
          }
          const candle = event.seriesData.get(candles) as Partial<Point> | undefined;
          const volumePoint = event.seriesData.get(volume) as { value?: unknown } | undefined;
          const candleDate = chartTimeToDate(candle?.time) ?? chartTimeToDate(event.time);
          const crosshairVolume =
            typeof volumePoint?.value === 'number' && Number.isFinite(volumePoint.value)
              ? volumePoint.value
              : latest?.volume ?? 0;
          const nextPoint = candleDate && isValidPoint({
            ...candle,
            time: candleDate,
            volume: crosshairVolume,
          })
            ? {
                ...(candle as Omit<Point, 'time' | 'volume'>),
                time: candleDate,
                volume: crosshairVolume,
              }
            : latest;
          setPoint(nextPoint);
        } catch {
          setPoint(latest);
        }
      };
      chart.subscribeCrosshairMove(crosshairHandler);
    } catch (error) {
      active = false;
      chartRef.current = null;
      maSeriesRef.current = null;
      try {
        chart?.remove();
      } catch {
        // A partially initialized chart can already have disposed its canvas.
      }
      console.error('Unable to initialize the SSI detail chart.', error);
      setChartError('Không thể khởi tạo biểu đồ SSI lúc này.');
      return;
    }

    return () => {
      active = false;
      if (chart && crosshairHandler) {
        try {
          chart.unsubscribeCrosshairMove(crosshairHandler);
        } catch {
          // Ignore callbacks from a chart that has already been disposed.
        }
      }
      if (chartRef.current === chart) chartRef.current = null;
      maSeriesRef.current = null;
      try {
        chart?.remove();
      } catch {
        // Avoid leaking teardown errors into React's global runtime handler.
      }
    };
  }, [bars, movingAverage]);

  useEffect(() => {
    try {
      maSeriesRef.current?.applyOptions({ visible: showMa });
    } catch {
      setChartError('Không thể cập nhật đường MA20 lúc này.');
    }
  }, [showMa]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || bars.length < 2) return;
    try {
      if (period === 'All') {
        chart.timeScale().fitContent();
        return;
      }
      const count = period === '1M' ? 21 : period === '3M' ? 63 : period === '6M' ? 126 : 252;
      const to = bars.length - 1;
      const from = Math.max(0, to - count);
      if (from < to) chart.timeScale().setVisibleLogicalRange({ from, to });
    } catch {
      setChartError('Không thể áp dụng khung thời gian đã chọn.');
    }
  }, [period, bars]);

  const activePoint = point ?? bars[bars.length - 1] ?? null;
  const chartDate = chartTimeToDate(activePoint?.time) ?? chartTimeToDate(data?.dataDate) ?? MISSING;
  const resetView = () => {
    try {
      chartRef.current?.timeScale().fitContent();
    } catch {
      setChartError('Không thể đặt lại khung biểu đồ lúc này.');
    }
    setPeriod('All');
  };
  return <section className="panel detail-chart-panel">
    <div className="detail-chart-toolbar">
      <div className="chart-tabs">{['1M', '3M', '6M', '1Y', 'All'].map((label) => <button key={label} className={`chart-tab ${period === label ? 'active' : ''}`} data-testid={`button-detail-range-${label}`} onClick={() => setPeriod(label)}>{label}</button>)}</div>
      <div className="detail-chart-actions">
        <button className={`chart-toggle ${showMa ? 'selected' : ''}`} data-testid="button-toggle-ma20" aria-pressed={showMa} onClick={() => setShowMa((value) => !value)}><i />MA20</button>
        <button className="chart-reset" data-testid="button-detail-reset-view" onClick={resetView}><RotateCcw size={13} /> Đặt lại khung</button>
      </div>
    </div>
    <div className="detail-chart-legend" data-testid="text-detail-ohlcv-legend">
      <span className="legend-time">{chartDate}</span>
      <span>O <b>{activePoint ? formatNumber(activePoint.open) : MISSING}</b></span>
      <span>H <b>{activePoint ? formatNumber(activePoint.high) : MISSING}</b></span>
      <span>L <b>{activePoint ? formatNumber(activePoint.low) : MISSING}</b></span>
      <span>C <b>{activePoint ? formatNumber(activePoint.close) : MISSING}</b></span>
      <span>KL <b>{activePoint ? formatNumber(activePoint.volume) : MISSING}</b></span>
    </div>
    {bars.length ? <div className="detail-chart-canvas" ref={containerRef} role="img" aria-label={`Biểu đồ nến và khối lượng ${symbol}`} /> :
      <div className="detail-no-bars"><ChartNoAxesCombined size={22} /><span>Chưa có chuỗi nến SSI để vẽ biểu đồ.</span></div>}
    {chartError && <div className="detail-chart-error" role="alert">{chartError}</div>}
    <div className="detail-chart-foot"><span><i className="chart-key candle-up" />Nến tăng <i className="chart-key candle-down" />Nến giảm <i className="chart-key volume-key" />Khối lượng {showMa && <><i className="chart-key ma-key" />MA20</>}</span><span>Di chuột để xem OHLCV · Kéo để dịch chuyển</span></div>
  </section>;
}

function StatLine({ label, value, testId, className = '' }: { label: string; value: string; testId: string; className?: string }) {
  return <div className="detail-stat-line" data-testid={testId}><span>{label}</span><b className={className}>{value}</b></div>;
}

export default function StockDetailPage() {
  const params = useParams<{ symbol: string }>();
  const symbol = (params.symbol ?? '').trim().toUpperCase();
  const query = useGetStockDetail(symbol, {
    query: { enabled: !!symbol, queryKey: getGetStockDetailQueryKey(symbol) },
  });
  const detail = query.data as StockDetail | undefined;
  const performance = detail?.performance;
  const unavailable = !detail;
  const stat = (value: number | null | undefined, suffix = '') =>
    value == null || !Number.isFinite(value) ? MISSING : `${formatNumber(value)}${suffix}`;
  const sourceDate = typeof detail?.dataDate === 'string' && isIsoDate(detail.dataDate)
    ? detail.dataDate
    : null;
  const dataDate = sourceDate ? sourceDate.split('-').reverse().join('/') : MISSING;
  const companyName = displayText(detail?.companyName, symbol || 'Mã cổ phiếu');
  const exchange = displayText(detail?.exchange, MISSING);

  return <main className="content detail-page">
    <div className="detail-topline">
      <Link href="/trading" className="detail-back" data-testid="link-back-technical"><ArrowLeft size={14} /> Phân tích kỹ thuật</Link>
      <span className="detail-terminal-label">MT STOCK / RESEARCH TERMINAL</span>
    </div>
    {query.isLoading ? <div className="detail-skeleton">
      <div className="skeleton loading-line" /><div className="skeleton loading-line" /><div className="skeleton detail-skeleton-chart" />
    </div> : <>
      {unavailable && <section className="notice detail-warning" role="status" data-testid="status-detail-unavailable">
        <span>{MISSING}. Các trường chưa có dữ liệu được giữ nguyên trạng thái.</span>
         <button className="text-button" data-testid="button-retry-detail" onClick={() => { void query.refetch().catch(() => undefined); }}>Thử lại</button>
      </section>}
      <header className="detail-header">
        <div>
          <div className="eyebrow">HỒ SƠ CỔ PHIẾU · {exchange}</div>
          <h1 className="detail-company">{companyName}</h1>
          <div className="detail-symbol-line"><strong>{symbol}</strong><span>{exchange}</span>{detail && <span className="detail-source"><i />SSI FASTCONNECT</span>}</div>
        </div>
        <div className="detail-close">
          <span>Giá đóng cửa gần nhất đã lưu</span>
          <b>{formatPrice(detail?.close)}</b>
          <strong className={changeClass(detail?.changePercent)}>{formatPct(detail?.changePercent)}</strong>
          <small>Ngày dữ liệu {dataDate} · Không phải báo giá trực tiếp</small>
        </div>
      </header>
      <div className="detail-workspace">
        <div className="detail-chart-column">
          <DetailChart data={detail} symbol={symbol} />
        </div>
        <aside className="detail-aside">
          <section className="panel detail-info-panel">
            <div className="detail-section-head"><div><span className="eyebrow">SSI · {dataDate}</span><h2>Thông tin phiên gần nhất</h2></div><span className="detail-aside-mark">01</span></div>
            <div className="detail-stat-list">
              <StatLine label="Mở cửa" value={stat(detail?.open, ' đ')} testId="text-detail-open" />
              <StatLine label="Cao nhất" value={stat(detail?.high, ' đ')} testId="text-detail-high" />
              <StatLine label="Thấp nhất" value={stat(detail?.low, ' đ')} testId="text-detail-low" />
              <StatLine label="Khối lượng" value={stat(detail?.volume)} testId="text-detail-volume" />
              <StatLine label="KL TB 20 phiên" value={stat(detail?.averageVolume20)} testId="text-detail-average-volume" />
            </div>
          </section>
          <section className="panel detail-info-panel detail-indicators">
            <div className="detail-section-head"><div><span className="eyebrow">CHỈ BÁO MÔ TẢ</span><h2>Động lượng</h2></div><span className="detail-aside-mark">02</span></div>
            <div className="detail-rsi"><div><span>RSI 14</span><b>{detail?.rsi14 == null || !Number.isFinite(detail.rsi14) ? MISSING : formatNumber(detail.rsi14, 1)}</b></div>{detail?.rsi14 != null && Number.isFinite(detail.rsi14) && <div className="rsi-scale"><i style={{ left: `${Math.max(0, Math.min(100, detail.rsi14))}%` }} /></div>}<small>Chỉ số mô tả từ dữ liệu phiên, không phải khuyến nghị.</small></div>
            <div className="detail-data-note"><span className="status-dot" />Chỉ hiển thị dữ liệu SSI đã lưu; các trường thiếu được giữ nguyên trạng thái.</div>
          </section>
          <section className="panel detail-performance">
            <div className="detail-section-head"><div><span className="eyebrow">HIỆU SUẤT THEO KỲ</span><h2>Biến động giá</h2></div><span>SSI</span></div>
            <div className="performance-grid">
              {[
                ['1 tuần', performance?.oneWeekPct], ['1 tháng', performance?.oneMonthPct],
                ['3 tháng', performance?.threeMonthsPct], ['6 tháng', performance?.sixMonthsPct],
                ['1 năm', performance?.oneYearPct],
              ].map(([label, value]) => <div className="performance-cell" key={String(label)}><span>{label}</span><b className={changeClass(value as number | null)}>{formatPct(value as number | null | undefined)}</b></div>)}
            </div>
          </section>
          <CompanyFundamentalsPanel symbol={symbol} />
          {detail && <Link href={`/trading?symbol=${encodeURIComponent(detail.symbol)}`} className="btn detail-analysis-link" data-testid="link-continue-technical">Tiếp tục phân tích kỹ thuật <span aria-hidden="true">→</span></Link>}
        </aside>
      </div>
      <div className="footer-note">{detail ? 'NGUỒN: SSI FASTCONNECT · GIÁ ĐÓNG CỬA LƯU GẦN NHẤT, KHÔNG PHẢI GIÁ THỜI GIAN THỰC' : MISSING}</div>
    </>}
  </main>;
}
