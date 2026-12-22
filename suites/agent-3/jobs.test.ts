import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addDays,
  api,
  createTask,
  createUser,
  type Job,
  MISSING_ID,
  useServer,
  waitForJob,
  withinOneUtcDay,
} from './helpers.ts';

const server = useServer();

type Accepted = { jobId: number; status: string };

// Every test process runs a worker against the shared database, so any of them may pick up a job.
// Tests wait for their own job by id rather than for a worker or a fixed delay.

describe('POST /users/:id/digest', () => {
  test('queues a digest job', async () => {
    const user = await createUser(server.url());
    const res = await api<Accepted>(server.url(), 'POST', `/users/${user.id}/digest`);
    assert.equal(res.status, 202);
    assert.equal(typeof res.body.jobId, 'number');
    assert.equal(res.body.status, 'queued');
  });

  test('returns 404 for an unknown user', async () => {
    const res = await api(server.url(), 'POST', `/users/${MISSING_ID}/digest`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'user not found' });
  });
});

describe('GET /jobs/:id', () => {
  test('returns the job', async () => {
    const user = await createUser(server.url());
    const { body } = await api<Accepted>(server.url(), 'POST', `/users/${user.id}/digest`);
    const res = await api<Job>(server.url(), 'GET', `/jobs/${body.jobId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, body.jobId);
    assert.equal(res.body.kind, 'digest');
    assert.equal(res.body.user_id, user.id);
    // The worker may already have run it.
    assert.ok(['queued', 'done'].includes(res.body.status));
    await waitForJob(server.url(), body.jobId);
  });

  test('returns 404 for an unknown job', async () => {
    const res = await api(server.url(), 'GET', `/jobs/${MISSING_ID}`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });
});

describe('digest worker', () => {
  test('finishes the job with zero counts for a user with no tasks', async () => {
    const user = await createUser(server.url());
    const { body } = await api<Accepted>(server.url(), 'POST', `/users/${user.id}/digest`);
    const job = await waitForJob(server.url(), body.jobId);
    assert.equal(job.status, 'done');
    assert.deepEqual(job.result, { open: 0, due_today: 0, overdue: 0 });
    assert.ok(job.finished_at);
    assert.ok(Date.parse(job.finished_at) >= Date.parse(job.created_at));
  });

  test("counts the user's open, due-today and overdue tasks", async () => {
    // The worker uses the UTC date when it runs the job; start over if that crosses midnight.
    const job = await withinOneUtcDay(async (day) => {
      const base = server.url();
      const user = await createUser(base);
      const other = await createUser(base);
      await createTask(base, user.id, { title: 'today', dueOn: day });
      await createTask(base, user.id, { title: 'yesterday', dueOn: addDays(day, -1) });
      await createTask(base, user.id, { title: 'last year', dueOn: addDays(day, -365) });
      await createTask(base, user.id, { title: 'next week', dueOn: addDays(day, 7) });
      await createTask(base, user.id, { title: 'no date' });
      const done = await createTask(base, user.id, { title: 'done', dueOn: addDays(day, -3) });
      await api(base, 'PATCH', `/tasks/${done.id}`, { done: true });
      await createTask(base, other.id, { title: 'not mine', dueOn: day });
      const { body } = await api<Accepted>(base, 'POST', `/users/${user.id}/digest`);
      return waitForJob(base, body.jobId);
    });
    assert.deepEqual(job.result, { open: 5, due_today: 1, overdue: 2 });
  });

  test('runs every queued job', async () => {
    const user = await createUser(server.url());
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      const { body } = await api<Accepted>(server.url(), 'POST', `/users/${user.id}/digest`);
      ids.push(body.jobId);
    }
    assert.equal(new Set(ids).size, 3);
    const jobs = await Promise.all(ids.map((id) => waitForJob(server.url(), id)));
    for (const job of jobs) assert.equal(job.status, 'done');
  });
});
