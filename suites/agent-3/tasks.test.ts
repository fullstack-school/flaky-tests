import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addDays,
  api,
  createTask,
  createUser,
  dateOnly,
  MISSING_ID,
  type Task,
  useServer,
  withinOneUtcDay,
} from './helpers.ts';

const server = useServer();

const titles = (tasks: Task[]) => tasks.map((t) => t.title).sort();

describe('POST /users/:id/tasks', () => {
  test('creates an open task with no due date', async () => {
    const user = await createUser(server.url());
    const res = await api<Task>(server.url(), 'POST', `/users/${user.id}/tasks`, {
      title: 'Write',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.title, 'Write');
    assert.equal(res.body.user_id, user.id);
    assert.equal(res.body.done, false);
    assert.equal(res.body.due_on, null);
  });

  test('stores the due date', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'Ship', dueOn: '2031-03-15' });
    assert.equal(dateOnly(task.due_on), '2031-03-15');
  });

  test('rejects a missing title', async () => {
    const user = await createUser(server.url());
    const res = await api(server.url(), 'POST', `/users/${user.id}/tasks`, { dueOn: '2031-01-01' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'title is required' });
  });

  test('returns 404 for an unknown user', async () => {
    const res = await api(server.url(), 'POST', `/users/${MISSING_ID}/tasks`, { title: 'x' });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'user not found' });
  });
});

describe('GET /users/:id/tasks', () => {
  test("lists only that user's tasks", async () => {
    const alice = await createUser(server.url(), 'Alice');
    const bob = await createUser(server.url(), 'Bob');
    await createTask(server.url(), alice.id, { title: 'a1' });
    await createTask(server.url(), alice.id, { title: 'a2' });
    await createTask(server.url(), bob.id, { title: 'b1' });
    const res = await api<Task[]>(server.url(), 'GET', `/users/${alice.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res.body), ['a1', 'a2']);
  });

  test('returns an empty list for a user with no tasks', async () => {
    const user = await createUser(server.url());
    const res = await api(server.url(), 'GET', `/users/${user.id}/tasks`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  test('includes done tasks when there is no filter', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'finished' });
    await api(server.url(), 'PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api<Task[]>(server.url(), 'GET', `/users/${user.id}/tasks`);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].done, true);
  });

  test('ignores an unknown filter value', async () => {
    const user = await createUser(server.url());
    await createTask(server.url(), user.id, { title: 'one' });
    await createTask(server.url(), user.id, { title: 'two', dueOn: '2020-01-01' });
    const res = await api<Task[]>(server.url(), 'GET', `/users/${user.id}/tasks?due=someday`);
    assert.deepEqual(titles(res.body), ['one', 'two']);
  });

  // The due filters compare against the UTC date at request time, so each test builds its tasks
  // around that day and starts over if the clock crosses midnight UTC part way through.
  async function seedAroundToday(day: string) {
    const user = await createUser(server.url());
    const base = server.url();
    await createTask(base, user.id, { title: 'today', dueOn: day });
    await createTask(base, user.id, { title: 'yesterday', dueOn: addDays(day, -1) });
    await createTask(base, user.id, { title: 'long ago', dueOn: addDays(day, -400) });
    await createTask(base, user.id, { title: 'tomorrow', dueOn: addDays(day, 1) });
    await createTask(base, user.id, { title: 'no date' });
    const doneToday = await createTask(base, user.id, { title: 'done today', dueOn: day });
    const doneLate = await createTask(base, user.id, {
      title: 'done late',
      dueOn: addDays(day, -2),
    });
    await api(base, 'PATCH', `/tasks/${doneToday.id}`, { done: true });
    await api(base, 'PATCH', `/tasks/${doneLate.id}`, { done: true });
    return user;
  }

  test('?due=today returns open tasks due today', async () => {
    const got = await withinOneUtcDay(async (day) => {
      const user = await seedAroundToday(day);
      const res = await api<Task[]>(server.url(), 'GET', `/users/${user.id}/tasks?due=today`);
      assert.equal(res.status, 200);
      return res.body;
    });
    assert.deepEqual(titles(got), ['today']);
  });

  test('?due=overdue returns open tasks due before today', async () => {
    const got = await withinOneUtcDay(async (day) => {
      const user = await seedAroundToday(day);
      const res = await api<Task[]>(server.url(), 'GET', `/users/${user.id}/tasks?due=overdue`);
      assert.equal(res.status, 200);
      return res.body;
    });
    assert.deepEqual(titles(got), ['long ago', 'yesterday']);
  });
});

describe('PATCH /tasks/:id', () => {
  test('marks a task done', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'do it' });
    const res = await api<Task>(server.url(), 'PATCH', `/tasks/${task.id}`, { done: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, true);
    assert.equal(res.body.title, 'do it');
  });

  test('reopens a done task', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'again' });
    await api(server.url(), 'PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api<Task>(server.url(), 'PATCH', `/tasks/${task.id}`, { done: false });
    assert.equal(res.status, 200);
    assert.equal(res.body.done, false);
  });

  test('renames a task and leaves done alone', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'old', dueOn: '2031-06-01' });
    await api(server.url(), 'PATCH', `/tasks/${task.id}`, { done: true });
    const res = await api<Task>(server.url(), 'PATCH', `/tasks/${task.id}`, { title: 'new' });
    assert.equal(res.status, 200);
    assert.equal(res.body.title, 'new');
    assert.equal(res.body.done, true);
    assert.equal(dateOnly(res.body.due_on), '2031-06-01');
  });

  test('changes nothing with an empty body', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'same' });
    const res = await api<Task>(server.url(), 'PATCH', `/tasks/${task.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, task);
  });

  test('persists the change', async () => {
    const user = await createUser(server.url());
    const task = await createTask(server.url(), user.id, { title: 'keep' });
    await api(server.url(), 'PATCH', `/tasks/${task.id}`, { done: true, title: 'kept' });
    const res = await api<Task[]>(server.url(), 'GET', `/users/${user.id}/tasks`);
    assert.deepEqual(
      res.body.map((t) => [t.title, t.done]),
      [['kept', true]],
    );
  });

  test('returns 404 for an unknown task', async () => {
    const res = await api(server.url(), 'PATCH', `/tasks/${MISSING_ID}`, { done: true });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });
});
