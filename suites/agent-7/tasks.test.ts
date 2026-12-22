import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

async function patch(path: string, body: unknown) {
  return fetch(app.url + path, { method: 'PATCH', body: JSON.stringify(body) });
}

// Every test file shares one database, so each test makes its own user with a unique email
// and only ever looks at that user's tasks.
async function newUser(): Promise<{ id: number }> {
  const res = await post('/users', { email: `${randomUUID()}@example.com`, name: 'Tasks' });
  assert.equal(res.status, 201);
  return res.json();
}

// The API's "today" is the UTC date, so build the test dates the same way.
function day(offsetDays: number): string {
  return today(new Date(Date.now() + offsetDays * 86_400_000));
}

test('creates a task', async () => {
  const user = await newUser();
  const res = await post(`/users/${user.id}/tasks`, { title: 'Pay rent' });
  assert.equal(res.status, 201);
  const task = await res.json();
  assert.equal(task.title, 'Pay rent');
  assert.equal(task.user_id, user.id);
  assert.equal(task.done, false);
  assert.equal(task.due_on, null);
});

test('rejects a task without a title', async () => {
  const user = await newUser();
  const res = await post(`/users/${user.id}/tasks`, { dueOn: day(0) });
  assert.equal(res.status, 400);
});

test('rejects a task for a user that does not exist', async () => {
  const res = await post('/users/999999999/tasks', { title: 'Nobody' });
  assert.equal(res.status, 404);
});

test("lists only the user's own tasks", async () => {
  const alice = await newUser();
  const bob = await newUser();
  await post(`/users/${alice.id}/tasks`, { title: 'Alice 1' });
  await post(`/users/${alice.id}/tasks`, { title: 'Alice 2' });
  await post(`/users/${bob.id}/tasks`, { title: 'Bob 1' });
  const tasks = await (await fetch(`${app.url}/users/${alice.id}/tasks`)).json();
  assert.deepEqual(tasks.map((t: { title: string }) => t.title).sort(), ['Alice 1', 'Alice 2']);
});

test('due=today returns open tasks due today only', async () => {
  const user = await newUser();
  await post(`/users/${user.id}/tasks`, { title: 'Today', dueOn: day(0) });
  await post(`/users/${user.id}/tasks`, { title: 'Yesterday', dueOn: day(-1) });
  await post(`/users/${user.id}/tasks`, { title: 'Tomorrow', dueOn: day(1) });
  await post(`/users/${user.id}/tasks`, { title: 'No date' });
  const done = await (
    await post(`/users/${user.id}/tasks`, { title: 'Done', dueOn: day(0) })
  ).json();
  await patch(`/tasks/${done.id}`, { done: true });
  const due = await (await fetch(`${app.url}/users/${user.id}/tasks?due=today`)).json();
  assert.deepEqual(
    due.map((t: { title: string }) => t.title),
    ['Today'],
  );
});

test('due=overdue returns open tasks due before today only', async () => {
  const user = await newUser();
  await post(`/users/${user.id}/tasks`, { title: 'Last week', dueOn: day(-7) });
  await post(`/users/${user.id}/tasks`, { title: 'Today', dueOn: day(0) });
  await post(`/users/${user.id}/tasks`, { title: 'No date' });
  const done = await (
    await post(`/users/${user.id}/tasks`, { title: 'Done', dueOn: day(-1) })
  ).json();
  await patch(`/tasks/${done.id}`, { done: true });
  const overdue = await (await fetch(`${app.url}/users/${user.id}/tasks?due=overdue`)).json();
  assert.deepEqual(
    overdue.map((t: { title: string }) => t.title),
    ['Last week'],
  );
});

test('marks a task done and keeps its title', async () => {
  const user = await newUser();
  const task = await (await post(`/users/${user.id}/tasks`, { title: 'Call mum' })).json();
  const res = await patch(`/tasks/${task.id}`, { done: true });
  assert.equal(res.status, 200);
  const updated = await res.json();
  assert.equal(updated.done, true);
  assert.equal(updated.title, 'Call mum');
});

test('renames a task and keeps its done flag', async () => {
  const user = await newUser();
  const task = await (await post(`/users/${user.id}/tasks`, { title: 'Draft' })).json();
  const updated = await (await patch(`/tasks/${task.id}`, { title: 'Final' })).json();
  assert.equal(updated.title, 'Final');
  assert.equal(updated.done, false);
});

test('rejects an update to a task that does not exist', async () => {
  const res = await patch('/tasks/999999999', { done: true });
  assert.equal(res.status, 404);
});
