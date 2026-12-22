import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { uniqueEmail, useServer } from './helpers.ts';

const { request } = useServer();

describe('users', () => {
  it('creates a user and returns it with an id', async () => {
    const email = uniqueEmail();
    const res = await request('POST', '/users', { email, name: 'Ada' });
    assert.equal(res.status, 201);
    assert.equal(res.body.email, email);
    assert.equal(res.body.name, 'Ada');
    assert.equal(typeof res.body.id, 'number');
  });

  it('rejects a user without email or name', async () => {
    assert.equal((await request('POST', '/users', { name: 'Ada' })).status, 400);
    assert.equal((await request('POST', '/users', { email: uniqueEmail() })).status, 400);
    assert.equal((await request('POST', '/users')).status, 400);
  });

  it('rejects a duplicate email with 409', async () => {
    const email = uniqueEmail();
    assert.equal((await request('POST', '/users', { email, name: 'Ada' })).status, 201);
    const res = await request('POST', '/users', { email, name: 'Grace' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'email already registered');
  });

  it('rejects invalid JSON with 400', async () => {
    const res = await request('POST', '/users', '{not json');
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'invalid JSON');
  });

  it('lists users, including a newly created one', async () => {
    // Other test files share the database, so check membership, not the count.
    const { body: created } = await request('POST', '/users', {
      email: uniqueEmail(),
      name: 'Ada',
    });
    const res = await request('GET', '/users');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    assert.ok(res.body.some((u: { id: number }) => u.id === created.id));
  });

  it('gets a user by id', async () => {
    const { body: created } = await request('POST', '/users', {
      email: uniqueEmail(),
      name: 'Ada',
    });
    const res = await request('GET', `/users/${created.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, created);
  });

  it('returns 404 for a missing user', async () => {
    assert.equal((await request('GET', '/users/2147483647')).status, 404);
  });

  it('deletes a user, then 404s on the second delete', async () => {
    const { body: created } = await request('POST', '/users', {
      email: uniqueEmail(),
      name: 'Ada',
    });
    const res = await request('DELETE', `/users/${created.id}`);
    assert.equal(res.status, 204);
    assert.equal(res.body, null);
    assert.equal((await request('GET', `/users/${created.id}`)).status, 404);
    assert.equal((await request('DELETE', `/users/${created.id}`)).status, 404);
  });

  it('returns 404 for an unknown route', async () => {
    const res = await request('GET', '/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'no route');
  });
});
