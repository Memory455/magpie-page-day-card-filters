import { startServer } from "./lib/server.mjs";

const at = process.argv.indexOf("--port");
const port = Number(at >= 0 ? process.argv[at + 1] : process.env.MAGPIE_DAY_CARD_PORT) || 3495;
const server = await startServer({ port });
console.log("[day-card] listening on http://127.0.0.1:" + server.port);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
