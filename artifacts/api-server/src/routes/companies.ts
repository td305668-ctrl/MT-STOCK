import { Router, type IRouter } from "express";
import {
  GetCompanyFundamentalsParams,
  GetCompanyFundamentalsQueryParams,
  GetCompanyFundamentalsResponse,
  ImportCompanyFinancialCsvParams,
  ImportCompanyFinancialCsvBody,
  ImportCompanyFinancialCsvResponse,
} from "@workspace/api-zod";
import { getCompanyFundamentals } from "../lib/company-fundamentals";
import {
  parseCompanyFinancialCsv,
  persistCompanyFinancialCsv,
} from "../lib/company-fundamentals/csv-import";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();

router.get("/companies/:symbol/fundamentals", async (req, res): Promise<void> => {
  const params = GetCompanyFundamentalsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const query = GetCompanyFundamentalsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const result = await getCompanyFundamentals(
    params.data.symbol,
    query.data.refresh === "true",
  );
  res.json(GetCompanyFundamentalsResponse.parse(result));
});

router.post(
  "/companies/:symbol/fundamentals/import",
  requireAuth,
  async (req, res): Promise<void> => {
    const params = ImportCompanyFinancialCsvParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = ImportCompanyFinancialCsvBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const symbol = params.data.symbol.toUpperCase();
    const parsed = parseCompanyFinancialCsv(body.data.csv, symbol);
    if (parsed.error) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    try {
      const importedRows = await persistCompanyFinancialCsv(symbol, parsed.rows);
      res.json(
        ImportCompanyFinancialCsvResponse.parse({
          symbol,
          importedRows,
          rejectedRows: parsed.rejectedRows,
        }),
      );
    } catch (error) {
      req.log.error({ error, symbol }, "Company financial CSV import failed");
      res.status(500).json({
        error: "CSV chưa được xác nhận trong PostgreSQL. Hãy thử lại sau.",
      });
    }
  },
);

export default router;
