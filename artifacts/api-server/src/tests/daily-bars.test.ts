import assert from "node:assert/strict";
import { test } from "node:test";
import { findMarketScreenerRows, findVolumeSpikes, targetSessionDate, type StoredBar } from "../lib/market-data/daily-bars";

function series(symbol: string, latest: number, average = 200_000, days = 21, exchange = "HOSE"): StoredBar[] {
  return Array.from({ length: days }, (_, index) => ({
    symbol,
    exchange,
    companyName: symbol,
    time: new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
    close: index === days - 1 ? 11_000 : 10_000,
    volume: index === days - 1 ? latest : average,
  }));
}

test("spike list applies ratio, liquidity, exchange and latest-session filters", () => {
  const bars = [
    ...series("AAA", 600_000),
    ...series("LOW", 300_000), // ratio 1.5
    ...series("THIN", 500_000, 50_000), // average below 100,000
    ...series("OLD", 900_000, 200_000, 21).map((bar) => ({ ...bar, time: bar.time.replace("2026", "2025") })),
    ...series("HNX1", 400_000, 200_000, 21, "HNX"),
  ];
  assert.deepEqual(findVolumeSpikes(bars).map((row) => row.symbol), ["AAA", "HNX1"]);
  const [row] = findVolumeSpikes(bars, "HOSE");
  assert.equal(row!.relativeVolume, 3);
  assert.ok(Math.abs(row!.changePercent - 10) < 1e-9);
});

test("market screener applies default relative volume, MA20, RSI, exchange and sort filters", () => {
  const bars = [
    ...series("AAA", 600_000),
    ...series("LOW", 300_000),
    ...series("THIN", 900_000, 50_000),
    ...series("HNX1", 400_000, 200_000, 21, "HNX"),
  ];
  assert.deepEqual(findMarketScreenerRows(bars).map((row) => row.symbol), ["AAA", "HNX1", "LOW"]);
  assert.deepEqual(findMarketScreenerRows(bars, { exchange: "HOSE" }).map((row) => row.symbol), ["AAA", "LOW"]);
  assert.deepEqual(findMarketScreenerRows(bars, {
    trend: "above_ma20",
    rsiMin: 99,
    rsiMax: 100,
    minRelativeVolume: 2,
    sort: "symbol",
    order: "asc",
  }).map((row) => row.symbol), ["AAA", "HNX1"]);
  const [row] = findMarketScreenerRows(bars, { exchange: "HOSE", sort: "relativeVolume", order: "asc" });
  assert.equal(row!.symbol, "LOW");
  assert.equal(row!.ma20, 10_050);
  assert.equal(row!.rsi14, 100);
});

test("target session skips unfinished days and weekends", () => {
  assert.equal(targetSessionDate(new Date("2026-12-24T04:00:00Z")), "2026-12-23");
  assert.equal(targetSessionDate(new Date("2026-12-24T09:00:00Z")), "2026-12-24");
  assert.equal(targetSessionDate(new Date("2026-12-27T09:00:00Z")), "2026-12-25");
});
