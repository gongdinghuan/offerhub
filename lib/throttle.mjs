// Fixed-window counters kept in process memory: one process serves one SQLite file, so no shared store is needed.
export function createLimiter(rules, { now = Date.now, maxKeys = 20000 } = {}) {
  const buckets = new Map();
  const key = (rule, id) => rule + '\u0000' + id;
  return {
    check(rule, id) {
      const { limit, windowMs } = rules[rule], at = now(), k = key(rule, id);
      let bucket = buckets.get(k);
      if (!bucket || bucket.reset <= at) {
        if (!bucket) {
          if (buckets.size >= maxKeys) for (const [other, value] of buckets) if (value.reset <= at) buckets.delete(other);
          // A full table refuses new keys instead of evicting a counter that may be holding someone back.
          if (buckets.size >= maxKeys) return { allowed: false, remaining: 0, retryAfter: Math.ceil(windowMs / 1000) };
        }
        bucket = { count: 0, reset: at + windowMs };
        buckets.set(k, bucket);
      }
      bucket.count++;
      const remaining = limit - bucket.count;
      return { allowed: remaining >= 0, remaining: Math.max(remaining, 0), retryAfter: Math.max(1, Math.ceil((bucket.reset - at) / 1000)) };
    },
    reset(rule, id) { buckets.delete(key(rule, id)); },
  };
}
