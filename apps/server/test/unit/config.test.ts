import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";

const env = (NODE_ENV: string, JWT_SECRET: string) => ({ NODE_ENV, JWT_SECRET, DATABASE_URL: "postgres://x" }) as NodeJS.ProcessEnv;

describe("JWT_SECRET", () => {
  const published = ["change-me-to-a-long-random-string", "dev-only-change-me-please-1234567890"];
  it("rejects published placeholders in production", () => {
    for (const s of published) expect(() => loadConfig(env("production", s))).toThrow(/JWT_SECRET/);
  });
  it("allows placeholders in development and real secrets in production", () => {
    expect(() => loadConfig(env("development", published[0]!))).not.toThrow();
    expect(() => loadConfig(env("production", "9f2c4b7a1d8e6035".repeat(4)))).not.toThrow();
  });
});
