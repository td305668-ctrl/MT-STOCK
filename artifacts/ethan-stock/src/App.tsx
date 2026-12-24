import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ClerkProvider, SignIn, SignUp, useClerk, useUser } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { viVN } from '@clerk/localizations';
import { shadcn } from '@clerk/themes';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import VolumeSpikes from '@/pages/volume-spikes';
import StockDetailPage from '@/pages/stock-detail';
import FundamentalAnalysisPage from '@/pages/fundamental-analysis';
import { Link, Route, Switch, Router as WouterRouter, useLocation, useSearch } from 'wouter';
import {
  Activity, BriefcaseBusiness, Building2, Check, ChevronDown, ClipboardList, FileText, Gauge,
  Lightbulb, MessageSquareText, Pencil, Plus, RefreshCw, Search, ShieldAlert, SlidersHorizontal,
  Sparkles, Trash2, Wallet, X,
} from 'lucide-react';
import { CandlestickSeries, createChart } from 'lightweight-charts';
import {
  getGetMarketDashboardQueryKey, getGetPortfolioQueryKey, getGetStockHistoryQueryKey,
  getGetStockIndicatorsQueryKey, getGetStockQueryKey, getGetStocksQueryKey, getGetWatchlistQueryKey,
  useAddWatchlistItem, useDeletePortfolioHolding, useGetMarketDashboard,
  useGetPortfolio, useGetStock, useGetStockHistory, useGetStockIndicators, useGetStocks,
  useGetWatchlist, useRemoveWatchlistItem, useSavePortfolioHolding,
} from '@workspace/api-client-react';
import type {
  MarketDashboard, Portfolio as ApiPortfolio,
  StockHistory, StockListItem, StockProfile, StockQuote, Watchlist as ApiWatchlist,
} from '@workspace/api-client-react';
import type { GetStocksParams } from '@workspace/api-client-react';

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in the workspace environment.');
}

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.png`,
  },
  variables: {
    colorPrimary: '#b92b35',
    colorForeground: '#25282d',
    colorMutedForeground: '#727780',
    colorDanger: '#b92b35',
    colorBackground: '#ffffff',
    colorInput: '#ffffff',
    colorInputForeground: '#25282d',
    colorNeutral: '#25282d',
    fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    borderRadius: '0.65rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-white border border-[#e8e4dd] rounded-2xl w-[440px] max-w-full overflow-hidden',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-[#25282d] font-semibold',
    headerSubtitle: 'text-[#727780]',
    socialButtonsBlockButtonText: 'text-[#25282d] font-medium',
    formFieldLabel: 'text-[#3d4249] font-medium',
    footerActionLink: 'text-[#a8232e] font-medium',
    footerActionText: 'text-[#727780]',
    dividerText: 'text-[#727780]',
    identityPreviewEditButton: 'text-[#a8232e]',
    formFieldSuccessText: 'text-[#27714c]',
    alertText: 'text-[#8f2028]',
    logoBox: 'justify-center',
    logoImage: 'max-h-10',
    socialButtonsBlockButton: 'border border-[#e8e4dd] bg-white',
    formButtonPrimary: 'bg-[#b92b35] text-white hover:bg-[#9e222b]',
    formFieldInput: 'border border-[#dedbd5] bg-white text-[#25282d]',
    footerAction: 'border-t border-[#eeeae4]',
    dividerLine: 'bg-[#e8e4dd]',
    alert: 'border border-[#e8b9bc] bg-[#fff5f5]',
    otpCodeFieldInput: 'border border-[#dedbd5] bg-white text-[#25282d]',
    formFieldRow: 'text-[#25282d]',
    main: 'text-[#25282d]',
  },
};

function SignInPage() {
  return <div className="auth-page"><SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} /></div>;
}

function SignUpPage() {
  return <div className="auth-page"><SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} /></div>;
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const previousUserId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (previousUserId.current !== undefined && previousUserId.current !== userId) {
        queryClient.clear();
      }
      previousUserId.current = userId;
    });
    return unsubscribe;
  }, [addListener]);
  return null;
}

function AuthRequired({ feature }: { feature: string }) {
  return <section className="panel auth-required" data-testid="card-auth-required">
    <div className="auth-required-title">Đăng nhập để tiếp tục</div>
    <p>{feature} được lưu riêng theo tài khoản của bạn. Dữ liệu của bạn không được chia sẻ giữa người dùng.</p>
    <div className="auth-required-actions"><Link href="/sign-in" className="btn btn-primary">Đăng nhập</Link><Link href="/sign-up" className="btn">Tạo tài khoản</Link></div>
  </section>;
}

function SourceTag({ source }: { source: 'demo' | 'ssi_fastconnect' }) {
  return <span className={`source-tag ${source === 'demo' ? 'source-demo' : 'source-live'}`}>
    {source === 'demo' ? 'DỮ LIỆU MẪU' : 'SSI FASTCONNECT'}
  </span>;
}

function AuthControls() {
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  if (!isLoaded) return <span className="top-date">Đang kiểm tra tài khoản</span>;
  if (!isSignedIn) {
    return <div className="account-actions"><Link href="/sign-in" className="account-link">Đăng nhập</Link><Link href="/sign-up" className="account-link account-link-primary">Tạo tài khoản</Link></div>;
  }
  return <div className="account-actions"><span className="top-date">{user?.firstName ?? 'Tài khoản'}</span><button className="account-link" onClick={() => void signOut({ redirectUrl: basePath || '/' })}>Đăng xuất</button></div>;
}
const NAV = [
  { href: '/', label: 'Tổng quan', icon: Gauge },
  { href: '/scanner', label: 'Bộ lọc toàn thị trường', icon: SlidersHorizontal },
  { href: '/portfolio', label: 'Danh mục của tôi', icon: BriefcaseBusiness },
  { href: '/trading', label: 'Phân tích thị trường', icon: Activity },
  { href: '/investment', label: 'Phân tích cơ bản', icon: Building2 },
  { href: '/assistant', label: 'Trợ Lý AI', icon: MessageSquareText },
];
const PAGE_NAMES: Record<string, string> = {
  '/': 'Tổng quan thị trường', '/trading': 'Phân tích thị trường', '/scanner': 'Bộ lọc toàn thị trường', '/investment': 'Phân tích cơ bản',
  '/portfolio': 'Danh mục của tôi', '/assistant': 'Trợ Lý AI',
};
type Holding = { id: string; symbol: string; purchasePrice: number; quantity: number };
const STORAGE_KEY = 'ethan-stock-portfolio-v1';
function loadHoldings(): Holding[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is Holding =>
      item !== null &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      typeof item.symbol === 'string' &&
      typeof item.purchasePrice === 'number' &&
      Number.isFinite(item.purchasePrice) &&
      typeof item.quantity === 'number' &&
      Number.isInteger(item.quantity) &&
      item.quantity > 0,
    );
  } catch {
    return [];
  }
}

function fmt(value: number, digits = 2) {
  return new Intl.NumberFormat('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}
function fmtInt(value: number) { return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value); }
function signed(value: number, digits = 2) { return `${value > 0 ? '+' : ''}${fmt(value, digits)}`; }
function formatDay(value: string) { return value.split('-').reverse().join('/'); }
function pctClass(value: number) { return value >= 0 ? 'positive' : 'negative'; }
function formatVnDateTime(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}
function vnDateOffset(daysAgo: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find(value => value.type === type)?.value);
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day') - daysAgo))
    .toISOString()
    .slice(0, 10);
}
function QuoteLine({ item, onSelect }: { item: StockQuote; onSelect?: (symbol: string) => void }) {
  return <tr data-testid={`row-stock-${item.symbol}`} onClick={() => onSelect?.(item.symbol)} style={onSelect ? { cursor: 'pointer' } : undefined}>
    <td><Link href={`/detail/${encodeURIComponent(item.symbol)}`} className="ticker ticker-link" data-testid={`link-detail-stock-${item.symbol}`}>{item.symbol}</Link><div className="company">{item.companyName}</div></td>
    <td>{item.exchange}</td><td className="mono">{fmt(item.price)}</td>
    <td className={`mono ${pctClass(item.change)}`}>{signed(item.change)}</td>
    <td className={`mono ${pctClass(item.changePercent)}`}>{signed(item.changePercent)}%</td>
    <td className="mono">{fmtInt(item.volume)}</td>
    {onSelect && <td><button className="text-button" data-testid={`button-open-stock-${item.symbol}`} onClick={(e) => { e.stopPropagation(); onSelect(item.symbol); }}>Phân tích</button></td>}
  </tr>;
}
function Panel({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}><header className="panel-head"><div className="panel-title">{title}</div>{right}</header>{children}</section>;
}
function AnalysisModule({ title, description }: { title: string; description: string }) {
  return <div className="analysis-module" data-testid={`module-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
    <div className="analysis-module-head"><strong>{title}</strong><span className="status-tag">CHƯA TRIỂN KHAI</span></div>
    <p>{description}</p>
  </div>;
}
function LoadingPanel({ height = 120 }: { height?: number }) {
  return <div className="panel loading-block" style={{ minHeight: height }} aria-label="Đang tải dữ liệu"><div className="skeleton loading-line" /><div className="skeleton loading-line" /><div className="skeleton loading-line" /></div>;
}
function ErrorPanel({ onRetry, message = 'Không thể tải dữ liệu thị trường lúc này.' }: { onRetry: () => void; message?: string }) {
  return <div className="panel error-state" role="alert"><span>{message}</span><button className="btn" data-testid="button-retry" onClick={onRetry}><RefreshCw /> Thử lại</button></div>;
}
function MiniRows({ items, empty }: { items: StockQuote[]; empty: string }) {
  if (!items.length) return <div className="empty-state"><div className="empty-title">Chưa có dữ liệu</div><div className="empty-copy">{empty}</div></div>;
  return <div className="mini-list">{items.map((stock) => <div className="mini-row" key={stock.symbol} data-testid={`row-mini-${stock.symbol}`}>
    <div><Link href={`/detail/${encodeURIComponent(stock.symbol)}`} className="mini-symbol ticker-link" data-testid={`link-detail-mini-${stock.symbol}`}>{stock.symbol}</Link><div className="mini-desc">{stock.companyName}</div></div>
    <div className="price-col"><div>{fmt(stock.price)}</div><div className={pctClass(stock.changePercent)} style={{ marginTop: 4 }}>{signed(stock.changePercent)}%</div></div>
  </div>)}</div>;
}

