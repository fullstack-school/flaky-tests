// The seeded users.test.ts (seed/users.test.ts) with each flaky cause fixed. Every test makes its own
// data, so it passes alone, shuffled, beside other files and at any hour in any time zone.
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

// #region own-data
// Order and shared data: each test creates the user it needs, with an email no other test uses.
async function newUser(name = 'Alice') {
  const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.test`;
  const res = await post('/users', { email, name });
  assert.equal(res.status, 201);
  return (await res.json()) as { id: number; email: string; name: string };
}

test('rejects a duplicate email', async () => {
  const alice = await newUser();
  const res = await post('/users', { email: alice.email, name: 'Alice again' });
  assert.equal(res.status, 409);
});

test('lists users', async () => {
  const bob = await newUser('Bob');
  const users: { id: number; name: string }[] = await (await fetch(`${app.url}/users`)).json();
  assert.equal(users.find((u) => u.id === bob.id)?.name, 'Bob'); // not users.length, not users[1]
});
// #endregion

test('creates a user', async () => {
  const alice = await newUser();
  assert.match(alice.email, /^alice-/);
});

// #region today
// Dates: "today" comes from the same function the API uses (the UTC date), not the machine's local date.
test('a task due today shows up in due=today', async () => {
  const user = await newUser();
  await post(`/users/${user.id}/tasks`, { title: 'Pay rent', dueOn: today() });
  const due = await (await fetch(`${app.url}/users/${user.id}/tasks?due=today`)).json();
  assert.equal(due.length, 1);
});
// #endregion

// #region poll
// Timing: wait for the job to be done, with a deadline, instead of sleeping a guessed 400 ms.
async function waitForJob(jobId: number, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
    if (job.status === 'done') return job;
    if (Date.now() > deadline)
      assert.fail(`job ${jobId} still ${job.status} after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('digest job finishes', async () => {
  const user = await newUser();
  await post(`/users/${user.id}/tasks`, { title: 'Pay rent', dueOn: today() });
  const { jobId } = await (await post(`/users/${user.id}/digest`)).json();
  const job = await waitForJob(jobId);
  assert.equal(job.result.due_today, 1);
});
// #endregion
