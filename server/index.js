import { createApp } from './app.js';
import { startSessionSweep } from './auth.js';
import { config } from './config.js';
import * as db from './db-adapter.js';

const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

// Every route is wrapped (see http.asyncHandler), so a rejection reaching
// this point is a bug. It is logged instead of terminating the process.
process.on('unhandledRejection', (reason) => {
  console.error('Promesse rejetée non gérée:', reason);
});

// An uncaught exception leaves the process in an unknown state: log it and
// let the platform restart a clean instance.
process.on('uncaughtException', (err) => {
  console.error('Exception non interceptée:', err);
  process.exit(1);
});

let server;
let purgeTimer;

try {
  const purged = await db.initDb();
  if (purged > 0) console.log(`[cleanup] ${purged} commande(s) expirée(s) supprimée(s).`);

  const app = createApp();
  server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`ZoneStore server running (${db.backend()}) on http://0.0.0.0:${config.port}`);
  });

  startSessionSweep();
  purgeTimer = setInterval(() => {
    db.purgeExpiredTrash().catch((err) => console.error('Erreur purge corbeille:', err.message));
  }, PURGE_INTERVAL_MS);
  purgeTimer.unref();
} catch (err) {
  console.error('Failed to start the server:', err);
  process.exit(1);
}

const shutdown = (signal) => {
  console.log(`${signal} received, shutting down…`);
  clearInterval(purgeTimer);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(async () => {
    try {
      await db.closeDb();
    } catch {
      // nothing else to do while shutting down
    }
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