function UserWatchlistPanel({ demoItems, source }: { demoItems: StockQuote[]; source: 'demo' | 'ssi_fastconnect' }) {
  const { isLoaded, isSignedIn } = useUser();
  const [search, setSearch] = useState('');
  const queryClient = useQueryClient();
  const watchlistQuery = useGetWatchlist({
    query: {
      enabled: isLoaded && !!isSignedIn,
      queryKey: getGetWatchlistQueryKey(),
      staleTime: 15_000,
    },
  });
  const params: GetStocksParams = useMemo(
    () => ({ search: search.trim() || undefined, limit: 8 }),
    [search],
  );
  const candidates = useGetStocks(params, {
    query: {
      enabled: !!isSignedIn && search.trim().length > 0,
      queryKey: getGetStocksQueryKey(params),
    },
  });
  const addItem = useAddWatchlistItem({
    mutation: {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() });
        setSearch('');
      },
    },
  });
  const removeItem = useRemoveWatchlistItem({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetWatchlistQueryKey() }),
    },
  });
  const watchlist = watchlistQuery.data as ApiWatchlist | undefined;

  return <Panel title="Danh sách theo dõi" right={<span className="panel-kicker">{isSignedIn ? 'CÁ NHÂN' : source === 'demo' ? 'MẪU' : 'SSI'}</span>}>
    {!isLoaded ? <div className="empty-state"><div className="empty-copy">Đang kiểm tra tài khoản...</div></div> :
      !isSignedIn ? <>
        <MiniRows items={demoItems} empty={source === 'demo' ? 'Danh sách theo dõi mẫu chưa có mã.' : 'Chưa có dữ liệu báo giá SSI.'} />
        <div className="watchlist-login"><span>Đăng nhập để lưu danh sách riêng và đồng bộ giữa các phiên.</span><Link href="/sign-in" className="text-button">Đăng nhập</Link></div>
      </> : <>
    <div className="watchlist-add">
          <Search size={14} />
          <input className="input" data-testid="input-watchlist-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm mã để thêm vào danh sách" />
        </div>
        {search.trim() && <div className="watchlist-candidates">
          {candidates.isLoading ? <div className="empty-copy">Đang tìm mã...</div> : (candidates.data ?? []).length ? (candidates.data ?? []).map((stock) => {
            const exists = watchlist?.items.some((item) => item.symbol === stock.symbol);
            return <div className="watchlist-candidate" key={stock.symbol}>
              <span><Link className="ticker-link" href={`/detail/${encodeURIComponent(stock.symbol)}`} data-testid={`link-watchlist-search-${stock.symbol}`}><strong>{stock.symbol}</strong></Link><small>{stock.companyName}</small></span>
              <button className="text-button" disabled={!!exists || addItem.isPending} onClick={() => addItem.mutate({ data: { symbol: stock.symbol } })}>{exists ? 'Đã thêm' : 'Thêm'}</button>
            </div>;
          }) : <div className="empty-copy">Không tìm thấy mã.</div>}
        </div>}
        {watchlistQuery.isLoading ? <div className="empty-state"><div className="empty-copy">Đang tải danh sách...</div></div> :
          watchlistQuery.isError ? <div className="error-state" role="alert">Không thể tải danh sách theo dõi. <button className="text-button" onClick={() => void watchlistQuery.refetch()}>Thử lại</button></div> :
          watchlist?.items.length ? <div className="mini-list">{watchlist.items.map((item) => <div className="mini-row" key={item.symbol}>
            <div><Link href={`/detail/${encodeURIComponent(item.symbol)}`} className="mini-symbol ticker-link" data-testid={`link-watchlist-detail-${item.symbol}`}>{item.symbol}</Link><div className="mini-desc">{item.companyName}</div></div>
            <div className="watchlist-item-actions"><div className="price-col">{item.source === 'ssi_fastconnect' ? <><div>{item.price == null ? 'Chưa có dữ liệu' : `${fmtInt(item.price)} đ`}</div>{item.priceDate && <div className="mini-desc" style={{ marginTop: 4 }}>Giá đóng cửa {formatDay(item.priceDate)}</div>}</> : <><div>{item.price == null ? 'Chưa có dữ liệu' : fmt(item.price)}</div><div className={item.changePercent == null ? '' : pctClass(item.changePercent)} style={{ marginTop: 4 }}>{item.changePercent == null ? 'Chưa có dữ liệu' : `${signed(item.changePercent)}%`}</div></>}</div><button className="icon-btn" aria-label={`Bỏ theo dõi ${item.symbol}`} title={`Bỏ theo dõi ${item.symbol}`} disabled={removeItem.isPending} onClick={() => removeItem.mutate({ symbol: item.symbol })}><X size={14} /></button></div>
          </div>)}</div> : <div className="empty-state"><div className="empty-copy">Danh sách chưa có mã. Tìm mã phía trên để thêm.</div></div>}
        {addItem.isError || removeItem.isError ? <div className="form-error" role="alert">Không thể cập nhật danh sách. Vui lòng thử lại.</div> : null}
      </>}
  </Panel>;
}

