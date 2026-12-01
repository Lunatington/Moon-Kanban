import http from 'node:http';
import { config, dbFile } from './config.js';
import { openDb } from './db.js';
import { createStore } from './store.js';
import { createApp } from './app.js';

const db = openDb(dbFile());
const store = createStore(db);
const handler = createApp(store);

const server = http.createServer((req, res) => {
  handler(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});
server.keepAliveTimeout = 65_000;

// Move tasks that have sat in a "Completed" bucket long enough into the archive.
function housekeeping() {
  try {
    const n = store.archiveDue();
    if (n) console.log(`[moon-kanban] archived ${n} completed task${n === 1 ? '' : 's'}`);
    store.purgeExpiredSessions();
  } catch (err) {
    console.error('[moon-kanban] housekeeping failed', err);
  }
}
housekeeping();
const timer = setInterval(housekeeping, 60_000);
timer.unref();

server.listen(config.port, config.host, () => {
  console.log(`[moon-kanban] listening on http://${config.host}:${config.port} (data: ${config.dataDir})`);
});

function shutdown(signal) {
  console.log(`[moon-kanban] ${signal} received, shutting down`);
  clearInterval(timer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
