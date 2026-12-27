import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { AppContext } from "./context";
import { errorHandler } from "./errors";
import { registerMcpRoutes } from "./mcp";
import { registerOAuthRoutes } from "./oauth";
import { registerRoutes } from "./routes";

export async function buildApp(ctx: AppContext) {
  const app = Fastify({
    logger: {
      level: ctx.config.LOG_LEVEL,
      redact: { paths: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]', "*.password", "*.token"], censor: "[redacted]" },
    },
    bodyLimit: 256 * 1024,
    trustProxy: true,
    genReqId: () => crypto.randomUUID(),
  });
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || ctx.config.corsOrigins.includes(origin)),
    credentials: true,
    exposedHeaders: ["Mcp-Session-Id", "WWW-Authenticate"],
    allowedHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-ID", "Idempotency-Key"],
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 600,
    timeWindow: "1 minute",
    keyGenerator: (req) => (req.headers.authorization ? `t:${req.headers.authorization.slice(-24)}` : `ip:${req.ip}`),
  });
  app.setErrorHandler(errorHandler);
  registerRoutes(app, ctx);
  registerOAuthRoutes(app, ctx);
  registerMcpRoutes(app, ctx, (t) => ctx.users.resolveToken(t));
  return app;
}
