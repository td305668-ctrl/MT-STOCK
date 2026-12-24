import assert from "node:assert/strict";
import { test } from "node:test";
import { buildStoredStockDetail, type StoredSsiDailyBar } from "../lib/market-data/stored-stock-detail";

function barsFor(sessions: number): StoredSsiDailyBar[] {
  return Array.from({ length: sessions }, (_, index) => ({
    symbol: "AAA",
    companyName: "Alpha",
    exchange: "HOSE",
    time: new Date(Date.UTC(2025, 0, 1 + index)).toISOString().slice(0, 10),
    open: 99 + index,
    high: 101 + index,
    low: 98 + index,
    close: 100 + index,
    volume: 1_000 + index * 10,
  }));
}

test("stored stock detail builds OHLCV indicators and only computable performance", () => {
  const bars = barsFor(40);
  const detail = buildStoredStockDetail(bars);
  assert.ok(detail);
  assert.equal(detail.symbol, "AAA");
  assert.equal(detail.close, 139);
  assert.equal(detail.changePercent, (1 / 138) * 100);
  assert.equal(detail.open, 138);
  assert.equal(detail.high, 140);
  assert.equal(detail.low, 137);
  assert.equal(detail.volume, 1_390);
  assert.ok(detail.averageVolume20 != null);
  assert.equal(detail.rsi14, 100);
  assert.ok(detail.performance.oneWeekPct != null);
  assert.ok(detail.performance.oneMonthPct != null);
  assert.equal(detail.performance.threeMonthsPct, null);
  assert.equal(detail.performance.sixMonthsPct, null);
  assert.equal(detail.performance.oneYearPct, null);
});

test("stored stock detail computes one-year performance only when 253 sessions exist", () => {
  const detail = buildStoredStockDetail(barsFor(253));
  assert.ok(detail);
  assert.equal(detail.performance.oneYearPct, ((352 - 100) / 100) * 100);
});

test("stored stock detail returns no snapshot when no completed SSI bars exist", () => {
  assert.equal(buildStoredStockDetail([]), null);
});
