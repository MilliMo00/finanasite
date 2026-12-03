import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

/** Fresh schema for one test file, so files never depend on each other's state. */
export async function resetDatabase() {
  const url = process.env.DATABASE_URL!;
  if (!/_test\b/.test(url)) throw new Error(`Refusing to reset non-test database: ${url}`);
  const sql = postgres(url, { onnotice: () => {}, max: 1 });
  await sql`drop schema if exists public cascade`;
  await sql`drop schema if exists drizzle cascade`;
  await sql`create schema public`;
  await migrate(drizzle(sql), { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  await sql.end();
}
