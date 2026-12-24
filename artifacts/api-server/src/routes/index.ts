import { Router, type IRouter } from "express";
import healthRouter from "./health";
import marketRouter from "./market";
import companyRouter from "./companies";
import personalRouter from "./personal";
import scanRouter from "./scan";

const router: IRouter = Router();

router.use(healthRouter);
router.use(companyRouter);
router.use(marketRouter);
// Before personalRouter, which requires sign-in for everything passing through it.
router.use(scanRouter);
router.use(personalRouter);

export default router;
