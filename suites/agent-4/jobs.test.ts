import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  createUser,
  FAR_FUTURE,
  LONG_AGO,
  missingUserId,
  onSameDay,
  useServer,
  waitFor,
} from './helpers.ts';

const api = useServer();

// The worker runs in the background, so poll the job until it finishes instead of sleeping.
// Any test file's worker may pick the job up: they all share the database, and that's fine.
async function waitForJob(jobId: number): Promise<any> {
  return waitFor(async () => {
    const res = await api('GET', `/jobs/${jobId}`);
    assert.equal(res.status, 200);
    return res.body.status === 'done' ? res.body : undefined;
  });
}

describe('POST /users/:id/digest', () => {
  test('queues a job and returns 202 with its id', async () => {
    const user = await createUser(api);
    const res = await api('POST', `/users/${user.id}/digest`);
    assert.equal(res.status, 202);
    assert.equal(typeof res.body.jobId, 'number');
    assert.equal(res.body.status, 'queued');
  });

  test('returns 404 for an unknown user', async () => {
    const res = await api('POST', `/users/${await missingUserId(api)}/digest`);
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'user not found');
  });

  test('the worker finishes the job with counts of open, due-today and overdue tasks', async () => {
    // The worker reads its own clock. If the run crosses midnight, redo it from scratch with
    // a fresh user and the new date.
    const { user, job } = await onSameDay(async (day) => {
      const user = await createUser(api);
      const add = async (title: string, dueOn?: string) => {
        const res = await api('POST', `/users/${user.id}/tasks`, { title, dueOn });
        assert.equal(res.status, 201);
        return res.body;
      };
      await add('late 1', LONG_AGO);
      await add('late 2', LONG_AGO);
      await add('today', day);
      await add('later', FAR_FUTURE);
      await add('no date');
      const done = await add('done', LONG_AGO);
      await api('PATCH', `/tasks/${done.id}`, { done: true });
      const queued = await api('POST', `/users/${user.id}/digest`);
      assert.equal(queued.status, 202);
      return { user, job: await waitForJob(queued.body.jobId) };
    });
    assert.equal(job.user_id, user.id);
    assert.equal(job.kind, 'digest');
    assert.ok(job.finished_at);
    assert.deepEqual(job.result, { open: 5, due_today: 1, overdue: 2 });
  });
});

describe('GET /jobs/:id', () => {
  test('returns 404 for an unknown job', async () => {
    const user = await createUser(api);
    const queued = await api('POST', `/users/${user.id}/digest`);
    await api('DELETE', `/users/${user.id}`); // cascades to the job
    const res = await api('GET', `/jobs/${queued.body.jobId}`);
    assert.equal(res.status, 404);
  });
});