function MarketOverview() {
  const { data, isLoading, isError, refetch } = useGetMarketDashboard({ query: { queryKey: getGetMarketDashboardQueryKey() } });
  const stocksQuery = useGetStocks({ limit: 50 }, { query: { queryKey: getGetStocksQueryKey({ limit: 50 }) } });
  const { isLoaded, isSignedIn } = useUser();
  const portfolioQuery = useGetPortfolio({
    query: {
      enabled: isLoaded && !!isSignedIn,
      queryKey: getGetPortfolioQueryKey(),
      staleTime: 15_000,
    },
  });
  const holdings = (portfolioQuery.data as ApiPortfolio | undefined)?.holdings ?? [];
  const dash = data as MarketDashboard | undefined;
  const breadthTotal = dash
    ? (dash.breadth.advancing ?? 0) + (dash.breadth.declining ?? 0) + (dash.breadth.unchanged ?? 0)
    : 1;
  const allPriced = holdings.every((holding) => holding.currentPrice != null);
  const portfolioValue = holdings.reduce((sum, holding) => sum + (holding.currentPrice ?? 0) * holding.quantity, 0);
  const portfolioCost = holdings.reduce((sum, holding) => sum + holding.purchasePrice * holding.quantity, 0);
  const portfolioProfit = portfolioValue - portfolioCost;
  const liveSource = dash?.source === 'ssi_fastconnect';
  const [indexPeriod, setIndexPeriod] = useState('1Y');
  // Sample sections (movers, reports, sample notices) exist in demo mode only.
  const hasDashboardData = dash?.dataStatus === 'available' && !liveSource;
  const indexRangeDays = indexPeriod === '1M' ? 30 : indexPeriod === '3M' ? 92 : indexPeriod === '6M' ? 183 : indexPeriod === '1Y' ? 365 : 1825;
  const vnIndexRange = useMemo(
    () => ({ from: vnDateOffset(indexRangeDays - 1), to: vnDateOffset(0) }),
    [indexRangeDays],
  );
  const vnIndexQuery = useGetStockHistory('VNINDEX', '1d', vnIndexRange, {
    query: { enabled: liveSource, queryKey: getGetStockHistoryQueryKey('VNINDEX', '1d', vnIndexRange), staleTime: 60_000 },
  });
  return <main className="content">
    <div className="page-head"><div><div className="eyebrow">Bản tin thị trường · HOSE</div><h1>Tổng quan thị trường</h1><p className="head-sub">Bức tranh nhanh về diễn biến chứng khoán Việt Nam.</p></div><div>{dash ? <SourceTag source={dash.source} /> : <span className="status-tag">ĐANG TẢI</span>}{dash?.asOf ? <div className="subtle-time" style={{ textAlign: 'right', marginTop: 8 }}>Mốc dữ liệu: {dash.asOf}</div> : liveSource ? <div className="subtle-time" style={{ textAlign: 'right', marginTop: 8 }}>Chưa có dữ liệu tổng quan SSI</div> : null}</div></div>
    {isLoading ? <><LoadingPanel height={170} /><div style={{ height: 15 }} /><LoadingPanel height={230} /></> :
      isError || !dash ? <ErrorPanel onRetry={() => void refetch()} /> :
      <>
        <div className="market-hero">
          <section className="index-panel" data-testid="card-vn-index"><div className="index-label">VN-Index · <SourceTag source={dash.source} /></div><div className="index-value">{dash.indexValue == null ? 'Chưa có dữ liệu' : fmt(dash.indexValue)}</div>
            <div className={`index-change ${dash.indexChange == null ? '' : pctClass(dash.indexChange)}`}>{dash.indexChange == null || dash.indexChangePercent == null ? 'Chưa có dữ liệu' : <>{signed(dash.indexChange)} <span>({signed(dash.indexChangePercent)}%)</span></>}</div>
            {hasDashboardData ? <svg className="index-chart" viewBox="0 0 360 58" preserveAspectRatio="none" aria-label="Đồ thị minh họa VN-Index">
              <path d="M0,41 C18,38 20,33 37,36 S60,43 75,32 S94,35 110,25 S136,34 151,28 S173,36 190,24 S209,19 225,25 S243,17 258,21 S278,11 293,19 S316,10 329,14 S346,8 360,5" fill="none" stroke="#b92b35" strokeWidth="2"/>
              <path d="M0,41 C18,38 20,33 37,36 S60,43 75,32 S94,35 110,25 S136,34 151,28 S173,36 190,24 S209,19 225,25 S243,17 258,21 S278,11 293,19 S316,10 329,14 S346,8 360,5 L360,58 L0,58Z" fill="rgba(185,43,53,.055)"/>
             </svg> : !liveSource ? <div className="empty-copy" style={{ marginTop: 24 }}>Chưa có dữ liệu biểu đồ VN-Index.</div> : vnIndexQuery.isLoading ? <LoadingPanel height={200} /> : vnIndexQuery.isError ? <div className="error-state" role="alert"><span>SSI không thể tải đầy đủ lịch sử VN-Index cho khoảng thời gian này. Không dùng dữ liệu mẫu thay thế.</span><button className="text-button" onClick={() => void vnIndexQuery.refetch()}>Thử lại</button></div> : <><div className="index-chart-tools"><div className="chart-tabs">{['1M', '3M', '6M', '1Y', 'All'].map(label => <button className={`chart-tab ${indexPeriod === label ? 'active' : ''}`} key={label} data-testid={`button-vnindex-range-${label}`} onClick={() => setIndexPeriod(label)}>{label}</button>)}</div></div><CandleChart history={vnIndexQuery.data as StockHistory | undefined} period={indexPeriod} /></>}
            {liveSource && dash.indexValue == null && dash.alerts[0] && <div className="form-error" role="alert">{dash.alerts[0]}</div>}
          </section>
          <section className="panel"><div className="holding-summary" style={{ borderBottom: 0 }} data-testid="card-market-stats">
            <div className="stat-cell"><div className="stat-label">Tổng khối lượng</div><div className="stat-value">{dash.totalVolumeMillion == null ? 'Chưa có dữ liệu' : <>{fmt(dash.totalVolumeMillion, 1)}<span style={{ fontSize: 11, color: '#8c8880' }}> tr cp</span></>}</div><div className="stat-foot">{hasDashboardData ? 'Khối lượng toàn thị trường' : dash.totalVolumeMillion == null ? 'Chưa có dữ liệu SSI' : `VN-Index · khớp lệnh + thỏa thuận · ${dash.asOf}`}</div></div>
            <div className="stat-cell"><div className="stat-label">Độ rộng thị trường</div>{dash.breadth.advancing == null || dash.breadth.declining == null || dash.breadth.unchanged == null ? <div className="stat-value">Chưa có dữ liệu</div> : <><div className="stat-value"><span className="positive">{dash.breadth.advancing}</span><span style={{ color: '#aaa49a', fontSize: 13 }}> / </span><span className="negative">{dash.breadth.declining}</span></div><div className="breadth-bar"><span style={{ width: `${breadthTotal ? dash.breadth.advancing / breadthTotal * 100 : 0}%` }} /><span style={{ width: `${breadthTotal ? dash.breadth.declining / breadthTotal * 100 : 0}%` }} /><span style={{ width: `${breadthTotal ? dash.breadth.unchanged / breadthTotal * 100 : 0}%` }} /></div><div className="breadth-key"><span><i className="dot-green" />Tăng {dash.breadth.advancing}</span><span><i className="dot-red" />Giảm {dash.breadth.declining}</span><span><i className="dot-neutral" />Đứng {dash.breadth.unchanged}</span></div></>}</div>
            <div className="stat-cell"><div className="stat-label">Trạng thái dữ liệu</div><div className="stat-value" style={{ fontSize: 15, marginTop: 16 }}>{hasDashboardData ? 'Mẫu nghiên cứu' : dash.indexValue == null ? 'Chưa có dữ liệu' : `Phiên ${dash.asOf}`}</div><div className="stat-foot">{hasDashboardData ? 'Không phải báo giá trực tiếp' : dash.indexValue == null ? 'Không tải được VN-Index từ SSI' : 'Tóm tắt VN-Index từ SSI, không phải giá trực tiếp'}</div></div>
          </div></section>
        </div>
        <Panel title="Tóm tắt danh mục cá nhân" right={<Link href="/portfolio" className="text-button" data-testid="link-open-portfolio">Mở danh mục <span aria-hidden="true">→</span></Link>}>
          <div className="holding-summary" data-testid="card-portfolio-summary">
            <div className="stat-cell"><div className="stat-label">{liveSource ? 'Giá trị theo giá đóng cửa' : 'Giá trị theo giá mẫu'}</div><div className="stat-value">{!isSignedIn || !portfolioQuery.data ? '—' : !allPriced ? 'Chưa có dữ liệu' : `${fmtInt(portfolioValue)} đ`}</div><div className="stat-foot">{isSignedIn ? `${holdings.length} khoản nắm giữ · lưu trong tài khoản` : 'Đăng nhập để xem danh mục riêng'}</div></div>
            <div className="stat-cell"><div className="stat-label">Lãi / lỗ tạm tính</div><div className={`stat-value ${isSignedIn && portfolioQuery.data && allPriced ? pctClass(portfolioProfit) : ''}`}>{!isSignedIn || !portfolioQuery.data ? '—' : !allPriced ? 'Chưa có dữ liệu' : `${signed(portfolioProfit, 0)} đ`}</div><div className="stat-foot">{liveSource ? 'Theo giá đóng cửa SSI gần nhất, không phải giá trực tiếp' : 'Tính theo giá vốn và giá mẫu'}</div></div>
            <div className="stat-cell"><div className="stat-label">Trạng thái</div><div className="stat-value" style={{ fontSize: 14 }}>{!isLoaded ? 'Đang tải tài khoản' : !isSignedIn ? 'Cần đăng nhập' : portfolioQuery.isLoading || stocksQuery.isLoading ? 'Đang tải danh mục' : portfolioQuery.isError || stocksQuery.isError ? 'Chưa tải được dữ liệu' : holdings.length ? 'Đã đồng bộ' : 'Chưa có khoản giữ'}</div><div className="stat-foot">{isSignedIn ? 'Danh mục được lưu theo tài khoản' : 'Dữ liệu riêng tư chỉ hiện sau khi đăng nhập'}</div></div>
          </div>
        </Panel>
        <div style={{ height: 15 }} />
        <div className="grid-two">
          <Panel title="Thanh khoản nổi bật" right={<span className="panel-kicker">{hasDashboardData ? 'TOP TĂNG / GIẢM · MẪU' : 'SSI'}</span>}>
            {hasDashboardData ? <div className="table-wrap"><table><thead><tr><th>Mã / Doanh nghiệp</th><th>Sàn</th><th>Giá (nghìn)</th><th>Thay đổi</th><th>%</th><th>KL</th></tr></thead><tbody>{[...dash.gainers.slice(0, 3), ...dash.decliners.slice(0, 2)].map((s) => <QuoteLine key={s.symbol} item={s} />)}</tbody></table></div> : <div className="empty-state"><div className="empty-title">Chưa có dữ liệu</div><div className="empty-copy">SSI chưa cung cấp danh sách tăng giảm và thanh khoản tổng hợp.</div></div>}
          </Panel>
          <UserWatchlistPanel demoItems={dash.watchlist} source={dash.source} />
        </div>
        <div className="grid-two">
          <Panel title="Điểm cần chú ý" right={<span className="panel-kicker">TÓM TẮT HỆ THỐNG</span>}>
            <div className="panel-body"><div className="alert-list">{dash.alerts.length ? dash.alerts.map((a, i) => <div key={`${i}-${a}`} className="alert-item"><i className="alert-mark" />{a}</div>) : <div className="empty-copy">{hasDashboardData ? 'Chưa có thông tin mẫu.' : 'Chưa có dữ liệu'}</div>}</div></div>
          </Panel>
          <Panel title="Báo cáo gần đây" right={<span className="panel-kicker">THAM KHẢO</span>}>
            {dash.recentReports.length ? <div className="mini-list">{dash.recentReports.map((r, i) => <div className="mini-row" key={`${r}-${i}`}><div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><FileText size={15} color="#a82b34" /><div className="mini-desc" style={{ color: '#56575a' }}>{r}</div></div><ChevronDown size={13} color="#aaa49a" /></div>)}</div> : <div className="empty-state"><div className="empty-copy">{hasDashboardData ? 'Chưa có báo cáo mẫu.' : 'Chưa có dữ liệu'}</div></div>}
          </Panel>
        </div>
        <div className="notice"><strong>Lưu ý:</strong> {hasDashboardData ? 'Toàn bộ chỉ số và mã cổ phiếu trên màn hình là dữ liệu mẫu phục vụ trình diễn giao diện. Không phản ánh giá thị trường hiện tại và không phải khuyến nghị đầu tư.' : 'Biểu đồ SSI được tải riêng theo mã và hiển thị nguồn cùng thời điểm lấy dữ liệu. Các phần tổng quan chưa có dữ liệu thật sẽ không dùng số liệu mẫu.'}</div>
      </>}
  </main>;
}

