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

async function send(method: string, path: string, body?: unknown) {
  return fetch(app.url + path, { method, body: body ? JSON.stringify(body) : undefined });
}

// Every test file shares one database, so each test makes its own user and only looks at its rows.
async function newUser() {
  const res = await send('POST', '/users', {
    email: `${randomUUID()}@example.com`,
    name: 'Tasker',
  });
  return (await res.json()).id as number;
}

function daysFromToday(days: number) {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return today(d);
}

test('creates a task', async () => {
  const userId = await newUser();
  const res = await send('POST', `/users/${userId}/tasks`, { title: 'Pay rent' });
  assert.equal(res.status, 201);
  const task = await res.json();
  assert.equal(task.title, 'Pay rent');
  assert.equal(task.user_id, userId);
  assert.equal(task.done, false);
  assert.equal(task.due_on, null);
});

test('rejects a task without a title', async () => {
  const userId = await newUser();
  const res = await send('POST', `/users/${userId}/tasks`, { dueOn: today() });
  assert.equal(res.status, 400);
});

test('rejects a task for an unknown user', async () => {
  const res = await send('POST', '/users/2147483647/tasks', { title: 'Nobody' });
  assert.equal(res.status, 404);
});

test("lists only the user's tasks", async () => {
  const userId = await newUser();
  const otherId = await newUser();
  await send('POST', `/users/${userId}/tasks`, { title: 'Mine' });
  await send('POST', `/users/${otherId}/tasks`, { title: 'Theirs' });
  const tasks = await (await send('GET', `/users/${userId}/tasks`)).json();
  assert.deepEqual(
    tasks.map((t: { title: string }) => t.title),
    ['Mine'],
  );
});

test('filters by due=today and due=overdue', async () => {
  const userId = await newUser();
  await send('POST', `/users/${userId}/tasks`, { title: 'Today', dueOn: today() });
  await send('POST', `/users/${userId}/tasks`, { title: 'Yesterday', dueOn: daysFromToday(-1) });
  await send('POST', `/users/${userId}/tasks`, { title: 'Tomorrow', dueOn: daysFromToday(1) });
  await send('POST', `/users/${userId}/tasks`, { title: 'Someday' });
  const titles = async (due: string) =>
    (await (await send('GET', `/users/${userId}/tasks?due=${due}`)).json()).map(
      (t: { title: string }) => t.title,
    );
  assert.deepEqual(await titles('today'), ['Today']);
  assert.deepEqual(await titles('overdue'), ['Yesterday']);
});

test('marks a task done and drops it from due=today', async () => {
  const userId = await newUser();
  const task = await (
    await send('POST', `/users/${userId}/tasks`, { title: 'Pay rent', dueOn: today() })
  ).json();
  const res = await send('PATCH', `/tasks/${task.id}`, { done: true });
  assert.equal(res.status, 200);
  const updated = await res.json();
  assert.equal(updated.done, true);
  assert.equal(updated.title, 'Pay rent');
  const due = await (await send('GET', `/users/${userId}/tasks?due=today`)).json();
  assert.equal(due.length, 0);
});

test('renames a task', async () => {
  const userId = await newUser();
  const task = await (await send('POST', `/users/${userId}/tasks`, { title: 'Old' })).json();
  const updated = await (await send('PATCH', `/tasks/${task.id}`, { title: 'New' })).json();
  assert.equal(updated.title, 'New');
  assert.equal(updated.done, false);
});

test('returns 404 when patching an unknown task', async () => {
  const res = await send('PATCH', '/tasks/2147483647', { done: true });
  assert.equal(res.status, 404);
});
