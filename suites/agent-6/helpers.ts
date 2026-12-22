import { randomUUID } from 'node:crypto';
import { after, before } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Every test file runs in its own process against the one shared database, so tests never
// assume an empty table, a row count or a particular id: they create their own rows and
// look only at those.

// Starts the API for the calling test file and stops it, and the pool, afterwards.
export function useServer(): { url: () => string } {
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  before(async () => {
    server = await startServer();
  });
  after(async () => {
    await server?.close();
    await pool.end();
  });
  return {
    url: () => {
      if (!server) throw new Error('server not started');
      return server.url;
    },
  };
}

// biome-ignore lint/suspicious/noExplicitAny: tests read whatever JSON the API returns.
export type Response = { status: number; body: any };

export async function request(
  base: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

export function uniqueEmail(): string {
  return `user-${randomUUID()}@example.test`;
}

export async function createUser(base: string): Promise<{ id: number; email: string }> {
  const res = await request(base, 'POST', '/users', { email: uniqueEmail(), name: 'Test User' });
  if (res.status !== 201) throw new Error(`createUser: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// Larger than any id a test run creates, and still a valid Postgres int.
export const MISSING_ID = 2_147_483_647;

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return today(d);
}

// The API decides "today" from the clock when the request arrives. A test that builds data
// around today's date runs through `fn` and retries it if the UTC date changed meanwhile,
// so a run that crosses midnight does not fail.
export async function withinOneDay<T>(fn: (day: string) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const day = today();
    const result = await fn(day);
    if (today() === day) return result;
  }
  throw new Error('UTC date kept changing during the test');
}

// Polls until `check` returns a value, instead of sleeping for a guessed duration.
export async function eventually<T>(
  check: () => Promise<T | undefined>,
  { timeoutMs = 10_000, intervalMs = 50 } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
