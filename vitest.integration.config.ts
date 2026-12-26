import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { include: ["apps/server/test/integration/**/*.test.ts"], testTimeout: 30000, fileParallelism: false },
});
