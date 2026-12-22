import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer } from '../src/app.ts';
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

test('creates a user', async () => {
  const res = await post('/users', { email: 'alice@example.com', name: 'Alice' });
  assert.equal(res.status, 201);
  const user = await res.json();
  assert.equal(user.email, 'alice@example.com');
});

test('rejects a duplicate email', async () => {
  const res = await post('/users', { email: 'alice@example.com', name: 'Alice again' });
  assert.equal(res.status, 409);
});

test('lists users', async () => {
  await post('/users', { email: 'bob@example.com', name: 'Bob' });
  const users = await (await fetch(`${app.url}/users`)).json();
  assert.equal(users.length, 2);
  assert.equal(users[1].name, 'Bob');
});

test('a task due today shows up in due=today', async () => {
  const users = await (await fetch(`${app.url}/users`)).json();
  const today = new Date().toLocaleDateString('en-CA');
  await post(`/users/${users[0].id}/tasks`, { title: 'Pay rent', dueOn: today });
  const due = await (await fetch(`${app.url}/users/${users[0].id}/tasks?due=today`)).json();
  assert.equal(due.length, 1);
});

test('digest job finishes', async () => {
  const users = await (await fetch(`${app.url}/users`)).json();
  const { jobId } = await (await post(`/users/${users[0].id}/digest`)).json();
  await new Promise((r) => setTimeout(r, 400));
  const job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
  assert.equal(job.status, 'done');
  assert.equal(job.result.due_today, 1);
});
