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

// A day without any attempt means the server was not running at the appointed time.
export const missedWindow = (lastAttemptAt, now, within = DAY) => !lastAttemptAt || now - Date.parse(lastAttemptAt) >= within;

// One run a day at a fixed clock time. Timers are re-armed from the wall clock after every run,
// so the schedule does not drift; a start after a missed day catches up once, briefly delayed.
export function createSchedule({ at = '03:30', run, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, catchUpDelay = 20000, log = () => {} } = {}) {
  const clock = at && at !== 'off' ? parseClock(at) : null;
  let timer, catchUp, nextAt = null, running = false, last = null;
  async function execute(reason) {
    if (running) return { skipped: 'running' };
    running = true;
    try {
      last = { at: new Date(now()).toISOString(), reason, ...(await run(reason)) };
    } catch (error) {
      last = { at: new Date(now()).toISOString(), reason, error: error.message };
    } finally {
      running = false;
      log(reason, last);
      arm();
    }
    return last;
  }
  function arm() {
    if (!clock) return;
    if (timer) clearTimer(timer);
    nextAt = nextRun(clock, now());
    timer = setTimer(() => execute('scheduled'), nextAt - now());
  }
  return {
    start(lastAttemptAt) {
      arm();
      if (clock && missedWindow(lastAttemptAt, now())) catchUp = setTimer(() => { catchUp = null; execute('catch-up'); }, catchUpDelay);
      return this;
    },
    trigger: () => execute('manual'),
    state: () => ({
      enabled: Boolean(clock), at: clock ? pad(clock.hours) + ':' + pad(clock.minutes) : '',
      nextAt: clock ? new Date(nextAt).toISOString() : null, last, running,
    }),
    stop() {
      if (timer) clearTimer(timer);
      if (catchUp) clearTimer(catchUp);
      timer = catchUp = null;
      nextAt = null;
    },
  };
}