function IndicatorPanel({ symbol }: { symbol: string }) {
  const query = useGetStockIndicators(symbol, { query: { queryKey: getGetStockIndicatorsQueryKey(symbol), staleTime: 5 * 60_000 } });
  const data = query.data;
  const missing = 'Chưa đủ dữ liệu';
  return <Panel title="Chỉ báo kỹ thuật" right={<span className="panel-kicker">{data?.dataDate ? `DỮ LIỆU NGÀY ${formatDay(data.dataDate)}` : 'SSI'}</span>}>
    {query.isLoading ? <LoadingPanel height={100} /> : query.isError || !data ? <div className="error-state" role="alert">Không tải được chỉ báo. <button className="text-button" onClick={() => void query.refetch()}>Thử lại</button></div> : <div className="panel-body">
      {data.volumeSpike && <div className="notice" data-testid="flag-volume-spike" style={{ marginBottom: 14 }}><strong>Đột biến khối lượng:</strong> khối lượng phiên {data.dataDate && formatDay(data.dataDate)} bằng {fmt(data.relativeVolume ?? 0)} lần trung bình 20 phiên trước.</div>}
      <div className="metric-grid" style={{ margin: '0 -18px' }}>
        <div className="metric"><div className="metric-label">MA 20 (đ)</div><div className="metric-val">{data.ma20 == null ? missing : fmtInt(data.ma20)}</div></div>
        <div className="metric"><div className="metric-label">RSI 14</div><div className="metric-val">{data.rsi14 == null ? missing : fmt(data.rsi14, 1)}</div></div>
        <div className="metric"><div className="metric-label">KL TB 20 phiên trước</div><div className="metric-val">{data.averageVolume20 == null ? missing : fmtInt(data.averageVolume20)}</div></div>
        <div className="metric"><div className="metric-label">KL tương đối</div><div className="metric-val">{data.relativeVolume == null ? missing : `${fmt(data.relativeVolume)} lần`}</div></div>
      </div>
      <div className="mini-desc" style={{ marginTop: 12 }}>Tính từ giá đóng cửa và khối lượng ngày của SSI (chưa rõ giá đã điều chỉnh hay chưa). Đột biến khi khối lượng tương đối từ 2 lần. Chỉ mang tính mô tả, không phải khuyến nghị mua hoặc bán.</div>
    </div>}
  </Panel>;
}
function CandleChart({ history, period }: { history?: StockHistory; period: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const allCandles = history?.bars ?? [];
  const sliceSize = period === '1M' ? 21 : period === '3M' ? 63 : period === '6M' ? 126 : period === '1Y' ? 252 : allCandles.length;
  const candles = allCandles.slice(-sliceSize);
  const fetchedAt = formatVnDateTime(history?.fetchedAt);
  const isIndex = history?.symbol === 'VNINDEX';
  const isVnd = history?.source === 'ssi_fastconnect' && !isIndex;
  useEffect(() => {
    const container = containerRef.current;
    const bars = history?.bars.slice(-sliceSize) ?? [];
    if (!container || !bars.length) return;
    // SSI prices are whole VND; demo prices are in thousand VND and keep decimals.
    const formatPrice = (value: number) => isVnd ? fmtInt(value) : fmt(value);
    const chart = createChart(container, {
      autoSize: true,
      layout: { background: { color: '#ffffff' }, textColor: '#8a867e', fontFamily: 'Inter', fontSize: 10, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: '#efede8' } },
      rightPriceScale: { visible: true, borderColor: '#efede8' },
      timeScale: { borderColor: '#efede8', minBarSpacing: 0.5 },
      localization: { locale: 'vi-VN', priceFormatter: formatPrice },
      // Wheel zoom uses handleScale; drag pans horizontally while axis drags change scales.
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: true },
    });
    chartRef.current = chart;
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#4c9671', downColor: '#b92b35', borderVisible: false, wickUpColor: '#4c9671', wickDownColor: '#b92b35',
      priceFormat: { type: 'custom', minMove: isVnd ? 1 : 0.01, formatter: formatPrice },
    });
    series.setData(bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
    // Show every bar, leaving a gap between the latest candle and the price scale.
    chart.timeScale().fitContent();
    const fit = () => chart.timeScale().fitContent();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => { observer.disconnect(); chart.remove(); chartRef.current = null; };
  }, [history, sliceSize, isVnd]);
  if (!candles.length) return <div className="empty-state"><div className="empty-title">Chưa có chuỗi nến</div><div className="empty-copy">{history?.source === 'ssi_fastconnect' ? 'Chưa có nến SSI đã lưu cho mã này. Không dùng dữ liệu mẫu thay thế.' : 'Chưa có dữ liệu lịch sử cho mã và nguồn dữ liệu hiện tại.'}</div></div>;
  const priceUnit = isIndex ? 'điểm' : isVnd ? 'VND/cổ phiếu' : 'nghìn VND/cổ phiếu';
  return <div className="chart-box"><div className="chart-tools"><span>Đồ thị nến · {priceUnit} · <SourceTag source={history?.source ?? 'demo'} />{fetchedAt ? ` · Lấy lúc ${fetchedAt}` : ''}</span><div><button className="chart-reset" data-testid={`button-reset-chart-${history?.symbol ?? 'chart'}`} onClick={() => chartRef.current?.timeScale().fitContent()}>Đặt lại khung</button><Link href={`/detail/${encodeURIComponent(history?.symbol ?? '')}`} className="text-button" data-testid={`link-detail-chart-${history?.symbol ?? 'chart'}`}>Mở chi tiết →</Link></div></div><div className="chart-canvas" ref={containerRef} role="img" aria-label={`Đồ thị nến ${history?.symbol}`} /><div className="chart-legend"><span>{candles[0]?.time}</span><span>{candles[candles.length - 1]?.time}</span></div></div>;
}
function StockPicker({ selected, onSelect, source, sourceReady }: { selected: string; onSelect: (s: string) => void; source: 'demo' | 'ssi_fastconnect'; sourceReady: boolean }) {
  const [search, setSearch] = useState('');
  const params: GetStocksParams = useMemo(() => ({ search: search || undefined, limit: 30 }), [search]);
  const query = useGetStocks(params, { query: { enabled: sourceReady, queryKey: getGetStocksQueryKey(params) } });
  const stocks = query.data ?? [];
  const stockContent = !sourceReady || query.isLoading
    ? <div className="loading-block"><div className="skeleton loading-line" /><div className="skeleton loading-line" /><div className="skeleton loading-line" /></div>
    : query.isError
      ? <div className="error-state"><span>Không tải được danh sách mã.</span><button className="text-button" onClick={() => void query.refetch()}>Thử lại</button></div>
      : stocks.length
        ? <div className="stock-list-rows">{stocks.map((stock) => (
          <div className={`stock-picker-row ${selected === stock.symbol ? 'selected' : ''}`} key={stock.symbol}>
            <button className="stock-list-item" data-testid={`button-select-${stock.symbol}`} onClick={() => onSelect(stock.symbol)}>
              <div className="stock-main">
                <div className="ticker">{stock.symbol}<span className="mini-desc" style={{ marginLeft: 7 }}>{stock.exchange}</span></div>
                <div className="company">{stock.companyName}</div>
              </div>
              <div className="price-col">
                <div>{stock.price == null ? 'Chưa có dữ liệu' : fmt(stock.price)}</div>
                <div className={stock.changePercent == null ? 'mini-desc' : pctClass(stock.changePercent)} style={{ marginTop: 4 }}>
                  {stock.changePercent == null ? (source === 'ssi_fastconnect' ? 'OHLC lịch sử' : 'Chưa có dữ liệu') : `${signed(stock.changePercent)}%`}
                </div>
              </div>
            </button>
            <Link className="stock-detail-link" href={`/detail/${encodeURIComponent(stock.symbol)}`} aria-label={`Mở chi tiết ${stock.symbol}`} data-testid={`link-picker-detail-${stock.symbol}`}>↗</Link>
          </div>
        ))}</div>
        : <div className="empty-state"><div className="empty-title">Không tìm thấy mã</div><div className="empty-copy">{source === 'ssi_fastconnect' ? 'Thử mã khác trong danh mục HOSE, HNX hoặc UPCOM đã đồng bộ.' : 'Không tìm thấy mã phù hợp trong bộ dữ liệu mẫu.'}</div></div>;
  return <section className="panel stock-list">
    <header className="panel-head"><div className="panel-title">Chọn mã</div><span className="panel-kicker">{!sourceReady ? 'ĐANG TẢI' : source === 'demo' ? 'MẪU' : 'SSI'}</span></header>
    <div className="search-box"><Search /><input className="input" data-testid="input-stock-search" placeholder="Tìm mã / doanh nghiệp" value={search} onChange={e => setSearch(e.target.value)} /></div>
    {stockContent}
    <div className="stock-list-foot" style={{ padding: '9px 12px', borderTop: '1px solid #efede8', color: '#99948c', font: '9px var(--app-font-mono)' }}>{source === 'demo' ? 'Giá mẫu · nghìn đồng/cổ phiếu' : 'SSI FastConnect · dữ liệu lịch sử'}</div>
  </section>;
}
function StockAnalysis({ mode }: { mode: 'technical' | 'fundamental' }) {
  const search = useSearch();
  const requestedSymbol = new URLSearchParams(search).get('symbol')?.trim().toUpperCase() || undefined;
  const [selected, setSelected] = useState(() => requestedSymbol ?? 'FPT');
  const [hasUserSelectedSymbol, setHasUserSelectedSymbol] = useState(() => !!requestedSymbol);
  const [period, setPeriod] = useState('3M');
  useEffect(() => {
    if (!requestedSymbol) return;
    setSelected(requestedSymbol);
    setHasUserSelectedSymbol(true);
  }, [requestedSymbol]);
  const marketQuery = useGetMarketDashboard({ query: { queryKey: getGetMarketDashboardQueryKey() } });
  const source = (marketQuery.data as MarketDashboard | undefined)?.source ?? 'demo';
  const isSsiMode = source === 'ssi_fastconnect';
  const selectedSymbol = isSsiMode && !hasUserSelectedSymbol ? 'SSI' : selected;
  const rangeDays = period === '1M' ? 30 : period === '3M' ? 92 : period === '6M' ? 183 : period === '1Y' ? 365 : 1825;
  const historyRange = useMemo(
    () =>
      isSsiMode
        ? { from: vnDateOffset(rangeDays - 1), to: vnDateOffset(0) }
        : undefined,
    [isSsiMode, rangeDays],
  );
  const selectSymbol = (symbol: string) => {
    setSelected(symbol);
    setHasUserSelectedSymbol(true);
  };
  const query = useGetStock(selectedSymbol, { query: { enabled: !!selectedSymbol && marketQuery.data?.source === 'demo', queryKey: getGetStockQueryKey(selectedSymbol) } });
  const profile = query.data as StockProfile | undefined;
  const technical = mode === 'technical';
  const historyQuery = useGetStockHistory(selectedSymbol, '1d', historyRange, {
    query: {
      enabled: technical && !!selectedSymbol && marketQuery.data != null,
      queryKey: getGetStockHistoryQueryKey(selectedSymbol, '1d', historyRange),
    },
  });
  const showProfileLoading = marketQuery.isLoading || (query.isLoading && !isSsiMode);
  const showProfileError = query.isError && !isSsiMode;
  return <main className="content">
     <div className="page-head"><div><div className="eyebrow">{technical ? 'Biểu đồ & chỉ báo' : 'Doanh nghiệp & định giá'}</div><h1>{technical ? 'Phân tích kỹ thuật' : 'Phân tích cơ bản'}</h1><p className="head-sub">{technical ? 'Theo dõi cấu trúc giá và khối lượng của từng mã.' : 'Tổng hợp nhanh chỉ số tài chính và định giá doanh nghiệp.'}</p></div><div className="detail-head-actions">{technical && <Link href={`/detail/${encodeURIComponent(selectedSymbol)}`} className="btn btn-primary" data-testid="link-open-detail-workspace">Không gian chi tiết <span aria-hidden="true">→</span></Link>}{marketQuery.data ? <SourceTag source={source} /> : <span className="status-tag">ĐANG TẢI</span>}{isSsiMode && <div className="subtle-time" style={{ textAlign: 'right', marginTop: 8 }}>Biểu đồ theo dữ liệu SSI lịch sử</div>}</div></div>
    <div className="stock-layout">
      <StockPicker selected={selectedSymbol} onSelect={selectSymbol} source={source} sourceReady={marketQuery.data != null} />
      <div style={{ display: 'grid', alignContent: 'start', gap: 14 }}>
        {showProfileLoading ? <><LoadingPanel height={110} /><LoadingPanel height={310} /></> : showProfileError ? <ErrorPanel onRetry={() => void query.refetch()} message={`Không thể tải hồ sơ mẫu ${selectedSymbol}.`} /> : <>
          {profile && !isSsiMode ? <section className="panel">
            <div className="quote-head"><div><div className="ticker" style={{ fontSize: 18 }}>{profile.symbol}<span style={{ color: '#99948c', font: '10px var(--app-font-mono)', marginLeft: 9 }}>{profile.exchange} · {profile.sector}</span></div><div className="quote-name">{profile.companyName}</div></div><div style={{ textAlign: 'right' }}><div className="quote-big">{fmt(profile.price)}</div><div className={`mono ${pctClass(profile.change)}`} style={{ marginTop: 5 }}>{signed(profile.change)} ({signed(profile.changePercent)}%)</div></div></div>
            <div className="metric-grid"><div className="metric"><div className="metric-label">Khối lượng</div><div className="metric-val">{fmtInt(profile.volume)}</div></div><div className="metric"><div className="metric-label">Sàn giao dịch</div><div className="metric-val">{profile.exchange}</div></div><div className="metric"><div className="metric-label">Ngành</div><div className="metric-val">{profile.sector}</div></div><div className="metric"><div className="metric-label">Giá tham chiếu</div><div className="metric-val">{fmt(profile.price - profile.change)}</div></div></div>
          </section> : <Panel title={technical ? `Thông tin giá · ${selectedSymbol}` : `Hồ sơ doanh nghiệp · ${selectedSymbol}`} right={isSsiMode ? <SourceTag source="ssi_fastconnect" /> : undefined}><div className="empty-state"><div className="empty-title">Chưa có dữ liệu</div><div className="empty-copy">{isSsiMode ? technical ? 'SSI FastConnect hiện cung cấp OHLC lịch sử; chưa có báo giá tóm tắt hoặc hồ sơ doanh nghiệp trong ứng dụng.' : 'Chưa có dữ liệu tài chính SSI cho hồ sơ doanh nghiệp.' : 'Chưa có dữ liệu hồ sơ cho mã này.'}</div></div></Panel>}
          {technical ? <>
             <Panel title="Diễn biến giá" right={<div className="chart-tabs">{['1M', '3M', '6M', '1Y', 'All'].map(label => <button className={`chart-tab ${period === label ? 'active' : ''}`} data-testid={`button-period-${label}`} key={label} onClick={() => setPeriod(label)}>{label}</button>)}</div>}>
               {historyQuery.data?.warnings?.map((warning, index) => <div className="notice" key={`${index}-${warning}`} style={{ margin: '12px 14px 0' }}>{warning}</div>)}
               {historyQuery.isError ? <div className="error-state" role="alert">{isSsiMode ? 'SSI không thể tải đầy đủ lịch sử cho khoảng thời gian này. Không dùng dữ liệu mẫu thay thế.' : 'Không thể tải dữ liệu lịch sử.'} <button className="text-button" onClick={() => void historyQuery.refetch()}>Thử lại</button></div> : historyQuery.isLoading ? <LoadingPanel height={270} /> : <CandleChart history={historyQuery.data as StockHistory | undefined} period={period} />}
            </Panel>
              {isSsiMode ? <IndicatorPanel key={selectedSymbol} symbol={selectedSymbol} /> : <Panel title="Tín hiệu kỹ thuật" right={<span className="panel-kicker">KHUNG PHÂN TÍCH · DEMO</span>}>
                <div className="panel-body"><div className="notice"><strong>Chưa chạy thuật toán.</strong> Khu vực này dành cho phân tích xu hướng, vùng hỗ trợ/kháng cự và chỉ báo kỹ thuật. Các tín hiệu chưa được tính toán; không sử dụng làm khuyến nghị giao dịch.</div><div className="metric-grid" style={{ margin: '14px -18px -18px' }}><div className="metric"><div className="metric-label">Xu hướng</div><div className="metric-val">Chưa phân tích</div></div><div className="metric"><div className="metric-label">RSI · 14</div><div className="metric-val">—</div></div><div className="metric"><div className="metric-label">MA · 20</div><div className="metric-val">—</div></div><div className="metric"><div className="metric-label">Khối lượng</div><div className="metric-val">Mẫu</div></div></div></div>
              </Panel>}
            <Panel title="Các khung phân tích kỹ thuật" right={<span className="panel-kicker">CHƯA CÓ TÍN HIỆU TÍNH TOÁN</span>}>
              <div className="analysis-module-grid">
                <AnalysisModule title="Price Action" description="Khung đọc cấu trúc giá, xu hướng và vùng hỗ trợ / kháng cự." />
                <AnalysisModule title="Wyckoff" description="Khu vực cho các giai đoạn tích lũy, phân phối và hành vi giá." />
                <AnalysisModule title="ICT / Smart Money Concepts" description="Khung diễn giải cấu trúc thị trường và vùng thanh khoản." />
                <AnalysisModule title="Volume Analysis" description="Đọc khối lượng giao dịch cùng chuyển động giá." />
              </div>
            </Panel>
            <Panel title="Order Flow" right={<span className="status-tag prepared">ĐANG CHUẨN BỊ</span>}><div className="panel-body"><div className="notice">Order Flow chưa khả dụng. Không có dữ liệu dòng lệnh hoặc dòng tiền tổ chức được hiển thị ở đây.</div></div></Panel>
          </> : isSsiMode ? <>
            <Panel title="Thông tin tài chính" right={<span className="panel-kicker">SSI</span>}><div className="empty-state"><div className="empty-title">Chưa có dữ liệu</div><div className="empty-copy">Chưa có số liệu tài chính SSI trong ứng dụng.</div></div></Panel>
            <Panel title="Khung định giá & chất lượng" right={<span className="panel-kicker">CHƯA CÓ DỮ LIỆU</span>}><div className="panel-body"><div className="empty-copy">Chưa có dữ liệu để tính toán định giá hoặc chất lượng doanh nghiệp.</div></div></Panel>
          </> : profile ? <>
            <Panel title="Thông tin tài chính" right={<span className="panel-kicker">ĐƠN VỊ: TỶ ĐỒNG · DEMO</span>}>
              <div className="metric-grid"><div className="metric"><div className="metric-label">Vốn hóa</div><div className="metric-val">{fmt(profile.marketCapBillion)} tỷ</div></div><div className="metric"><div className="metric-label">P/E</div><div className="metric-val">{fmt(profile.peRatio)}x</div></div><div className="metric"><div className="metric-label">EPS</div><div className="metric-val">{fmt(profile.eps)}</div></div><div className="metric"><div className="metric-label">Doanh thu</div><div className="metric-val">{fmt(profile.revenueBillion)} tỷ</div></div><div className="metric"><div className="metric-label">Biên lợi nhuận</div><div className="metric-val">{fmt(profile.profitMargin)}%</div></div><div className="metric"><div className="metric-label">Ngành</div><div className="metric-val">{profile.sector}</div></div><div className="metric"><div className="metric-label">Sàn</div><div className="metric-val">{profile.exchange}</div></div><div className="metric"><div className="metric-label">Giá mẫu</div><div className="metric-val">{fmt(profile.price)} nghìn</div></div></div>
            </Panel>
            <Panel title="Khung định giá & chất lượng" right={<span className="status-tag prepared">THAM KHẢO MẪU</span>}><div className="panel-body"><div className="notice">Các chỉ số tài chính là dữ liệu mẫu. Chưa có mô hình định giá, so sánh doanh nghiệp cùng ngành hoặc đánh giá chất lượng lợi nhuận được triển khai.</div></div></Panel>
            <Panel title="Các khung phân tích đầu tư" right={<span className="panel-kicker">CHƯA CÓ KẾT LUẬN ĐẦU TƯ</span>}>
              <div className="analysis-module-grid">
                <AnalysisModule title="Báo cáo tài chính" description="Khu vực cho báo cáo kết quả kinh doanh, bảng cân đối và lưu chuyển tiền tệ." />
                <AnalysisModule title="Hiệu quả doanh nghiệp" description="Theo dõi tăng trưởng, khả năng sinh lời và các tỷ số cơ bản." />
                <AnalysisModule title="Định giá & DCF" description="Khung cho giả định dòng tiền và định giá; hiện chưa tính giá trị hợp lý." />
                <AnalysisModule title="Wyckoff dài hạn" description="Khu vực phân tích cấu trúc tích lũy và phân phối trên khung dài hạn." />
              </div>
            </Panel>
          </> : <Panel title="Thông tin tài chính"><div className="empty-state"><div className="empty-title">Chưa có dữ liệu</div><div className="empty-copy">Chưa có dữ liệu hồ sơ cho mã này.</div></div></Panel>}
        </>}
      </div>
    </div>
    <div className="footer-note">{!marketQuery.data ? 'ĐANG TẢI TRẠNG THÁI NGUỒN DỮ LIỆU' : isSsiMode ? 'NGUỒN: SSI FASTCONNECT · CHỈ HIỂN THỊ OHLC LỊCH SỬ VÀ THỜI ĐIỂM LẤY DỮ LIỆU' : 'DỮ LIỆU HỒ SƠ MẪU · KHÔNG PHẢI GIÁ THỜI GIAN THỰC'}</div>
  </main>;
}

