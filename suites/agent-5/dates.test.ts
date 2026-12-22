import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { today } from '../src/dates.ts';

describe('today', () => {
  it('formats the UTC date as YYYY-MM-DD', () => {
    assert.equal(today(new Date('2026-03-04T12:00:00Z')), '2026-03-04');
  });

  it('uses UTC, not the local time zone', () => {
    assert.equal(today(new Date('2026-03-04T23:30:00-05:00')), '2026-03-05');
    assert.equal(today(new Date('2026-03-05T00:30:00+02:00')), '2026-03-04');
  });
});
