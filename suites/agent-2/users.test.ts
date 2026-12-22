import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api, createUser, uniqueEmail, useServer } from './helpers.ts';

useServer();

describe('POST /users', () => {
  test('creates a user and returns it with an id and created_at', async () => {
    const email = uniqueEmail();
    const res = await api('POST', '/users', { email, name: 'Ada' });
    assert.equal(res.status, 201);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(res.body.email, email);
    assert.equal(res.body.name, 'Ada');
    assert.equal(typeof res.body.id, 'number');
    assert.ok(!Number.isNaN(Date.parse(res.body.created_at)));
  });

  test('gives each user a different id', async () => {
    const a = await createUser();
    const b = await createUser();
    assert.notEqual(a.id, b.id);
  });

  test('rejects a duplicate email with 409', async () => {
    const email = uniqueEmail();
    assert.equal((await api('POST', '/users', { email, name: 'First' })).status, 201);
    const res = await api('POST', '/users', { email, name: 'Second' });
    assert.equal(res.status, 409);
    assert.deepEqual(res.body, { error: 'email already registered' });
  });

  for (const [label, body] of [
    ['a missing email', { name: 'No Email' }],
    ['a missing name', { email: 'no-name@example.test' }],
    ['an empty email', { email: '', name: 'Empty' }],
    ['an empty name', { email: 'empty-name@example.test', name: '' }],
    ['no body', undefined],
  ] as const) {
    test(`rejects ${label} with 400`, async () => {
      const res = await api('POST', '/users', body);
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, { error: 'email and name are required' });
    });
  }

  test('rejects invalid JSON with 400', async () => {
    const res = await api('POST', '/users', '{"email":');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'invalid JSON' });
  });
});

describe('GET /users', () => {
  test('lists users, including ones just created', async () => {
    const a = await createUser('Listed A');
    const b = await createUser('Listed B');
    const res = await api('GET', '/users');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    // Other test files add users to the same database at the same time, so check for ours only.
    const ids = res.body.map((u: { id: number }) => u.id);
    assert.ok(ids.includes(a.id));
    assert.ok(ids.includes(b.id));
    assert.deepEqual(
      res.body.find((u: { id: number }) => u.id === a.id),
      a,
    );
  });
});

describe('GET /users/:id', () => {
  test('returns the user', async () => {
    const user = await createUser('Grace');
    const res = await api('GET', `/users/${user.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, user);
  });

  test('returns 404 for a user that does not exist', async () => {
    const res = await api('GET', '/users/2147483647');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });

  test('returns 404 "no route" for a non-numeric id', async () => {
    const res = await api('GET', '/users/abc');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });
});

describe('DELETE /users/:id', () => {
  test('deletes the user and returns 204 with no body', async () => {
    const user = await createUser();
    const res = await api('DELETE', `/users/${user.id}`);
    assert.equal(res.status, 204);
    assert.equal(res.body, null);
    assert.equal((await api('GET', `/users/${user.id}`)).status, 404);
  });

  test('returns 404 the second time', async () => {
    const user = await createUser();
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 204);
    const res = await api('DELETE', `/users/${user.id}`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'not found' });
  });

  test("deletes the user's tasks too", async () => {
    const user = await createUser();
    const task = await api('POST', `/users/${user.id}/tasks`, { title: 'Goes away' });
    assert.equal(task.status, 201);
    assert.equal((await api('DELETE', `/users/${user.id}`)).status, 204);
    const res = await api('PATCH', `/tasks/${task.body.id}`, { done: true });
    assert.equal(res.status, 404);
  });

  test('frees the email for a new user', async () => {
    const email = uniqueEmail();
    const first = await api('POST', '/users', { email, name: 'First' });
    assert.equal((await api('DELETE', `/users/${first.body.id}`)).status, 204);
    const second = await api('POST', '/users', { email, name: 'Second' });
    assert.equal(second.status, 201);
    assert.notEqual(second.body.id, first.body.id);
  });
});

describe('routing', () => {
  test('returns 404 for an unknown path', async () => {
    const res = await api('GET', '/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });

  test('returns 404 for a known path with the wrong method', async () => {
    const res = await api('PUT', '/users');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'no route' });
  });

  test('ignores a query string when matching routes', async () => {
    const user = await createUser();
    const res = await api('GET', `/users/${user.id}?x=1`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, user.id);
  });
});
