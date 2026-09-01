import { pgTable, serial, text, timestamp, integer, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const githubConnections = pgTable("github_connections", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  githubToken: text("github_token").notNull(),
  githubUsername: text("github_username").notNull(),
  githubAvatar: text("github_avatar"),
  connectedAt: timestamp("connected_at").defaultNow().notNull(),
});

export const bots = pgTable("bots", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  botType: text("bot_type").notNull().default("facebook"),
  botName: text("bot_name").notNull(),
  prefix: text("prefix").default("!"),
  ownerName: text("owner_name"),
  adminUid: text("admin_uid"),
  appstate: text("appstate"),
  telegramToken: text("telegram_token"),
  language: text("language").default("en"),
  githubUsername: text("github_username"),
  forkedRepoUrl: text("forked_repo_url"),
  renderDeployUrl: text("render_deploy_url"),
  railwayProjectId: text("railway_project_id"),
  railwayServiceId: text("railway_service_id"),
  railwayEnvironmentId: text("railway_environment_id"),
  railwayDeploymentId: text("railway_deployment_id"),
  railwayUrl: text("railway_url"),
  status: text("status").default("offline"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastActive: timestamp("last_active"),
});

export const deployments = pgTable("deployments", {
  id: serial("id").primaryKey(),
  botId: integer("bot_id").references(() => bots.id),
  sessionId: text("session_id").notNull(),
  platform: text("platform").notNull(),
  status: text("status").default("pending"),
  renderDeployUrl: text("render_deploy_url"),
  railwayDeploymentId: text("railway_deployment_id"),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

export const deploymentLogs = pgTable("deployment_logs", {
  id: serial("id").primaryKey(),
  deploymentId: integer("deployment_id").references(() => deployments.id),
  level: text("level").default("info"),
  message: text("message").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const promoCodes = pgTable("promo_codes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  maxUses: integer("max_uses").notNull().default(1),
  maxUsesPerUser: integer("max_uses_per_user").notNull().default(1),
  usedCount: integer("used_count").notNull().default(0),
  disabled: boolean("disabled").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const promoRedemptions = pgTable("promo_redemptions", {
  id: serial("id").primaryKey(),
  promoCodeId: integer("promo_code_id").references(() => promoCodes.id).notNull(),
  sessionId: text("session_id").notNull(),
  uses: integer("uses").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  promoUserUnique: uniqueIndex("promo_redemptions_code_user_unique").on(table.promoCodeId, table.sessionId),
}));

export const insertBotSchema = createInsertSchema(bots).omit({ id: true, createdAt: true, lastActive: true });
export const insertDeploymentSchema = createInsertSchema(deployments).omit({ id: true, startedAt: true });

export type Bot = typeof bots.$inferSelect;
export type InsertBot = z.infer<typeof insertBotSchema>;
export type Deployment = typeof deployments.$inferSelect;
export type GithubConnection = typeof githubConnections.$inferSelect;
