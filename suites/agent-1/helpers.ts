import { randomUUID } from 'node:crypto';
import { after, before } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Test files run in parallel processes against one shared database, so every test makes its own
// rows (unique emails) and never assumes it sees the whole table.

export type Api = (method: string, path: string, body?: unknown) => Promise<ApiResponse>;
export type ApiResponse = { status: number; headers: Headers; body: any };

// Starts one server (and its job worker) for the file; stops it and the pool afterwards.
export function useServer(): Api {
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  before(async () => {
    server = await startServer();
  });
  after(async () => {
    await server?.close();
    await pool.end();
  });
  return async (method, path, body) => {
    if (!server) throw new Error('server not started');
    const res = await fetch(server.url + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
}

export function uniqueEmail(label = 'user'): string {
  return `${label}-${randomUUID()}@example.test`;
}

export async function createUser(api: Api, name = 'Test User'): Promise<{ id: number }> {
  const res = await api('POST', '/users', { email: uniqueEmail(), name });
  if (res.status !== 201) throw new Error(`createUser: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// Dates far from today, so they stay past or future whatever the clock says.
export const LONG_AGO = '2000-01-01';
export const FAR_FUTURE = '2999-12-31';

// An id no serial column in this test database will reach.
export const MISSING_ID = 2147483647;

// Runs a check that depends on the server's UTC date. If the date changes while it runs (the run
// crosses midnight UTC), the check is retried once with the new date instead of failing.
export async function onOneDay(check: (day: string) => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const day = today();
    try {
      await check(day);
      if (today() === day) return;
    } catch (err) {
      if (today() === day || attempt > 1) throw err;
    }
    if (attempt > 1) throw new Error('the UTC date changed twice during one check');
  }
}

// Polls until the predicate holds or the deadline passes. Use for work the background worker does.
export async function waitFor<T>(
  fetchValue: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fetchValue();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
