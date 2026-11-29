import test from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../lib/throttle.mjs';

test('a fixed window counts attempts, refuses once full and reopens after the window passes', () => {
  let at = 0;
  const limiter = createLimiter({ login: { limit: 2, windowMs: 60000 } }, { now: () => at });
  assert.equal(limiter.check('login', 'a').allowed, true);
  assert.equal(limiter.check('login', 'a').allowed, true);
  const blocked = limiter.check('login', 'a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 60);
  assert.equal(limiter.check('login', 'b').allowed, true, 'other keys keep their own counters');
  at = 20000;
  assert.equal(limiter.check('login', 'a').allowed, false, 'the window has not passed yet');
  at = 60000;
  assert.equal(limiter.check('login', 'a').allowed, true);
  limiter.check('login', 'a');
  limiter.reset('login', 'a');
  assert.equal(limiter.check('login', 'a').remaining, 1, 'a successful sign-in clears its counter');
});

test('a full table refuses new keys instead of evicting live counters', () => {
  const limiter = createLimiter({ login: { limit: 5, windowMs: 60000 } }, { maxKeys: 1, now: () => 0 });
  assert.equal(limiter.check('login', 'a').allowed, true);
  assert.equal(limiter.check('login', 'b').allowed, false);
  assert.equal(limiter.check('login', 'a').allowed, true, 'the existing counter still works');
  limiter.reset('login', 'a');
  assert.equal(limiter.check('login', 'b').allowed, true);
});
