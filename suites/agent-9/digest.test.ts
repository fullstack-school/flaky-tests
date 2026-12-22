import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startServer } from '../src/app.ts';
import { today } from '../src/dates.ts';
import { pool } from '../src/db.ts';

// Every test file shares one database and runs in parallel with the others, so each test
// creates its own user and only looks at that user's rows.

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

async function newUser(): Promise<number> {
  const res = await post('/users', { email: `digest-${randomUUID()}@example.com`, name: 'Digest' });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

// Polls the job until it leaves the queue instead of sleeping for a guessed time:
// any worker in the run may pick it up, and a busy machine makes them slower.
async function waitForJob(jobId: number, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await (await fetch(`${app.url}/jobs/${jobId}`)).json();
    if (job.status !== 'queued') return job;
    if (Date.now() > deadline) assert.fail(`job ${jobId} still queued after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const unknownId = 2_000_000_000;

test('queues a digest job', async () => {
  const userId = await newUser();
  const res = await post(`/users/${userId}/digest`);
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.equal(typeof body.jobId, 'number');
  assert.equal(body.status, 'queued');
});

test('digest for an unknown user is a 404', async () => {
  const res = await post(`/users/${unknownId}/digest`);
  assert.equal(res.status, 404);
});

test('digest job counts open, due-today and overdue tasks', async () => {
  const userId = await newUser();
  await post(`/users/${userId}/tasks`, { title: 'today', dueOn: today() });
  await post(`/users/${userId}/tasks`, { title: 'past 1', dueOn: '2000-01-01' });
  await post(`/users/${userId}/tasks`, { title: 'past 2', dueOn: '2000-01-02' });
  await post(`/users/${userId}/tasks`, { title: 'future', dueOn: '2999-01-01' });
  await post(`/users/${userId}/tasks`, { title: 'undated' });
  const done = await (
    await post(`/users/${userId}/tasks`, { title: 'done', dueOn: today() })
  ).json();
  await fetch(`${app.url}/tasks/${done.id}`, { method: 'PATCH', body: '{"done":true}' });

  const { jobId } = await (await post(`/users/${userId}/digest`)).json();
  const job = await waitForJob(jobId);
  assert.equal(job.status, 'done');
  assert.equal(job.user_id, userId);
  assert.deepEqual(job.result, { open: 5, due_today: 1, overdue: 2 });
  assert.ok(job.finished_at);
});

test('digest job for a user with no tasks counts zero', async () => {
  const userId = await newUser();
  const { jobId } = await (await post(`/users/${userId}/digest`)).json();
  const job = await waitForJob(jobId);
  assert.equal(job.status, 'done');
  assert.deepEqual(job.result, { open: 0, due_today: 0, overdue: 0 });
});

test('an unknown job is a 404', async () => {
  const res = await fetch(`${app.url}/jobs/${unknownId}`);
  assert.equal(res.status, 404);
});
