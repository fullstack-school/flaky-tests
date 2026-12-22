import { randomUUID } from 'node:crypto';
import { after, before } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Test files run in parallel processes against one shared database, and every process runs its own
// job worker. So tests never truncate tables, never assert on global row counts, and give every
// user a unique email.

export type User = { id: number; email: string; name: string; created_at: string };
export type Task = {
  id: number;
  user_id: number;
  title: string;
  due_on: string | null;
  done: boolean;
  created_at: string;
};
export type Job = {
  id: number;
  kind: string;
  user_id: number;
  status: string;
  result: { open: number; due_today: number; overdue: number } | null;
  created_at: string;
  finished_at: string | null;
};

// Starts the API for this test file and stops it, then the pool, when the file is done.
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

export async function api<T = unknown>(
  base: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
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

export async function createUser(base: string, name = 'Test User'): Promise<User> {
  const res = await api<User>(base, 'POST', '/users', { email: uniqueEmail(), name });
  if (res.status !== 201) throw new Error(`createUser: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function createTask(
  base: string,
  userId: number,
  task: { title: string; dueOn?: string },
): Promise<Task> {
  const res = await api<Task>(base, 'POST', `/users/${userId}/tasks`, task);
  if (res.status !== 201) throw new Error(`createTask: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

// An id no row will have: the largest Postgres int, so the query is valid but finds nothing.
export const MISSING_ID = 2147483647;

// Shifts a YYYY-MM-DD date by whole days, in UTC like the API's today().
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// node-pg turns a Postgres date into a Date at local midnight, which JSON then writes in UTC, so
// the serialised due_on depends on the machine's time zone. The server runs in this process, so
// reading it back with local getters recovers the stored YYYY-MM-DD on any time zone.
export function dateOnly(value: string | null): string | null {
  if (value === null) return null;
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// The API's "today" is the UTC date at request time. A test that crosses UTC midnight would compare
// against the wrong day, so run it again until it starts and ends on the same day.
export async function withinOneUtcDay<T>(fn: (day: string) => Promise<T>): Promise<T> {
  for (;;) {
    const day = today();
    const result = await fn(day);
    if (today() === day) return result;
  }
}

// Polls a job until the worker (in this or any other test process) has finished it.
export async function waitForJob(base: string, jobId: number, timeoutMs = 15_000): Promise<Job> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await api<Job>(base, 'GET', `/jobs/${jobId}`);
    if (res.status !== 200) throw new Error(`GET /jobs/${jobId}: ${res.status}`);
    if (res.body.status === 'done') return res.body;
    if (Date.now() > deadline) throw new Error(`job ${jobId} still ${res.body.status}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
