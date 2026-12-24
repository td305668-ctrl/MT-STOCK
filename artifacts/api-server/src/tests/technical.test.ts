import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateTechnicalIndicators } from "../lib/analysis/technical";

function bars(closes: number[], volumes: number[] = closes.map(() => 100)) {
  return closes.map((close, index) => ({
    time: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
    close,
    volume: volumes[index]!,
  }));
}
const rising = (length: number) => Array.from({ length }, (_, index) => index + 1);

test("MA20, average volume and relative volume use the documented windows", () => {
  const volumes = [999_999, ...Array(20).fill(100), 250];
  const result = calculateTechnicalIndicators(bars(rising(22), volumes));
  assert.equal(result.ma20, 12.5); // mean of closes 3..22
  assert.equal(result.averageVolume20, 100); // excludes the latest and anything older than 20
  assert.equal(result.relativeVolume, 2.5);
  assert.equal(result.volumeSpike, true);
  assert.equal(result.dataDate, "2026-01-22");
});

test("volume spike starts at exactly 2x", () => {
  const spike = (latest: number) =>
    calculateTechnicalIndicators(bars(rising(21), [...Array(20).fill(100), latest])).volumeSpike;
  assert.equal(spike(200), true);
  assert.equal(spike(199), false);
});

test("RSI 14 matches Wilder's smoothing and edge cases", () => {
  // Widely published worked example of Wilder's RSI.
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0];
  const rsi = (values: number[]) => calculateTechnicalIndicators(bars(values)).rsi14!;
  assert.ok(Math.abs(rsi(closes.slice(0, 15)) - 70.46) < 0.01);
  assert.ok(Math.abs(rsi(closes) - 66.25) < 0.01);
  assert.equal(rsi(rising(15)), 100);
  assert.equal(rsi([...rising(15)].reverse()), 0);
  assert.equal(rsi(Array(15).fill(10)), 50);
});

test("values stay null until there is enough history", () => {
  const at = (length: number) => calculateTechnicalIndicators(bars(rising(length)));
  assert.equal(at(14).rsi14, null);
  assert.notEqual(at(15).rsi14, null);
  assert.equal(at(19).ma20, null);
  assert.notEqual(at(20).ma20, null);
  assert.equal(at(20).relativeVolume, null);
  assert.equal(at(20).volumeSpike, null);
  assert.notEqual(at(21).relativeVolume, null);
  assert.equal(at(0).dataDate, null);
});

test("zero average volume gives no ratio instead of infinity", () => {
  const result = calculateTechnicalIndicators(bars(rising(21), [...Array(20).fill(0), 500]));
  assert.equal(result.relativeVolume, null);
  assert.equal(result.volumeSpike, null);
});
