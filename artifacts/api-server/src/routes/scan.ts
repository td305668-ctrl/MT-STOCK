import { Router, type IRouter } from "express";
import {
  GetMarketScreenerQueryParams,
  GetMarketScreenerResponse,
  GetVolumeSpikesQueryParams,
  GetVolumeSpikesResponse,
  SyncDailyBarsQueryParams,
  SyncDailyBarsResponse,
} from "@workspace/api-zod";
import { listMarketScreenerRows, listVolumeSpikes, syncDailyBarsBatch } from "../lib/market-data/daily-bars";
import { getConfiguredMarketSource } from "../lib/market-data/provider";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();

router.get("/scan/volume-spikes", async (req, res): Promise<void> => {
  const query = GetVolumeSpikesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const items =
    getConfiguredMarketSource() === "ssi_fastconnect" ? await listVolumeSpikes(query.data.exchange) : [];
  res.json(GetVolumeSpikesResponse.parse(items));
});

router.get("/scan/market", async (req, res): Promise<void> => {
  const query = GetMarketScreenerQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  if (query.data.rsiMin != null && query.data.rsiMax != null && query.data.rsiMin > query.data.rsiMax) {
    res.status(400).json({ error: "RSI thấp nhất không thể lớn hơn RSI cao nhất." });
    return;
  }
  const items =
    getConfiguredMarketSource() === "ssi_fastconnect" ? await listMarketScreenerRows(query.data) : [];
  res.json(GetMarketScreenerResponse.parse(items));
});

router.post("/scan/daily-bars", requireAuth, async (req, res): Promise<void> => {
  const query = SyncDailyBarsQueryParams.safeParse(req.query);
  const since = query.success && query.data.since ? new Date(query.data.since) : undefined;
  if (!query.success || (since && Number.isNaN(since.getTime()))) {
    res.status(400).json({ error: "Invalid sync request." });
    return;
  }
  if (getConfiguredMarketSource() !== "ssi_fastconnect") {
    res.status(404).json({ error: "Chưa có dữ liệu SSI." });
    return;
  }
  const progress = await syncDailyBarsBatch(since);
  if (!progress) {
    res.status(409).json({ error: "Đang có lượt cập nhật khác." });
    return;
  }
  res.json(SyncDailyBarsResponse.parse(progress));
});

export default router;
