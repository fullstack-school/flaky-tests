import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

let app: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  app = await startServer();
});

after(async () => {
  await app.close();
  await pool.end();
});

async function post(path: string, body?: unknown) {
  return fetch(app.url + path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
}

// Every test file shares one database, so this file uses its own emails and only looks at its own users.
const alice = `alice-${randomUUID()}@example.com`;
const bob = `bob-${randomUUID()}@example.com`;

async function ownUsers(): Promise<{ id: number; email: string; name: string }[]> {
  const users = await (await fetch(`${app.url}/users`)).json();
  return users
    .filter((u: { email: string }) => u.email === alice || u.email === bob)
    .sort((a: { id: number }, b: { id: number }) => a.id - b.id);
}

test('creates a user', async () => {
  const res = await post('/users', { email: alice, name: 'Alice' });
  assert.equal(res.status, 201);
  const user = await res.json();
  assert.equal(user.email, alice);
});

test('rejects a duplicate email', async () => {
  const res = await post('/users', { email: alice, name: 'Alice again' });
  assert.equal(res.status, 409);
});

test('lists users', async () => {
  await post('/users', { email: bob, name: 'Bob' });
  const users = await ownUsers();
  assert.equal(users.length, 2);
  assert.equal(users[1].name, 'Bob');
});

test('a task due today shows up in due=today', async () => {
  const users = await ownUsers();
  await post(`/users/${users[0].id}/tasks`, { title: 'Pay rent', dueOn: today() });
  const due = await (await fetch(`${app.url}/users/${users[0].id}/tasks?due=today`)).json();
  assert.equal(due.length, 1);
});

test('digest job finishes', async () => {
  const users = await ownUsers();
  const { jobId } = await (await post(`/users/${users[0].id}/digest`)).json();
  // Poll instead of sleeping a guessed 400 ms: the worker polls every 250 ms and the job takes ~100 ms.
  let job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
  for (const deadline = Date.now() + 5000; job.status !== 'done' && Date.now() < deadline; ) {
    await new Promise((r) => setTimeout(r, 50));
    job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
  }
  assert.equal(job.status, 'done');
  assert.equal(job.result.due_today, 1);
});