function HoldingModal({ initial, stocks: defaultStocks, source, onClose, onSave }: { initial?: Holding; stocks: StockListItem[]; source: 'demo' | 'ssi_fastconnect'; onClose: () => void; onSave: (holding: Holding) => void }) {
  const [symbolSearch, setSymbolSearch] = useState('');
  const searchParams: GetStocksParams = { search: symbolSearch.trim() || undefined, limit: 50 };
  const searchQuery = useGetStocks(searchParams, { query: { enabled: symbolSearch.trim().length > 0, queryKey: getGetStocksQueryKey(searchParams) } });
  const stocks = symbolSearch.trim() ? searchQuery.data ?? [] : defaultStocks;
  const [symbol, setSymbol] = useState(initial?.symbol ?? '');
  const [purchasePrice, setPurchasePrice] = useState(initial ? String(initial.purchasePrice) : '');
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity) : '');
  const [error, setError] = useState('');
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const price = Number(purchasePrice); const qty = Number(quantity);
    if (!symbol || !Number.isFinite(price) || price < 100 || !Number.isInteger(qty) || qty <= 0) { setError('Vui lòng nhập mã hợp lệ, giá mua theo đồng (từ 100 đ) và số lượng nguyên lớn hơn 0.'); return; }
    onSave({ id: initial?.id ?? `${symbol}-${Date.now()}`, symbol: symbol.toUpperCase(), purchasePrice: price, quantity: qty });
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="holding-title">
     <header className="modal-head"><div><div className="eyebrow" style={{ marginBottom: 5 }}>Danh mục cá nhân · lưu theo tài khoản</div><h2 className="modal-title" id="holding-title">{initial ? 'Sửa khoản nắm giữ' : 'Thêm khoản nắm giữ'}</h2></div><button className="icon-btn" aria-label="Đóng" data-testid="button-close-holding" onClick={onClose}><X /></button></header>
    <form className="modal-body" onSubmit={handleSubmit} noValidate><div className="form-grid">
        {!initial && <label className="field"><span className="field-label">Tìm mã</span><input className="input" data-testid="input-holding-search" value={symbolSearch} onChange={e => setSymbolSearch(e.target.value)} placeholder="Ví dụ: FPT" /></label>}
        <label className="field"><span className="field-label">Mã cổ phiếu</span><select className="select" data-testid="select-holding-symbol" value={symbol} onChange={e => setSymbol(e.target.value)} required disabled={!!initial}><option value="">{source === 'demo' ? 'Chọn mã từ dữ liệu mẫu' : stocks.length ? 'Chọn mã' : 'Không tìm thấy mã'}</option>{stocks.map(s => <option key={s.symbol} value={s.symbol}>{s.symbol} · {s.companyName}</option>)}{symbol && !stocks.some(s => s.symbol === symbol) && <option value={symbol}>{symbol}</option>}</select></label>
      <label className="field"><span className="field-label">Giá mua (đồng/cp)</span><input className="input" data-testid="input-purchase-price" type="number" min="100" step="any" value={purchasePrice} onChange={e => setPurchasePrice(e.target.value)} placeholder="Ví dụ: 82500" required /></label>
      <label className="field"><span className="field-label">Số lượng (cổ phiếu)</span><input className="input" data-testid="input-quantity" type="number" min="1" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="Ví dụ: 100" required /></label>
      </div>{error && <div role="alert" style={{ color: '#b92b35', fontSize: 11, marginTop: 12 }}>{error}</div>}<div className="notice" style={{ marginTop: 15 }}>{source === 'demo' ? 'Giá hiện tại và thông tin doanh nghiệp là dữ liệu mẫu. Giá mua và số lượng được lưu riêng trong tài khoản của bạn.' : 'Danh mục được định giá theo giá đóng cửa SSI gần nhất, không phải giá trực tiếp. Giá mua và số lượng được lưu riêng trong tài khoản của bạn.'}</div><div className="modal-actions"><button type="button" className="btn" onClick={onClose} data-testid="button-cancel-holding">Hủy</button><button className="btn btn-primary" type="submit" data-testid="button-save-holding"><Check /> Lưu khoản nắm giữ</button></div></form>
  </section></div>;
}
function Portfolio() {
  const { isLoaded, isSignedIn } = useUser();
  const queryClient = useQueryClient();
  const marketQuery = useGetMarketDashboard({ query: { queryKey: getGetMarketDashboardQueryKey() } });
  const source = (marketQuery.data as MarketDashboard | undefined)?.source ?? 'demo';
  const sourceReady = marketQuery.data != null;
  const isSsiMode = source === 'ssi_fastconnect';
  const stocksQuery = useGetStocks({ limit: 50 }, { query: { queryKey: getGetStocksQueryKey({ limit: 50 }) } });
  const portfolioQuery = useGetPortfolio({
    query: {
      enabled: isLoaded && !!isSignedIn,
      queryKey: getGetPortfolioQueryKey(),
      staleTime: 15_000,
    },
  });
  const stocks = stocksQuery.data ?? [];
  const portfolio = portfolioQuery.data as ApiPortfolio | undefined;
  const holdings = portfolio?.holdings ?? [];
  const [modal, setModal] = useState<{ open: boolean; holding?: Holding }>({ open: false });
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [legacyHoldings, setLegacyHoldings] = useState<Holding[]>(loadHoldings);
  const saveHolding = useSavePortfolioHolding();
  const deleteHolding = useDeletePortfolioHolding();
  const rows = holdings.map(h => {
    const currentPrice = h.currentPrice;
    const marketValue = currentPrice == null ? null : currentPrice * h.quantity;
    return {
      ...h,
      id: h.symbol,
      marketValue,
      cost: h.purchasePrice * h.quantity,
      profit: currentPrice == null ? null : (currentPrice - h.purchasePrice) * h.quantity,
    };
  });
  const allPriced = rows.every(r => r.marketValue != null); const totalValue = rows.reduce((a, r) => a + (r.marketValue ?? 0), 0); const totalCost = rows.reduce((a, r) => a + r.cost, 0); const totalProfit = totalValue - totalCost; const riskSymbol = allPriced && rows.length && totalValue > 0 ? rows.reduce((a, b) => (a.marketValue ?? 0) > (b.marketValue ?? 0) ? a : b) : undefined; const concentration = riskSymbol && totalValue ? (riskSymbol.marketValue ?? 0) / totalValue * 100 : 0;
  const save = (holding: Holding) => {
    saveHolding.mutate(
      { symbol: holding.symbol, data: { purchasePrice: holding.purchasePrice, quantity: holding.quantity } },
      {
        onSuccess: async () => {
          setModal({ open: false });
          await queryClient.invalidateQueries({ queryKey: getGetPortfolioQueryKey() });
        },
      },
    );
  };
  const remove = (h: Holding) => {
    if (window.confirm(`Xóa ${h.symbol} khỏi danh mục của bạn?`)) {
      deleteHolding.mutate(
        { symbol: h.symbol },
        { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetPortfolioQueryKey() }) },
      );
    }
  };
  const importLegacy = async () => {
    setImporting(true);
    setImportMessage('');
    try {
      const grouped = new Map<string, { quantity: number; totalCost: number }>();
      for (const holding of legacyHoldings) {
        const existing = grouped.get(holding.symbol) ?? { quantity: 0, totalCost: 0 };
        existing.quantity += holding.quantity;
        existing.totalCost += holding.purchasePrice * holding.quantity;
        grouped.set(holding.symbol, existing);
      }
      for (const [symbol, total] of grouped) {
        await saveHolding.mutateAsync({
          symbol,
          data: {
            // Holdings saved in the browser were entered in thousand VND.
            purchasePrice: total.totalCost / total.quantity * 1000,
            quantity: total.quantity,
          },
        });
      }
      localStorage.removeItem(STORAGE_KEY);
      setLegacyHoldings([]);
      await queryClient.invalidateQueries({ queryKey: getGetPortfolioQueryKey() });
      setImportMessage('Đã nhập danh mục từ trình duyệt vào tài khoản.');
    } catch {
      setImportMessage('Chưa nhập xong. Dữ liệu cũ vẫn được giữ trên trình duyệt; bạn có thể thử lại an toàn.');
    } finally {
      setImporting(false);
    }
  };
  if (!isLoaded) {
    return <main className="content"><div className="page-head"><div><div className="eyebrow">Theo dõi cá nhân</div><h1>Danh mục của tôi</h1></div></div><LoadingPanel height={180} /></main>;
  }
  if (!isSignedIn) {
    return <main className="content"><div className="page-head"><div><div className="eyebrow">Theo dõi cá nhân</div><h1>Danh mục của tôi</h1><p className="head-sub">Đăng nhập để lưu giá vốn và số lượng riêng theo tài khoản.</p></div></div><AuthRequired feature="Danh mục đầu tư" /></main>;
  }
  return <main className="content">
     <div className="page-head"><div><div className="eyebrow">Theo dõi cá nhân · đồng bộ theo tài khoản</div><h1>Danh mục của tôi</h1><p className="head-sub">Ghi nhận giá vốn và theo dõi danh mục theo tài khoản.</p></div><div>{sourceReady ? <SourceTag source={source} /> : <span className="status-tag">ĐANG TẢI</span>}<button className="btn btn-primary" style={{ marginLeft: 10 }} data-testid="button-add-holding" onClick={() => setModal({ open: true })}><Plus /> Thêm khoản nắm giữ</button></div></div>
     <div className="notice" style={{ marginBottom: 14 }}><strong>Riêng tư:</strong> Giá mua và số lượng lưu riêng theo tài khoản. {isSsiMode ? 'Định giá theo giá đóng cửa SSI gần nhất, không phải giá trực tiếp.' : 'Giá hiện tại là dữ liệu mẫu, không phải giá thời gian thực.'} Đơn vị: đồng/cổ phiếu.</div>
    {legacyHoldings.length > 0 && <div className="legacy-import" role="status"><div><strong>Phát hiện danh mục lưu trên trình duyệt</strong><span>{legacyHoldings.length} khoản cũ chưa được nhập; các khoản trùng mã sẽ gộp theo giá vốn bình quân.</span></div><button className="btn" disabled={importing} onClick={() => void importLegacy()}>{importing ? 'Đang nhập...' : 'Nhập vào tài khoản'}</button></div>}
    {importMessage && <div className="notice" role="status" style={{ marginBottom: 14 }}>{importMessage}</div>}
    {portfolioQuery.isLoading || !sourceReady ? <LoadingPanel height={150} /> : portfolioQuery.isError ? <ErrorPanel onRetry={() => void portfolioQuery.refetch()} message="Không thể tải danh mục." /> : <>
       <section className="panel" style={{ marginBottom: 15 }}><div className="holding-summary"><div className="stat-cell"><div className="stat-label">{isSsiMode ? 'Giá trị theo giá đóng cửa' : 'Giá trị theo giá mẫu'}</div><div className="stat-value">{!allPriced ? 'Chưa có dữ liệu' : <>{fmtInt(totalValue)}<span style={{ fontSize: 10, color: '#8c8880' }}> đ</span></>}</div><div className="stat-foot">{isSsiMode ? 'Giá đóng cửa SSI, không phải giá trực tiếp' : 'Cập nhật theo dữ liệu mẫu'}</div></div><div className="stat-cell"><div className="stat-label">Lãi / lỗ tạm tính</div><div className={`stat-value ${allPriced ? pctClass(totalProfit) : ''}`}>{!allPriced ? 'Chưa có dữ liệu' : <>{signed(totalProfit, 0)}<span style={{ fontSize: 10 }}> đ</span></>}</div><div className={`stat-foot ${allPriced ? pctClass(totalProfit) : ''}`}>{!allPriced ? 'Thiếu giá cho một số mã' : totalCost ? `${signed(totalProfit / totalCost * 100)}% trên giá vốn` : 'Chưa có giá vốn'}</div></div><div className="stat-cell"><div className="stat-label">Tập trung lớn nhất</div><div className="stat-value">{!allPriced ? 'Chưa có dữ liệu' : riskSymbol ? `${riskSymbol.symbol} · ${fmt(concentration, 1)}%` : '—'}</div><div className="stat-foot">Tóm tắt tỷ trọng theo giá hiện có</div></div></div>
       {rows.length ? <div className="table-wrap"><table><thead><tr><th>Mã / Doanh nghiệp</th><th>Giá vốn (đ)</th><th>{isSsiMode ? 'Giá đóng cửa (đ)' : 'Giá mẫu (đ)'}</th><th>Số lượng</th><th>Giá trị (đ)</th><th>Lãi / lỗ (đ)</th><th>Tỷ trọng</th><th>Thao tác</th></tr></thead><tbody>{rows.map(row => <tr key={row.id} data-testid={`row-holding-${row.id}`}><td><div className="ticker">{row.symbol}</div><div className="company">{row.companyName}</div></td><td className="mono">{fmtInt(row.purchasePrice)}</td><td className="mono">{row.currentPrice == null ? 'Chưa có dữ liệu' : <>{fmtInt(row.currentPrice)}{row.priceDate && <div className="mini-desc" style={{ marginTop: 3 }}>Đóng cửa {formatDay(row.priceDate)}</div>}</>}</td><td className="mono">{fmtInt(row.quantity)}</td><td className="mono">{row.marketValue == null ? 'Chưa có dữ liệu' : fmtInt(row.marketValue)}</td><td className={`mono ${row.profit == null ? '' : pctClass(row.profit)}`}>{row.profit == null ? 'Chưa có dữ liệu' : <>{signed(row.profit, 0)}<div style={{ fontSize: 9, marginTop: 3 }}>{row.cost ? `${signed(row.profit / row.cost * 100)}%` : '—'}</div></>}</td><td><div className="mono">{!allPriced || row.marketValue == null || !totalValue ? '—' : `${fmt(row.marketValue / totalValue * 100, 1)}%`}</div><div className="allocation"><span style={{ width: `${allPriced && row.marketValue != null && totalValue ? row.marketValue / totalValue * 100 : 0}%` }} /></div></td><td><div className="holding-actions"><button className="icon-btn" aria-label={`Sửa ${row.symbol}`} data-testid={`button-edit-${row.id}`} onClick={() => setModal({ open: true, holding: row })}><Pencil /></button><button className="icon-btn" aria-label={`Xóa ${row.symbol}`} data-testid={`button-delete-${row.id}`} onClick={() => remove(row)}><Trash2 /></button></div></td></tr>)}</tbody></table></div> :
        <div className="empty-state"><div className="empty-icon"><Wallet /></div><div className="empty-title">Danh mục đang trống</div><div className="empty-copy">Thêm mã, giá mua (đồng/cp) và số lượng để xem giá trị, lãi/lỗ và tỷ trọng.</div><button className="btn btn-primary" style={{ marginTop: 16 }} data-testid="button-empty-add-holding" onClick={() => setModal({ open: true })}><Plus /> Thêm khoản đầu tiên</button></div>}
      </section>
       {rows.length > 0 && allPriced && <div className="grid-two"><Panel title="Tóm tắt rủi ro đơn giản" right={<ShieldAlert size={14} color="#897b61" />}><div className="panel-body"><div className="notice">{concentration >= 50 ? <><strong>Tỷ trọng tập trung:</strong> {riskSymbol?.symbol} chiếm {fmt(concentration, 1)}% giá trị danh mục. Cân nhắc tự đánh giá mức độ tập trung.</> : <><strong>Phân bổ theo dữ liệu hiện có:</strong> Mã lớn nhất chiếm {fmt(concentration, 1)}% giá trị danh mục. Đây chỉ là thống kê tỷ trọng đơn giản, không phải đánh giá rủi ro đầu tư.</>}</div></div></Panel><Panel title="Cách tính" right={<span className="panel-kicker">ĐỒNG/CỔ PHIẾU</span>}><div className="panel-body" style={{ color: '#77736c', fontSize: 11, lineHeight: 1.7 }}>Giá trị = {isSsiMode ? 'giá đóng cửa SSI' : 'giá mẫu'} × số lượng. Lãi/lỗ = ({isSsiMode ? 'giá đóng cửa' : 'giá mẫu'} − giá mua) × số lượng, chưa gồm phí và thuế. Danh mục được lưu theo tài khoản.</div></Panel></div>}
    </>}
     {(saveHolding.isError || deleteHolding.isError) && <div className="form-error" role="alert">Không thể lưu thay đổi. Kiểm tra mã cổ phiếu và thử lại.</div>}
      {modal.open && <HoldingModal initial={modal.holding} stocks={modal.holding ? stocks : stocks.filter((stock) => !holdings.some((holding) => holding.symbol === stock.symbol))} source={source} onClose={() => setModal({ open: false })} onSave={save} />}
  </main>;
}

