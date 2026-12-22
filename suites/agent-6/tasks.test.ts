import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, createUser, MISSING_ID, request, useServer, withinOneDay } from './helpers.ts';

const server = useServer();

const ids = (tasks: { id: number }[]) => tasks.map((t) => t.id).sort((a, b) => a - b);

describe('tasks', () => {
  it('creates a task for a user', async () => {
    const user = await createUser(server.url());
    const res = await request(server.url(), 'POST', `/users/${user.id}/tasks`, {
      title: 'Write tests',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.title, 'Write tests');
    assert.equal(res.body.user_id, user.id);
    assert.equal(res.body.done, false);
    assert.equal(res.body.due_on, null);
  });

  it('requires a title', async () => {
    const user = await createUser(server.url());
    const res = await request(server.url(), 'POST', `/users/${user.id}/tasks`, {});
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'title is required');
  });

  it('returns 404 when creating a task for a missing user', async () => {
    const res = await request(server.url(), 'POST', `/users/${MISSING_ID}/tasks`, { title: 'x' });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'user not found');
  });

  it("lists only the user's own tasks", async () => {
    const a = await createUser(server.url());
    const b = await createUser(server.url());
    const t1 = await request(server.url(), 'POST', `/users/${a.id}/tasks`, { title: 'a1' });
    const t2 = await request(server.url(), 'POST', `/users/${a.id}/tasks`, { title: 'a2' });
    await request(server.url(), 'POST', `/users/${b.id}/tasks`, { title: 'b1' });
    const res = await request(server.url(), 'GET', `/users/${a.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(ids(res.body), ids([t1.body, t2.body]));
  });

  it('filters by due=today and due=overdue, skipping done tasks', async () => {
    const { expected, dueToday, overdue, all } = await withinOneDay(async (day) => {
      const user = await createUser(server.url());
      const add = async (title: string, dueOn: string | null, done = false) => {
        const res = await request(server.url(), 'POST', `/users/${user.id}/tasks`, {
          title,
          dueOn,
        });
        assert.equal(res.status, 201);
        if (done) await request(server.url(), 'PATCH', `/tasks/${res.body.id}`, { done: true });
        return res.body as { id: number };
      };
      const expected = {
        today: await add('today', day),
        overdue: await add('overdue', addDays(day, -3)),
        future: await add('future', addDays(day, 3)),
        undated: await add('undated', null),
        doneToday: await add('done today', day, true),
        doneOverdue: await add('done overdue', addDays(day, -3), true),
      };
      const get = (q: string) => request(server.url(), 'GET', `/users/${user.id}/tasks${q}`);
      return {
        expected,
        dueToday: await get('?due=today'),
        overdue: await get('?due=overdue'),
        all: await get(''),
      };
    });
    assert.equal(dueToday.status, 200);
    assert.deepEqual(ids(dueToday.body), [expected.today.id]);
    assert.deepEqual(ids(overdue.body), [expected.overdue.id]);
    assert.deepEqual(ids(all.body), ids(Object.values(expected)));
  });

  it('updates done and title independently', async () => {
    const user = await createUser(server.url());
    const task = await request(server.url(), 'POST', `/users/${user.id}/tasks`, { title: 'old' });
    const path = `/tasks/${task.body.id}`;

    const done = await request(server.url(), 'PATCH', path, { done: true });
    assert.equal(done.status, 200);
    assert.equal(done.body.done, true);
    assert.equal(done.body.title, 'old');

    const renamed = await request(server.url(), 'PATCH', path, { title: 'new' });
    assert.equal(renamed.body.done, true);
    assert.equal(renamed.body.title, 'new');

    const reopened = await request(server.url(), 'PATCH', path, { done: false });
    assert.equal(reopened.body.done, false);
    assert.equal(reopened.body.title, 'new');
  });

  it('returns 404 when updating a missing task', async () => {
    const res = await request(server.url(), 'PATCH', `/tasks/${MISSING_ID}`, { done: true });
    assert.equal(res.status, 404);
  });
});
