import { randomUUID } from 'node:crypto';
import { after, before } from 'node:test';
import { startServer } from '../src/app.ts';
import { pool } from '../src/db.ts';

// Every test file runs in its own process against the one shared database, so tests never
// assume an empty table: each creates its own rows, with unique emails.
export function useServer(): { request: typeof request } {
  let server: Awaited<ReturnType<typeof startServer>>;
  before(async () => {
    server = await startServer();
  });
  after(async () => {
    await server.close();
    await pool.end();
  });
  async function request(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> {
    const res = await fetch(server.url + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  return { request };
}

export function uniqueEmail(): string {
  return `user-${randomUUID()}@example.test`;
}

// Polls until check() returns a value, instead of sleeping for a guessed duration.
export async function waitFor<T>(
  check: () => Promise<T | undefined>,
  { timeoutMs = 5000, intervalMs = 25 } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
