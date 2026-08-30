import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import botsRouter from "./bots.js";
import githubRouter from "./github.js";
import deployRouter from "./deploy.js";
import adminRouter from "./admin.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(botsRouter);
router.use(githubRouter);
router.use(deployRouter);
router.use(adminRouter);

export default router;
