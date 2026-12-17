import test from 'node:test';
import assert from 'node:assert/strict';
import { configureFreeMode, createBadgeTracker } from '../src/free-mode.mjs';

test('free mode requires a valid audience and expires automatically', () => {
  const { eligible } = createBadgeTracker();
  const s = { free_mode: configureFreeMode({ minutes: 5, roles: ['everyone'] }, 10000) };
  assert.equal(eligible(s, {}, 10000), true);
  assert.equal(eligible(s, { redeemed_at: new Date(5000).toISOString() }, 10000), false);
  assert.equal(eligible(s, {}, 310000), false);
  assert.equal(eligible({ free_mode: configureFreeMode(null) }, {}), false);
  for (const roles of [[], ['owner'], ['everyone','vip']]) {
    assert.equal(configureFreeMode({ minutes: 5, roles }), null);
  }
});

test('badge checks are scoped to channel and user and expire after ten minutes', () => {
  const { remember, eligible } = createBadgeTracker();
  const s = { id: 1, free_mode: configureFreeMode({ minutes: 30, roles: ['moderator','subscriber'] }, 0) };
  const event = { redeemer: { user_id: 9 } };
  assert.equal(eligible(s, event, 1), false);
  remember(s, { user_id: 9, identity: { badges: [{ type: 'subscriber' }] } }, 1);
  assert.equal(eligible(s, event, 2), true);
  assert.equal(eligible({ ...s, id: 2 }, event, 2), false);
  assert.equal(eligible(s, { redeemer: {user_id: 8} }, 2), false);
  assert.equal(eligible(s, event, 600001), false);
});