function AssistantPage() {
  return <main className="content">
    <div className="page-head"><div><div className="eyebrow">Trạng thái năng lực</div><h1>Trợ lý AI</h1><p className="head-sub">Không gian nghiên cứu hỗ trợ — chưa kết nối mô hình AI.</p></div><span className="status-tag prepared">CHƯA KẾT NỐI</span></div>
    <div className="assistant-layout">
      <section className="panel assistant-intro"><span className="assistant-badge"><Sparkles size={13} /> MT RESEARCH ASSISTANT</span><h2 className="assistant-title">Từ câu hỏi đầu tư đến góc nhìn có cấu trúc.</h2><p className="assistant-copy">Trợ lý được định hướng để giúp nhà đầu tư cá nhân tổ chức thông tin, so sánh doanh nghiệp và hiểu rõ các khái niệm tài chính. Hiện chưa có kết nối AI — không có câu trả lời nghiên cứu nào được tạo ra trong phiên bản này.</p><button className="btn assistant-disabled" disabled data-testid="button-assistant-disabled"><MessageSquareText /> Trò chuyện sẽ khả dụng khi kết nối AI</button></section>
      <Panel title="Phạm vi dự kiến" right={<span className="panel-kicker">CHƯA KÍCH HOẠT</span>}>
        <div style={{ padding: '3px 17px' }}><div className="capability"><div className="cap-icon"><Search /></div><div><div className="cap-title">Nghiên cứu mã cổ phiếu</div><div className="cap-copy">Định hướng tổng hợp dữ liệu doanh nghiệp có nguồn tham chiếu.</div></div></div><div className="capability"><div className="cap-icon"><ClipboardList /></div><div><div className="cap-title">So sánh doanh nghiệp</div><div className="cap-copy">Đối chiếu chỉ số, mô hình kinh doanh và các giả định.</div></div></div><div className="capability"><div className="cap-icon"><Lightbulb /></div><div><div className="cap-title">Giải thích khái niệm</div><div className="cap-copy">Diễn giải thuật ngữ tài chính theo cách dễ kiểm chứng.</div></div></div><div className="capability"><div className="cap-icon"><BriefcaseBusiness /></div><div><div className="cap-title">Góc nhìn danh mục</div><div className="cap-copy">Gợi ý câu hỏi về phân bổ; không thay thế tư vấn đầu tư.</div></div></div></div>
      </Panel>
    </div>
    <Panel title="Tình trạng triển khai" right={<span className="panel-kicker">MINH BẠCH TÍNH NĂNG</span>} className="" >
       <div><div className="feature-row"><div><div className="feature-title">Nghiên cứu và trích dẫn nguồn</div><div className="feature-sub">Chưa kết nối nguồn dữ liệu hoặc mô hình</div></div><span className="status-tag">Chưa khả dụng</span></div><div className="feature-row"><div><div className="feature-title">So sánh và giải thích</div><div className="feature-sub">Mới ở mức phạm vi dự kiến</div></div><span className="status-tag">Chưa khả dụng</span></div><div className="feature-row"><div><div className="feature-title">Thông tin danh mục riêng tư</div><div className="feature-sub">Lưu theo tài khoản, không gửi tới AI chưa kết nối</div></div><span className="status-tag prepared">Theo tài khoản</span></div></div>
    </Panel>
    <div className="notice" style={{ marginTop: 15 }}><strong>Không tạo nội dung giả:</strong> Trợ lý hiện không đưa ra phân tích thị trường, khuyến nghị mua/bán hoặc câu trả lời do AI tạo.</div>
  </main>;
}

