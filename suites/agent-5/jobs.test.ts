import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { uniqueEmail, useServer, waitFor } from './helpers.ts';

const { request } = useServer();

describe('digest jobs', () => {
  it('queues a digest and the worker finishes it with task counts', async () => {
    const { body: user } = await request('POST', '/users', { email: uniqueEmail(), name: 'Ada' });
    // Only dates far from today, so the counts don't depend on when the suite runs.
    await request('POST', `/users/${user.id}/tasks`, { title: 'late', dueOn: '2000-01-01' });
    await request('POST', `/users/${user.id}/tasks`, { title: 'later', dueOn: '2999-12-31' });
    await request('POST', `/users/${user.id}/tasks`, { title: 'undated' });
    const { body: done } = await request('POST', `/users/${user.id}/tasks`, { title: 'done' });
    await request('PATCH', `/tasks/${done.id}`, { done: true });

    const queued = await request('POST', `/users/${user.id}/digest`);
    assert.equal(queued.status, 202);
    assert.equal(typeof queued.body.jobId, 'number');

    // Any test process's worker may pick the job up; wait for it to finish rather than sleep.
    const job = await waitFor(async () => {
      const res = await request('GET', `/jobs/${queued.body.jobId}`);
      assert.equal(res.status, 200);
      return res.body.status === 'done' ? res.body : undefined;
    });
    assert.equal(job.user_id, user.id);
    assert.deepEqual(job.result, { open: 3, due_today: 0, overdue: 1 });
    assert.ok(job.finished_at);
  });

  it('returns 404 when queuing a digest for a missing user', async () => {
    assert.equal((await request('POST', '/users/2147483647/digest')).status, 404);
  });

  it('returns 404 for a missing job', async () => {
    assert.equal((await request('GET', '/jobs/2147483647')).status, 404);
  });
});
