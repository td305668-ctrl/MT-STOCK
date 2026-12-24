import { Router, type IRouter } from "express";
import {
  AddWatchlistItemBody,
  AddWatchlistItemResponse,
  DeletePortfolioHoldingParams,
  DeletePortfolioHoldingResponse,
  GetPortfolioResponse,
  GetWatchlistResponse,
  RemoveWatchlistItemParams,
  RemoveWatchlistItemResponse,
  SavePortfolioHoldingBody,
  SavePortfolioHoldingParams,
  SavePortfolioHoldingResponse,
} from "@workspace/api-zod";
import {
  addUserWatchlistItem,
  getUserPortfolio,
  getUserWatchlist,
  removeUserPortfolioHolding,
  removeUserWatchlistItem,
  saveUserPortfolioHolding,
} from "../lib/personal-data";
import { getAuthenticatedUserId, requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);

router.get("/watchlist", async (req, res): Promise<void> => {
  const data = await getUserWatchlist(getAuthenticatedUserId(req));
  res.json(GetWatchlistResponse.parse(data));
});

router.post("/watchlist/items", async (req, res): Promise<void> => {
  const body = AddWatchlistItemBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const data = await addUserWatchlistItem(
    getAuthenticatedUserId(req),
    body.data.symbol,
  );
  if (!data) {
    res.status(404).json({ error: "Symbol was not found in the active market catalog." });
    return;
  }
  res.status(201).json(AddWatchlistItemResponse.parse(data));
});

router.delete("/watchlist/items/:symbol", async (req, res): Promise<void> => {
  const params = RemoveWatchlistItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const data = await removeUserWatchlistItem(
    getAuthenticatedUserId(req),
    params.data.symbol,
  );
  res.json(RemoveWatchlistItemResponse.parse(data));
});

router.get("/portfolio", async (req, res): Promise<void> => {
  const data = await getUserPortfolio(getAuthenticatedUserId(req));
  res.json(GetPortfolioResponse.parse(data));
});

router.put("/portfolio/holdings/:symbol", async (req, res): Promise<void> => {
  const params = SavePortfolioHoldingParams.safeParse(req.params);
  const body = SavePortfolioHoldingBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const data = await saveUserPortfolioHolding(
    getAuthenticatedUserId(req),
    params.data.symbol,
    {
      purchasePrice: body.data.purchasePrice,
      quantity: body.data.quantity,
      acquiredOn: body.data.acquiredOn?.toISOString().slice(0, 10) ?? null,
    },
  );
  if (!data) {
    res.status(404).json({ error: "Symbol was not found in the active market catalog." });
    return;
  }
  res.json(SavePortfolioHoldingResponse.parse(data));
});

router.delete(
  "/portfolio/holdings/:symbol",
  async (req, res): Promise<void> => {
    const params = DeletePortfolioHoldingParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const data = await removeUserPortfolioHolding(
      getAuthenticatedUserId(req),
      params.data.symbol,
    );
    res.json(DeletePortfolioHoldingResponse.parse(data));
  },
);

export default router;
