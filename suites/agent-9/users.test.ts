import assert from 'node:assert/strict';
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

// Other test files share the database and run at the same time, so look users up by email
// instead of by position or count.
async function findUser(email: string) {
  const users: { id: number; email: string; name: string }[] = await (
    await fetch(`${app.url}/users`)
  ).json();
  const user = users.find((u) => u.email === email);
  assert.ok(user, `no user ${email}`);
  return user;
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
  assert.equal((await findUser('alice@example.com')).name, 'Alice');
  assert.equal((await findUser('bob@example.com')).name, 'Bob');
});

test('a task due today shows up in due=today', async () => {
  const alice = await findUser('alice@example.com');
  await post(`/users/${alice.id}/tasks`, { title: 'Pay rent', dueOn: today() });
  const due = await (await fetch(`${app.url}/users/${alice.id}/tasks?due=today`)).json();
  assert.equal(due.length, 1);
});

test('digest job finishes', async () => {
  const alice = await findUser('alice@example.com');
  const { jobId } = await (await post(`/users/${alice.id}/digest`)).json();
  // Poll rather than sleep: the job waits for the next worker tick plus ~100 ms of work.
  let job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
  for (let i = 0; job.status === 'queued' && i < 200; i++) {
    await new Promise((r) => setTimeout(r, 50));
    job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
  }
  assert.equal(job.status, 'done');
  assert.equal(job.result.due_today, 1);
});
