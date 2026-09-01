import { db } from "@workspace/db";
import { appSettings } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

export const DEFAULT_REPO_SETTING = "default_repo_url";
export const DEFAULT_REPO_URL = "https://github.com/CYBER-SHAKIL/Latest_update_V3_model.git";

export async function getDefaultRepo() {
  const [setting] = await db.select().from(appSettings).where(eq(appSettings.key, DEFAULT_REPO_SETTING)).limit(1);
  return setting?.value || DEFAULT_REPO_URL;
}

export async function setDefaultRepo(value: string) {
  const [setting] = await db.insert(appSettings).values({
    key: DEFAULT_REPO_SETTING,
    value,
  }).onConflictDoUpdate({
    target: appSettings.key,
    set: { value, updatedAt: new Date() },
  }).returning();
  return setting;
}