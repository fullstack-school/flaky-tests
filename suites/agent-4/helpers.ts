import { randomUUID } from 'node:crypto';
import { after, before } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Every test file runs in its own process against the one shared database, possibly at the same
// time as the others. So tests never assume an empty table or a fixed row count: each one creates
// its own rows, with unique emails, and only asserts on those.

export type Api = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<{ status: number; body: any }>;

// Starts the API for the current test file and stops it, and the pool, when the file is done.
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
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

export function uniqueEmail(): string {
  return `user-${randomUUID()}@example.test`;
}

export async function createUser(api: Api, name = 'Test User'): Promise<any> {
  const res = await api('POST', '/users', { email: uniqueEmail(), name });
  if (res.status !== 201) throw new Error(`createUser: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// An id that is guaranteed not to exist: create a user, then delete it. Ids are never reused.
export async function missingUserId(api: Api): Promise<number> {
  const user = await createUser(api);
  await api('DELETE', `/users/${user.id}`);
  return user.id;
}

// Dates far enough from today that the result cannot change when the clock passes midnight
// during a test.
export const LONG_AGO = '2000-01-01';
export const FAR_FUTURE = '2999-12-31';

// Runs fn with "today" and retries if the UTC date changed while it ran, so a test that needs the
// real current date can't fail just because it ran across midnight.
export async function onSameDay<T>(fn: (day: string) => Promise<T>): Promise<T> {
  for (;;) {
    const day = today();
    const result = await fn(day);
    if (today() === day) return result;
  }
}

// Polls until check returns a value, instead of sleeping for a guessed amount of time.
export async function waitFor<T>(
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
