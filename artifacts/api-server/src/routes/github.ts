import { Router } from "express";
import { validateRepoUrl } from "../lib/github.js";
import { z } from "zod";

const router = Router();

// Validate a GitHub repo URL (no auth needed for public repos)
router.post("/github/validate-repo", async (req, res): Promise<void> => {
  const schema = z.object({ repoUrl: z.string().min(5) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Repo URL required" });
    return;
  }

  try {
    const info = await validateRepoUrl(parsed.data.repoUrl);
    res.json({
      valid: true,
      owner: info.owner,
      repo: info.repo,
      fullName: info.fullName,
      htmlUrl: info.htmlUrl,
      cloneUrl: info.cloneUrl,
      isPublic: info.isPublic,
      description: info.description,
      stars: info.stars,
      defaultBranch: info.defaultBranch,
    });
  } catch (e: unknown) {
    res.status(400).json({ valid: false, error: (e as Error).message });
  }
});

export default router;
