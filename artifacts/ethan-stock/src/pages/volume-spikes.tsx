import { useMemo, useRef, useState } from 'react';
import { useUser } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import {
  getGetMarketScreenerQueryKey, useGetMarketScreener, useSyncDailyBars,
  type GetMarketScreenerParams, type GetMarketScreenerSort,
} from '@workspace/api-client-react';

const num = (value: number, digits = 0) =>
  new Intl.NumberFormat('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
const day = (value: string) => value.split('-').reverse().join('/');

const SORT_OPTIONS: { value: GetMarketScreenerSort; label: string }[] = [
  { value: 'symbol', label: 'Mã cổ phiếu' },
  { value: 'close', label: 'Giá đóng cửa' },
  { value: 'changePercent', label: 'Thay đổi %' },
  { value: 'volume', label: 'Khối lượng' },
  { value: 'relativeVolume', label: 'KL tương đối' },
  { value: 'rsi14', label: 'RSI 14' },
];

export default function VolumeSpikes() {
  const { isSignedIn } = useUser();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [exchange, setExchange] = useState('');
  const [trend, setTrend] = useState('');
  const [rsiMin, setRsiMin] = useState('');
  const [rsiMax, setRsiMax] = useState('');
  const [minRelativeVolume, setMinRelativeVolume] = useState('1.5');
  const [sort, setSort] = useState<GetMarketScreenerSort>('relativeVolume');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [status, setStatus] = useState('');
  const [syncing, setSyncing] = useState(false);
  const busy = useRef(false);
  const params = useMemo<GetMarketScreenerParams>(() => ({
    exchange: exchange ? exchange as GetMarketScreenerParams['exchange'] : undefined,
    trend: trend ? trend as GetMarketScreenerParams['trend'] : undefined,
    rsiMin: rsiMin !== '' && Number.isFinite(Number(rsiMin)) ? Number(rsiMin) : undefined,
    rsiMax: rsiMax !== '' && Number.isFinite(Number(rsiMax)) ? Number(rsiMax) : undefined,
    minRelativeVolume: Number(minRelativeVolume),
    sort,
    order,
  }), [exchange, trend, rsiMin, rsiMax, minRelativeVolume, sort, order]);
  const invalidRsiRange = rsiMin !== '' && rsiMax !== '' &&
    Number.isFinite(Number(rsiMin)) && Number.isFinite(Number(rsiMax)) &&
    Number(rsiMin) > Number(rsiMax);
  const query = useGetMarketScreener(params, {
    query: { enabled: !invalidRsiRange, queryKey: getGetMarketScreenerQueryKey(params) },
  });
  const sync = useSyncDailyBars();

  const update = async () => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    setStatus('Đang bắt đầu...');
    try {
      let since: string | undefined;
      let failed = 0;
      for (;;) {
        const step = await sync.mutateAsync({ params: since ? { since } : {} });
        since = step.runStartedAt;
        failed += step.failed;
        setStatus(`Đang cập nhật phiên ${day(step.targetDate)}: còn ${num(step.remaining)}/${num(step.total)} mã${failed ? `, lỗi ${num(failed)}` : ''}. Giữ trang này mở.`);
        if (step.processed > 0 && step.failed === step.processed) throw new Error('batch failed');
        if (step.remaining === 0) break;
      }
      setStatus(`Đã cập nhật xong${failed ? ` · ${num(failed)} mã lỗi, bấm lại để thử tiếp` : ''}.`);
    } catch {
      setStatus('Cập nhật bị gián đoạn. Bấm lại để tiếp tục từ chỗ đã dừng.');
    } finally {
      busy.current = false;
      setSyncing(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetMarketScreenerQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ['/api/scan/volume-spikes'] }),
      ]);
    }
  };

  const rows = query.data ?? [];
  const openAnalysis = (symbol: string) => setLocation(`/detail/${encodeURIComponent(symbol)}`);
  return <main className="content">
    <div className="page-head"><div><div className="eyebrow">Dữ liệu ngày SSI đã lưu</div><h1>Bộ lọc toàn thị trường</h1><p className="head-sub">Lọc HOSE, HNX và UPCOM theo xu hướng MA20, RSI 14 và khối lượng tương đối.</p></div>
      <div>{isSignedIn ? <button className="btn btn-primary" data-testid="button-sync-daily-bars" disabled={syncing} onClick={() => void update()}>{syncing ? 'Đang cập nhật...' : 'Cập nhật dữ liệu'}</button> : <Link href="/sign-in" className="text-button" data-testid="link-sign-in-to-sync">Đăng nhập để cập nhật dữ liệu</Link>}</div></div>
    {status && <div className="notice" role="status" data-testid="status-daily-sync" style={{ marginBottom: 14 }}>{status}</div>}
    <section className="panel screener-filter-panel">
      <header className="panel-head"><div className="panel-title">Điều kiện lọc</div><span className="panel-kicker">KL TB 20 PHIÊN TỪ 100.000 CP</span></header>
      <div className="screener-filters">
        <label className="screener-filter"><span>Sàn giao dịch</span><select className="select" data-testid="select-screener-exchange" value={exchange} onChange={(event) => setExchange(event.target.value)}><option value="">Tất cả sàn</option><option value="HOSE">HOSE</option><option value="HNX">HNX</option><option value="UPCOM">UPCOM</option></select></label>
        <label className="screener-filter"><span>Giá so với MA20</span><select className="select" data-testid="select-screener-trend" value={trend} onChange={(event) => setTrend(event.target.value)}><option value="">Tất cả xu hướng</option><option value="above_ma20">Trên MA20</option><option value="below_ma20">Dưới MA20</option></select></label>
        <label className="screener-filter"><span>RSI 14 từ</span><input className="input" data-testid="input-screener-rsi-min" type="number" min="0" max="100" step="1" placeholder="0" value={rsiMin} onChange={(event) => setRsiMin(event.target.value)} /></label>
        <label className="screener-filter"><span>RSI 14 đến</span><input className="input" data-testid="input-screener-rsi-max" type="number" min="0" max="100" step="1" placeholder="100" value={rsiMax} onChange={(event) => setRsiMax(event.target.value)} /></label>
        <label className="screener-filter"><span>KL tương đối từ</span><select className="select" data-testid="select-screener-relative-volume" value={minRelativeVolume} onChange={(event) => setMinRelativeVolume(event.target.value)}><option value="0">Không giới hạn</option><option value="1.5">1,5 lần</option><option value="2">2 lần</option><option value="3">3 lần</option></select></label>
        <label className="screener-filter"><span>Sắp xếp theo</span><select className="select" data-testid="select-screener-sort" value={sort} onChange={(event) => setSort(event.target.value as GetMarketScreenerSort)}>{SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label className="screener-filter"><span>Thứ tự</span><select className="select" data-testid="select-screener-order" value={order} onChange={(event) => setOrder(event.target.value as 'asc' | 'desc')}><option value="desc">Giảm dần</option><option value="asc">Tăng dần</option></select></label>
      </div>
    </section>
    <section className="panel" style={{ marginTop: 14 }}>
      <header className="panel-head"><div className="panel-title" data-testid="text-screener-result-count">{num(rows.length)} mã phù hợp</div><span className="panel-kicker">GIÁ ĐÓNG CỬA · ĐỒNG/CỔ PHIẾU</span></header>
      {invalidRsiRange ? <div className="form-error" role="alert" style={{ margin: 18 }}>RSI tối thiểu không thể lớn hơn RSI tối đa.</div> : query.isLoading ? <div className="empty-state">Đang tải...</div> : query.isError ? <div className="error-state" role="alert">Không tải được danh sách. <button className="text-button" data-testid="button-retry-screener" onClick={() => void query.refetch()}>Thử lại</button></div> : rows.length === 0 ? <div className="empty-state"><div className="empty-title">Chưa có mã phù hợp</div><div className="empty-copy">Dữ liệu hiện có chưa có mã đạt các điều kiện đã chọn. Có thể cập nhật thêm dữ liệu SSI hoặc nới bộ lọc.</div></div> :
        <div className="table-wrap"><table><thead><tr><th>Mã / Doanh nghiệp</th><th>Sàn</th><th>Giá đóng cửa (đ)</th><th>Thay đổi %</th><th>Khối lượng</th><th>KL TB 20 phiên</th><th>KL tương đối</th><th>MA20 (đ)</th><th>RSI 14</th><th>Ngày dữ liệu</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.symbol} data-testid={`row-screener-${row.symbol}`} className="screener-row" onClick={() => openAnalysis(row.symbol)}>
            <td><Link href={`/detail/${encodeURIComponent(row.symbol)}`} className="ticker ticker-link" data-testid={`link-screener-stock-${row.symbol}`} onClick={(event) => event.stopPropagation()}>{row.symbol}</Link><div className="company">{row.companyName}</div></td>
            <td>{row.exchange}</td>
            <td className="mono">{num(row.close)}</td>
            <td className={`mono ${row.changePercent >= 0 ? 'positive' : 'negative'}`}>{row.changePercent > 0 ? '+' : ''}{num(row.changePercent, 2)}%</td>
            <td className="mono">{num(row.volume)}</td>
            <td className="mono">{num(row.averageVolume20)}</td>
            <td className="mono">{num(row.relativeVolume, 2)} lần</td>
            <td className="mono">{row.ma20 == null ? '—' : num(row.ma20)}</td>
            <td className="mono">{row.rsi14 == null ? '—' : num(row.rsi14, 1)}</td>
            <td className="mono">{day(row.dataDate)}</td>
          </tr>)}</tbody></table></div>}
    </section>
    <div className="notice" style={{ marginTop: 14 }}>Dữ liệu mô tả được tính từ giá và khối lượng ngày SSI đã lưu. Giá hiển thị bằng VND/cổ phiếu; SSI chưa nêu dữ liệu đã điều chỉnh hay chưa. Đây không phải khuyến nghị mua hoặc bán.</div>
  </main>;
}
