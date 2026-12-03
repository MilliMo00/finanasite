import { loadConfig } from './config';
import { createDb } from './db/client';
import { buildApp } from './app';
import { startTribitScheduler } from './integrations/tribit/sync';

const config = loadConfig();
const { db, sql } = createDb(config.DATABASE_URL);
const app = await buildApp({ db, config });

await app.listen({ port: config.PORT, host: config.HOST });
console.log(`METRA Business Hub API listening on http://${config.HOST}:${config.PORT}`);
const stopScheduler = startTribitScheduler(db, config, (m) => app.log.warn(m));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    stopScheduler();
    await app.close();
    await sql.end();
    process.exit(0);
  });
}
