import { Router } from "express";
import { db } from "@workspace/db";
import { promoCodes, promoRedemptions } from "@workspace/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

const router = Router();

function normalizeCode(value: string) {
  return value.trim().toUpperCase();
}

export async function ensurePromoCodes() {
  const existing = await db.select({ id: promoCodes.id }).from(promoCodes).limit(1);
  if (existing.length) return;
  await db.insert(promoCodes).values([
    { code: "SHAKIL2026", maxUses: 100, maxUsesPerUser: 100 },
    { code: "BOTVIP", maxUses: 50, maxUsesPerUser: 50 },
    { code: "WELCOME", maxUses: 25, maxUsesPerUser: 25 },
  ]).onConflictDoNothing({ target: promoCodes.code });
}

export async function consumePromo(codeValue: string, sessionId: string) {
  await ensurePromoCodes();
  const code = normalizeCode(codeValue);
  return db.transaction(async (tx) => {
    const [promo] = await tx.select().from(promoCodes).where(eq(promoCodes.code, code)).limit(1);
    if (!promo || promo.disabled || promo.usedCount >= promo.maxUses) throw new Error("Invalid or exhausted promo code.");
    const [redemption] = await tx.select().from(promoRedemptions)
      .where(and(eq(promoRedemptions.promoCodeId, promo.id), eq(promoRedemptions.sessionId, sessionId))).limit(1);
    if (redemption && redemption.uses >= promo.maxUsesPerUser) throw new Error("This promo code has reached your per-user limit.");
    const updated = await tx.update(promoCodes)
      .set({ usedCount: sql`${promoCodes.usedCount} + 1` })
      .where(and(eq(promoCodes.id, promo.id), eq(promoCodes.disabled, false), sql`${promoCodes.usedCount} < ${promoCodes.maxUses}`))
      .returning({ id: promoCodes.id });
    if (!updated.length) throw new Error("Promo code is no longer available.");
    if (redemption) {
      await tx.update(promoRedemptions).set({ uses: sql`${promoRedemptions.uses} + 1`, updatedAt: new Date() })
        .where(eq(promoRedemptions.id, redemption.id));
    } else {
      await tx.insert(promoRedemptions).values({ promoCodeId: promo.id, sessionId, uses: 1 });
    }
    return promo;
  });
}

router.post("/promos/verify", async (req, res): Promise<void> => {
  const sessionId = req.headers["x-session-id"] as string | undefined;
  const parsed = z.object({ code: z.string().min(1) }).safeParse(req.body);
  if (!sessionId || !parsed.success) {
    res.status(400).json({ valid: false, error: "Promo code required." });
    return;
  }
  await ensurePromoCodes();
  const code = normalizeCode(parsed.data.code);
  const [promo] = await db.select().from(promoCodes).where(eq(promoCodes.code, code)).limit(1);
  const [redemption] = promo ? await db.select().from(promoRedemptions)
    .where(and(eq(promoRedemptions.promoCodeId, promo.id), eq(promoRedemptions.sessionId, sessionId))).limit(1) : [];
  const valid = Boolean(promo && !promo.disabled && promo.usedCount < promo.maxUses && (redemption?.uses ?? 0) < promo.maxUsesPerUser);
  res.json({ valid, remaining: promo ? Math.max(0, promo.maxUses - promo.usedCount) : 0, error: valid ? undefined : "Invalid or exhausted promo code." });
});

export default router;