function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const marketQuery = useGetMarketDashboard({ query: { queryKey: getGetMarketDashboardQueryKey() } });
  const source = (marketQuery.data as MarketDashboard | undefined)?.source;
  const liveSource = source === 'ssi_fastconnect';
  return <div className="app-shell"><aside className="sidebar"><Link href="/" className="brand" data-testid="link-brand-home"><img src={`${basePath}/logo.png`} className="brand-mark" alt="" aria-hidden="true" /><div><div className="brand-name">MT STOCK</div><div className="brand-sub">RESEARCH WORKSPACE</div></div></Link><div className="nav-label">Không gian làm việc</div><nav className="nav-list" aria-label="Điều hướng chính">{NAV.map(item => { const Icon = item.icon; const active = location === item.href; return <Link key={item.href} href={item.href} className={`nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} data-testid={`link-nav-${item.href === '/' ? 'overview' : item.href.slice(1)}`}><Icon /><span>{item.label}</span></Link>; })}</nav><div className="sidebar-foot"><div style={{ color: '#74716b', fontSize: 10 }}><i className="status-dot" />{!source ? 'Đang xác định nguồn dữ liệu' : liveSource ? 'SSI FastConnect' : 'Môi trường trình diễn'}</div><div className="sidebar-note">{!source ? 'Đang tải trạng thái nguồn dữ liệu.' : liveSource ? 'Dữ liệu lịch sử từ SSI; phần chưa có dữ liệu thật không dùng số liệu mẫu.' : 'Dữ liệu mẫu, không phải dữ liệu giao dịch trực tiếp.'}</div></div></aside><div className="main-area"><header className="topbar"><div className="crumb">MT STOCK <span style={{ color: '#c5bfb4', margin: '0 7px' }}>/</span> {PAGE_NAMES[location] ?? 'Không gian nghiên cứu'}</div><div className="top-right">{source ? <SourceTag source={source} /> : <span className="status-tag">ĐANG TẢI</span>}<AuthControls /></div></header>{children}</div></div>;
}
function Router() {
  return <RoutedErrorBoundary><Shell><Switch>
    <Route path="/" component={MarketOverview} />
    <Route path="/trading" component={() => <StockAnalysis mode="technical" />} />
    <Route path="/investment" component={FundamentalAnalysisPage} />
    <Route path="/detail/:symbol" component={StockDetailPage} />
    <Route path="/portfolio" component={Portfolio} />
    <Route path="/scanner" component={VolumeSpikes} />
    <Route path="/assistant" component={AssistantPage} />
    <Route component={NotFound} />
  </Switch></Shell></RoutedErrorBoundary>;
}
function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}
function ClerkRoutes() {
  const [, setLocation] = useLocation();
  return <ClerkProvider
    publishableKey={clerkPubKey}
    proxyUrl={clerkProxyUrl}
    appearance={clerkAppearance}
    signInUrl={`${basePath}/sign-in`}
    signUpUrl={`${basePath}/sign-up`}
    localization={{
      ...viVN,
      formFieldInputPlaceholder__signUpPassword: 'Tạo mật khẩu',
      signIn: {
        ...viVN.signIn,
        start: {
          ...viVN.signIn?.start,
          title: 'Chào mừng trở lại',
          subtitle: 'Đăng nhập để truy cập tài khoản MT STOCK.',
        },
      },
      signUp: {
        ...viVN.signUp,
        start: {
          ...viVN.signUp?.start,
          title: 'Tạo tài khoản MT STOCK',
          subtitle: 'Lưu danh mục và danh sách theo dõi riêng.',
        },
      },
    }}
    routerPush={(to) => setLocation(stripBase(to))}
    routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
  >
    <ClerkQueryClientCacheInvalidator />
    <Switch>
      <Route path="/sign-in/*?" component={SignInPage} />
      <Route path="/sign-up/*?" component={SignUpPage} />
      <Route component={Router} />
    </Switch>
  </ClerkProvider>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={basePath}><ClerkRoutes /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
