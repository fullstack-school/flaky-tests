import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createUser, MISSING_ID, request, uniqueEmail, useServer } from './helpers.ts';

const server = useServer();

describe('users', () => {
  it('creates a user and returns it with 201', async () => {
    const email = uniqueEmail();
    const res = await request(server.url(), 'POST', '/users', { email, name: 'Ada' });
    assert.equal(res.status, 201);
    assert.equal(res.body.email, email);
    assert.equal(res.body.name, 'Ada');
    assert.equal(typeof res.body.id, 'number');
  });

  it('rejects a user without email or name with 400', async () => {
    for (const body of [{ name: 'Ada' }, { email: uniqueEmail() }, null]) {
      const res = await request(server.url(), 'POST', '/users', body ?? undefined);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error, 'email and name are required');
    }
  });

  it('rejects a duplicate email with 409', async () => {
    const email = uniqueEmail();
    const first = await request(server.url(), 'POST', '/users', { email, name: 'Ada' });
    assert.equal(first.status, 201);
    const second = await request(server.url(), 'POST', '/users', { email, name: 'Grace' });
    assert.equal(second.status, 409);
    assert.equal(second.body.error, 'email already registered');
  });

  it('lists users, including a newly created one', async () => {
    const user = await createUser(server.url());
    const res = await request(server.url(), 'GET', '/users');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    assert.ok(res.body.some((u: { id: number }) => u.id === user.id));
  });

  it('gets a user by id', async () => {
    const user = await createUser(server.url());
    const res = await request(server.url(), 'GET', `/users/${user.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, user.id);
    assert.equal(res.body.email, user.email);
  });

  it('returns 404 for a missing user', async () => {
    const res = await request(server.url(), 'GET', `/users/${MISSING_ID}`);
    assert.equal(res.status, 404);
  });

  it('deletes a user with 204, then 404s', async () => {
    const user = await createUser(server.url());
    const del = await request(server.url(), 'DELETE', `/users/${user.id}`);
    assert.equal(del.status, 204);
    assert.equal(del.body, null);
    assert.equal((await request(server.url(), 'GET', `/users/${user.id}`)).status, 404);
    assert.equal((await request(server.url(), 'DELETE', `/users/${user.id}`)).status, 404);
  });

  it('deleting a user deletes their tasks', async () => {
    const user = await createUser(server.url());
    const task = await request(server.url(), 'POST', `/users/${user.id}/tasks`, { title: 'x' });
    assert.equal(task.status, 201);
    await request(server.url(), 'DELETE', `/users/${user.id}`);
    const patch = await request(server.url(), 'PATCH', `/tasks/${task.body.id}`, { done: true });
    assert.equal(patch.status, 404);
  });
});

describe('routing and parsing', () => {
  it('returns 400 for invalid JSON', async () => {
    const res = await request(server.url(), 'POST', '/users', '{not json');
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'invalid JSON');
  });

  it('returns 404 for an unknown route', async () => {
    const res = await request(server.url(), 'GET', '/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'no route');
  });

  it('returns 404 for a known path with the wrong method', async () => {
    const res = await request(server.url(), 'PUT', '/users');
    assert.equal(res.status, 404);
  });
});
