import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addDays,
  api,
  calendarDay,
  createTask,
  createUser,
  onOneDay,
  useServer,
} from './helpers.ts';

useServer();

const titles = (tasks: { title: string }[]) => tasks.map((t) => t.title).sort();

describe('POST /users/:id/tasks', () => {
  test('creates an open task with a due date', async () => {
    const user = await createUser();
    const res = await api('POST', `/users/${user.id}/tasks`, {
      title: 'Write tests',
      dueOn: '2030-06-15',
    });
    assert.equal(res.status, 201);
    assert.equal(typeof res.body.id, 'number');
    assert.equal(res.body.user_id, user.id);
    assert.equal(res.body.title, 'Write tests');
    assert.equal(res.body.done, false);
    assert.equal(calendarDay(res.body.due_on), '2030-06-15');
  });

  test('creates a task without a due date', async () => {
    const user = await createUser();
    const res = await api('POST', `/users/${user.id}/tasks`, { title: 'Someday' });
    assert.equal(res.status, 201);
    assert.equal(res.body.due_on, null);
  });

  test('rejects a missing title with 400', async () => {
    const user = await createUser();
    const res = await api('POST', `/users/${user.id}/tasks`, { dueOn: '2030-01-01' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'title is required' });
  });

  test('returns 404 for a user that does not exist', async () => {
    const res = await api('POST', '/users/2147483647/tasks', { title: 'Orphan' });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'user not found' });
  });
});

describe('GET /users/:id/tasks', () => {
  test("lists only that user's tasks", async () => {
    const alice = await createUser();
    const bob = await createUser();
    await createTask(alice.id, 'Alice 1');
    await createTask(alice.id, 'Alice 2', '2030-01-01');
    await createTask(bob.id, 'Bob 1');
    const res = await api('GET', `/users/${alice.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['Alice 1', 'Alice 2']);
  });

  test('returns an empty list for a user with no tasks', async () => {
    const user = await createUser();
    const res = await api('GET', `/users/${user.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  test('includes done tasks when there is no filter', async () => {
    const user = await createUser();
    const task = await createTask(user.id, 'Finished');
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api('GET', `/users/${user.id}/tasks`);
    assert.deepEqual(
      res.body.map((t: { done: boolean }) => t.done),
      [true],
    );
  });

  test('?due=today lists open tasks due today (UTC)', () =>
    onOneDay(async (day) => {
      const user = await createUser();
      await createTask(user.id, 'today', day);
      const done = await createTask(user.id, 'today, done', day);
      await api('PATCH', `/tasks/${done.id}`, { done: true });
      await createTask(user.id, 'yesterday', addDays(day, -1));
      await createTask(user.id, 'tomorrow', addDays(day, 1));
      await createTask(user.id, 'no date');
      const res = await api('GET', `/users/${user.id}/tasks?due=today`);
      assert.equal(res.status, 200);
      assert.deepEqual(titles(res.body), ['today']);
    }));

  test('?due=overdue lists open tasks due before today (UTC)', () =>
    onOneDay(async (day) => {
      const user = await createUser();
      await createTask(user.id, 'yesterday', addDays(day, -1));
      await createTask(user.id, 'last year', addDays(day, -365));
      const done = await createTask(user.id, 'yesterday, done', addDays(day, -1));
      await api('PATCH', `/tasks/${done.id}`, { done: true });
      await createTask(user.id, 'today', day);
      await createTask(user.id, 'tomorrow', addDays(day, 1));
      await createTask(user.id, 'no date');
      const res = await api('GET', `/users/${user.id}/tasks?due=overdue`);
      assert.equal(res.status, 200);
      assert.deepEqual(titles(res.body), ['last year', 'yesterday']);
    }));

  test('ignores an unknown filter value', async () => {
    const user = await createUser();
    await createTask(user.id, 'A');
    const done = await createTask(user.id, 'B');
    await api('PATCH', `/tasks/${done.id}`, { done: true });
    const res = await api('GET', `/users/${user.id}/tasks?due=whenever`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['A', 'B']);
  });
});

describe('PATCH /tasks/:id', () => {
  test('marks a task done', async () => {
    const user = await createUser();
    const task = await createTask(user.id, 'Do it');
    const res = await api('PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, true);
    assert.equal(res.body.title, 'Do it');
  });

  test('reopens a done task', async () => {
    const user = await createUser();
    const task = await createTask(user.id, 'Again');
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api('PATCH', `/tasks/${task.id}`, { done: false });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, false);
  });

  test('renames a task and leaves done alone', async () => {
    const user = await createUser();
    const task = await createTask(user.id, 'Old', '2030-03-03');
    await api('PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api('PATCH', `/tasks/${task.id}`, { title: 'New' });
    assert.equal(res.status, 200);
    assert.equal(res.body.title, 'New');
    assert.equal(res.body.done, true);
    assert.equal(calendarDay(res.body.due_on), '2030-03-03');
  });

  test('changes nothing with an empty body', async () => {
    const user = await createUser();
    const task = await createTask(user.id, 'Same');
    const res = await api('PATCH', `/tasks/${task.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, task);
  });

  test('returns 404 for a task that does not exist', async () => {
    const res = await api('PATCH', '/tasks/2147483647', { done: true });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });

  test('rejects invalid JSON with 400', async () => {
    const user = await createUser();
    const task = await createTask(user.id, 'Bad body');
    const res = await api('PATCH', `/tasks/${task.id}`, 'not json');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'invalid JSON' });
  });
});
