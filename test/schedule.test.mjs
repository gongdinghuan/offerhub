import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchedule, missedWindow, nextRun, parseClock } from '../lib/schedule.mjs';

const at = text => Date.parse(text);
const clock = parseClock('03:30');

test('the next run is the next Beijing clock time, never the present moment', () => {
  assert.equal(nextRun(clock, at('2026-11-29T16:00:00Z')), at('2026-11-29T19:30:00Z'), '00:00 Beijing → later today');
  assert.equal(nextRun(clock, at('2026-11-29T18:00:00Z')), at('2026-11-29T19:30:00Z'), '02:00 Beijing → later today');
  assert.equal(nextRun(clock, at('2026-11-29T19:30:00Z')), at('2026-11-30T19:30:00Z'), 'exactly 03:30 → tomorrow');
  assert.equal(nextRun(clock, at('2026-11-29T19:30:01Z')), at('2026-11-30T19:30:00Z'), 'just after → tomorrow');
  assert.equal(nextRun(parseClock('00:00'), at('2026-12-31T16:00:00Z')), at('2026-12-31T16:00:00Z') + 86400000, 'midnight rolls over the year');
  for (const bad of ['25:00', '12:60', '3pm', '', null]) assert.throws(() => parseClock(bad), /HH:MM/, String(bad));
});

test('a refresh before the latest Beijing appointment does not cover that appointment', () => {
  assert.equal(missedWindow(null, at('2026-11-29T19:30:00Z')), true);
  assert.equal(missedWindow('2026-11-28T19:30:00.000Z', at('2026-11-29T19:30:00Z')), true, 'exactly 24 hours');
  assert.equal(missedWindow('2026-11-29T19:29:59.999Z', at('2026-11-29T19:30:00Z')), true);
  assert.equal(missedWindow('2026-11-29T19:30:00.000Z', at('2026-11-29T19:31:00Z')), false);
});

test('automatic retries are bounded, narrow to failed boards, and leave the daily clock in place', async () => {
  const runs = [];
  const h = harness({ at: '03:30', run: async (reason, boards) => {
    runs.push([reason, boards]);
    const requested = boards || ['scopely','veeva'];
    return {results: requested.map(board => ({board, error:board === 'veeva' ? 'HTTP 503' : null}))};
  } });
  h.schedule.start('2026-11-29T09:00:00Z');
  const first = [...h.timers.keys()][0];
  await h.fire(first);
  const daily = h.schedule.state().nextAt;
  for (const delay of [5*60000, 30*60000]) {
    const next = [...h.timers].find(([,entry])=>entry.delay === delay);
    assert.ok(next);
    await h.fire(next[0]);
  }
  assert.deepEqual(runs, [['scheduled', undefined],['retry',['veeva']],['retry',['veeva']]]);
  assert.equal(h.timers.size, 1);
  assert.equal(h.schedule.state().nextAt, daily);
});

test('startup heals failed or missed automatic sources and leaves healthy and manual ones alone', async () => {
  let requested;
  const h = harness({at:'03:30',run:async (_reason, boards)=>{requested=boards;return {results:[]};}});
  h.schedule.start([
    {board:'old',automatic:true,lastSuccessAt:'2026-11-28T19:29:00Z'},
    {board:'error',automatic:true,lastSuccessAt:'2026-11-29T09:00:00Z',lastError:'timeout'},
    {board:'ok',automatic:true,lastSuccessAt:'2026-11-29T09:00:00Z'},
    {board:'manual',automatic:false,lastSuccessAt:null}
  ]);
  await h.fire([...h.timers].find(([,e])=>e.delay===20000)[0]);
  assert.deepEqual(requested,['old','error']);
  assert.equal(h.timers.size,1);
});

test('stopping during a failed run drains it without scheduling a retry', async () => {
  let finish;
  const h = harness({at:'03:30',run:()=>new Promise(resolve=>{finish=resolve;})});
  h.schedule.start('2026-11-29T09:00:00Z');
  const run = h.fire([...h.timers.keys()][0]);
  const stopped = h.schedule.stop();
  finish({results:[{board:'veeva',error:'timeout'}]});
  await Promise.all([run,stopped]);
  assert.equal(h.timers.size,0);
  assert.equal(h.schedule.state().nextAt,null);
});

// A controllable clock and timer table stand in for the real ones.
function harness(options) {
  let now = at('2026-11-29T10:00:00Z'), seq = 0;
  const timers = new Map();
  const setTimer = (fn, delay) => { timers.set(++seq, { fn, delay, at: now + delay }); return seq; };
  const clearTimer = id => timers.delete(id);
  const runs = [];
  const schedule = createSchedule({ setTimer, clearTimer, now: () => now, ...options, run: options.run || (async reason => { runs.push(reason); return { ok: true }; }) });
  const fire = id => { const entry = timers.get(id); timers.delete(id); now = entry.at; return entry.fn(); };
  return { schedule, runs, timers, fire, advance: ms => { now += ms; } };
}

test('the schedule arms one timer for the next appointed time and re-arms after each run', async () => {
  const h = harness({ at: '03:30' });
  h.schedule.start('2026-11-29T09:00:00.000Z');
  assert.equal(h.timers.size, 1, 'no catch-up: an attempt happened within the day');
  const [id, entry] = [...h.timers][0];
  assert.equal(entry.at, at('2026-11-29T19:30:00Z'));
  assert.equal(h.schedule.state().nextAt, '2026-11-29T19:30:00.000Z');
  await h.fire(id);
  assert.deepEqual(h.runs, ['scheduled']);
  assert.equal(h.schedule.state().last.reason, 'scheduled');
  assert.equal(h.schedule.state().last.ok, true);
  assert.equal(h.schedule.state().nextAt, '2026-11-30T19:30:00.000Z', 're-armed for the following day');
  assert.equal(h.timers.size, 1);
});

test('a start after a missed day catches up once, briefly delayed', async () => {
  const h = harness({ at: '03:30', catchUpDelay: 20000 });
  h.schedule.start(null);
  assert.equal(h.timers.size, 2, 'one timer for the daily run and one for the catch-up');
  const catchUp = [...h.timers].find(([, entry]) => entry.delay === 20000)?.[0];
  assert.ok(catchUp, 'the catch-up fires after the short delay');
  await h.fire(catchUp);
  assert.deepEqual(h.runs, ['catch-up']);
  assert.equal(h.timers.size, 1, 'only the daily timer remains');
});

test('runs never overlap, failures are kept in the state, and "off" arms nothing', async () => {
  let release;
  const h = harness({ at: '03:30', run: () => new Promise((resolve, reject) => { release = { resolve, reject }; }) });
  h.schedule.start('2026-11-29T09:00:00.000Z');
  const first = h.schedule.trigger();
  assert.equal((await h.schedule.trigger()).skipped, 'running', 'a second trigger while running is refused');
  release.reject(new Error('网络不可达'));
  await first;
  assert.deepEqual([h.schedule.state().last.reason, h.schedule.state().last.error], ['manual', '网络不可达']);
  assert.equal(h.schedule.state().running, false);
  assert.equal(h.timers.size, 1, 'the daily timer is armed again after a failure');
  h.schedule.stop();
  assert.equal(h.timers.size, 0, 'stop clears every timer');
  const off = harness({ at: 'off' });
  off.schedule.start(null);
  assert.deepEqual(off.schedule.state(), { enabled: false, at: '', nextAt: null, last: null, running: false });
  assert.equal(off.timers.size, 0, 'a disabled schedule arms nothing, not even a catch-up');
});
