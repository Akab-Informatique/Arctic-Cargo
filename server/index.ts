import { serve } from "@hono/node-server";
import { config } from "./config.ts";
import { closeDb, initDb } from "./db/index.ts";
import { runSeed } from "./db/seed.ts";
import { createApp } from "./app.ts";
import { startHoldCleanup } from "./lib/booking.ts";
import { startBalanceReminders } from "./lib/stripe.ts";
import { startHoldAlerts } from "./lib/contracts.ts";
import { startMarketing } from "./lib/marketing.ts";
import { startApiLogCleanup } from "./lib/apiKeys.ts";
import { warnIfTurnstileMissing } from "./lib/turnstile.ts";

await initDb();
await runSeed();
startHoldCleanup();
startApiLogCleanup();
startBalanceReminders();
startHoldAlerts();
startMarketing();
void warnIfTurnstileMissing();
if (config.production && config.trustProxy === "false") {
  console.warn("[securite] TRUST_PROXY n'est pas défini : derrière un proxy inverse, tous les visiteurs partagent la même adresse IP (limites de débit communes). Définir TRUST_PROXY (ex. 1) et restreindre le port de l'application au proxy.");
}

const host = config.production ? "0.0.0.0" : "127.0.0.1";
const server = serve({ fetch: createApp().fetch, port: config.port, hostname: host }, (info) => {
  console.log(`Arctic-Cargo API on http://${host}:${info.port}`);
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  await closeDb().catch(() => {});
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
