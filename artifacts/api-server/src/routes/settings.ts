import { Router } from "express";
import { getDefaultRepo } from "../lib/settings.js";

const router = Router();

router.get("/settings", async (_req, res) => {
  res.json({ defaultRepoUrl: await getDefaultRepo() });
});

export default router;