import { startSimulator } from "@twiggy/domain";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createContext } from "./context";

const config = loadConfig();
const ctx = await createContext(config);
const app = await buildApp(ctx);
const stopSim = config.SIM_ENABLED ? startSimulator(ctx.db, config.SIM_SPEED, (e) => app.log.error({ err: e }, "simulator tick failed")) : () => {};

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info(`Twiggy API on ${config.PUBLIC_BASE_URL} (MCP at /mcp)`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.once(sig, async () => {
    stopSim();
    await app.close();
    await ctx.close();
    process.exit(0);
  });
}
