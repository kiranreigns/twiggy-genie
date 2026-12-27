import { z } from "zod";

const bool = z.union([z.boolean(), z.string()]).transform((v) => v === true || v === "true" || v === "1");

const noSlash = (u: string) => u.replace(/\/+$/, "");

const Env = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default("0.0.0.0"),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:4000").transform(noSlash),
  /** The web app, where people approve a connection from ChatGPT and others. */
  WEB_BASE_URL: z.string().url().default("http://localhost:3000").transform(noSlash),
  DATABASE_URL: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  JWT_SECRET: z.string().min(16),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  EVAL_TOKEN_ENABLED: bool.default(true),
  ENFORCE_OPEN_HOURS: bool.default(false),
  SIM_SPEED: z.coerce.number().positive().default(1),
  SIM_ENABLED: bool.default(true),
  DELIVERY_FEE: z.coerce.number().int().min(0).default(0),
  PREVIEW_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().positive().default(24),
  MCP_TOKEN_TTL_DAYS: z.coerce.number().positive().default(30),
  /** Genie messages allowed per 24 hours, so a public site can't run up the AI bill. 0 means no limit. */
  GENIE_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(0).default(0),
  GENIE_DAILY_LIMIT_TOTAL: z.coerce.number().int().min(0).default(0),
  LOG_LEVEL: z.string().default("info"),
});
export type Config = z.infer<typeof Env> & { corsOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse({ ...env, PUBLIC_BASE_URL: env.PUBLIC_BASE_URL ?? env.RENDER_EXTERNAL_URL });
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === "production" && /change-?me/i.test(c.JWT_SECRET)) {
    throw new Error("JWT_SECRET is a published placeholder. Set a real one in production (openssl rand -hex 32)");
  }
  return { ...c, corsOrigins: c.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) };
}
