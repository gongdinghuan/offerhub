const DAY = 86400000, BEIJING = 8 * 3600000;
const pad = value => String(value).padStart(2, '0');

// A daily time in Beijing clock time, as the readers of this site think of their day.
export function parseClock(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) throw Object.assign(new Error('定时时间需为 HH:MM 或 off'), { status: 400 });
  return { hours: Number(match[1]), minutes: Number(match[2]) };
}

// The first moment strictly after `now` at which the clock reads this time.
export function nextRun(clock, now) {
  const local = new Date(now + BEIJING);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - BEIJING;
  const today = midnight + (clock.hours * 60 + clock.minutes) * 60000;
  return today > now ? today : today + DAY;
}

// The last scheduled time may be only minutes after a manual refresh.
export function missedWindow(lastSuccessAt, now, clock = parseClock('03:30')) {
  const success = Date.parse(lastSuccessAt);
  return !Number.isFinite(success) || success < nextRun(clock, now) - DAY;
}

const retryDelays = [5 * 60000, 30 * 60000];

export function createSchedule({ at = '03:30', run, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, catchUpDelay = 20000, log = () => {} } = {}) {
  const clock = at && at !== 'off' ? parseClock(at) : null;
  let timer, followup, nextAt = null, retryAt = null, inFlight = null, last = null, stopped = false;

  function cancelFollowup() {
    if (followup !== undefined) clearTimer(followup);
    followup = undefined;
    retryAt = null;
  }
  function queueFollowup(reason, selected, delay, attempt) {
    cancelFollowup();
    const due = now() + delay;
    // The next daily sweep will already cover these boards.
    if (due >= nextAt) return;
    if (reason === 'retry') retryAt = due;
    followup = setTimer(() => {
      followup = undefined;
      retryAt = null;
      return execute(reason, selected, attempt);
    }, delay);
  }
  async function runOnce(reason, selected, attempt) {
    const started = new Date(now()).toISOString();
    try {
      last = { at: started, reason, ...(await run(reason, selected)) };
    } catch (error) {
      last = { at: started, reason, error: error.message };
    }
    if (!stopped && clock && reason !== 'manual' && attempt < retryDelays.length) {
      const failed = last.error ? selected : (last.results || []).filter(row => row.error).map(row => row.board);
      if (last.error || failed.length) queueFollowup('retry', failed, retryDelays[attempt], attempt + 1);
    }
    log(reason, last);
    return last;
  }
  function execute(reason, selected, attempt = 0) {
    if (stopped) return { skipped: 'stopped' };
    if (inFlight) return { skipped: 'running' };
    inFlight = runOnce(reason, selected, attempt).finally(() => { inFlight = null; });
    return inFlight;
  }
  function arm() {
    if (!clock || stopped) return;
    if (timer !== undefined) clearTimer(timer);
    nextAt = nextRun(clock, now());
    timer = setTimer(async () => {
      arm();
      // A catch-up or manual sweep may span the appointed time. Keep the daily sweep queued.
      if (inFlight) await inFlight;
      cancelFollowup();
      return execute('scheduled');
    }, nextAt - now());
  }
  return {
    start(health) {
      stopped = false;
      cancelFollowup();
      arm();
      if (!clock) return this;
      const due = Array.isArray(health) ? health.filter(row => row.automatic && (
        row.lastError || missedWindow(row.lastSuccessAt, now(), clock)
      )).map(row => row.board) : undefined;
      if (due ? due.length > 0 : missedWindow(health, now(), clock)) queueFollowup('catch-up', due, catchUpDelay, 0);
      return this;
    },
    trigger: () => execute('manual'),
    state: () => ({
      enabled: Boolean(clock) && !stopped, at: clock ? pad(clock.hours) + ':' + pad(clock.minutes) : '',
      nextAt: nextAt === null ? null : new Date(nextAt).toISOString(), last, running: Boolean(inFlight),
      ...(retryAt === null ? {} : {retryAt: new Date(retryAt).toISOString()}),
    }),
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      nextAt = null;
      cancelFollowup();
      return inFlight;
    },
  };
}
