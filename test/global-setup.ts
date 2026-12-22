import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

// npm test starts one throwaway Postgres for the whole run and sets DATABASE_URL.
// Every test file shares it, the way most projects share one test database.
const TEMPLATE = join(tmpdir(), 'flaky-tests-pg-template-19');
let postgres: EmbeddedPostgres | undefined;
let dir = '';

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

export async function globalSetup(): Promise<void> {
  if (!existsSync(TEMPLATE)) {
    const init = new EmbeddedPostgres({
      databaseDir: TEMPLATE,
      user: 'postgres',
      password: 'postgres',
      persistent: true,
      onLog: () => {},
    });
    await init.initialise();
  }
  dir = mkdtempSync(join(tmpdir(), 'flaky-tests-pg-'));
  cpSync(TEMPLATE, dir, { recursive: true });
  const port = await freePort();
  postgres = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: 'postgres',
    password: 'postgres',
    persistent: true,
    onLog: () => {},
    onError: () => {},
  });
  await postgres.start();
  process.env.DATABASE_URL = `postgres://postgres:postgres@localhost:${port}/postgres`;
  const db = await import('../src/db.ts');
  await db.migrate();
  await db.pool.end();
}

export async function globalTeardown(): Promise<void> {
  await postgres?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
}
