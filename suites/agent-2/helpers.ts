import { randomUUID } from 'node:crypto';
import { after, before } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Every test file runs in its own process, in parallel with the others, against one shared database.
// So tests never assume an empty table, a row count or an id: they create the rows they need, with
// unique emails, and only look at those rows.

// biome-ignore lint/suspicious/noExplicitAny: response bodies are untyped JSON
export type Response = { status: number; body: any; headers: Headers };

let baseUrl = '';

// Starts the API (and its job worker) for the current test file, and closes everything afterwards so
// the process can exit straight away.
export function useServer(): void {
  let close: () => Promise<void> = async () => {};
  before(async () => {
    const server = await startServer();
    baseUrl = server.url;
    close = server.close;
  });
  after(async () => {
    await close();
    await pool.end();
  });
}

export async function api(method: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(baseUrl + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

export function uniqueEmail(): string {
  return `user-${randomUUID()}@example.test`;
}

export async function createUser(name = 'Test User'): Promise<{ id: number; email: string }> {
  const res = await api('POST', '/users', { email: uniqueEmail(), name });
  if (res.status !== 201) throw new Error(`creating a user failed: ${res.status}`);
  return res.body;
}

export async function createTask(
  userId: number,
  title: string,
  dueOn?: string,
): Promise<{ id: number; title: string; done: boolean }> {
  const res = await api('POST', `/users/${userId}/tasks`, { title, dueOn });
  if (res.status !== 201) throw new Error(`creating a task failed: ${res.status}`);
  return res.body;
}

// node-postgres turns a `date` column into a Date at local midnight, which JSON then writes in UTC. Read
// it back in local time so the calendar day comes out right whatever the machine's time zone is.
export function calendarDay(value: string | null): string | null {
  if (value === null) return null;
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Adds whole days to a YYYY-MM-DD date.
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The API decides "today" from the clock when the request arrives. A test that runs across midnight UTC
// would see two different days, so run it again if the date changed while it ran.
export async function onOneDay(fn: (day: string) => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const day = today();
    try {
      await fn(day);
      if (today() === day) return;
    } catch (err) {
      if (today() === day || attempt >= 2) throw err;
    }
    if (attempt >= 2) throw new Error('the date kept changing during the test');
  }
}

// Polls a job until the worker has finished it, instead of sleeping for a guessed time.
// biome-ignore lint/suspicious/noExplicitAny: a job row as untyped JSON
export async function waitForJob(id: number, timeoutMs = 15_000): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await api('GET', `/jobs/${id}`);
    if (res.status !== 200) throw new Error(`job ${id} returned ${res.status}`);
    if (res.body.status === 'done') return res.body;
    if (Date.now() > deadline)
      throw new Error(`job ${id} still ${res.body.status} after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
