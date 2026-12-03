const { ipKeyGenerator } = require('express-rate-limit');

function positiveIntegerEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} debe ser un entero positivo`);
  }
  return value;
}

const config = Object.freeze({
  windowMs: positiveIntegerEnv('OTA_CLAIM_WINDOW_MS', 15 * 60 * 1000),
  failedIpMax: positiveIntegerEnv('OTA_CLAIM_FAILED_IP_MAX', 10),
  failedPairMax: positiveIntegerEnv('OTA_CLAIM_FAILED_PAIR_MAX', 5),
  validIpMax: positiveIntegerEnv('OTA_CLAIM_VALID_IP_MAX', 30),
  validPairMax: positiveIntegerEnv('OTA_CLAIM_VALID_PAIR_MAX', 6),
  backoffMs: [
    positiveIntegerEnv('OTA_CLAIM_BACKOFF_1_MS', 60 * 1000),
    positiveIntegerEnv('OTA_CLAIM_BACKOFF_2_MS', 5 * 60 * 1000),
    positiveIntegerEnv('OTA_CLAIM_BACKOFF_3_MS', 15 * 60 * 1000),
    positiveIntegerEnv('OTA_CLAIM_BACKOFF_4_MS', 60 * 60 * 1000),
  ],
  backoffResetMs: positiveIntegerEnv('OTA_CLAIM_BACKOFF_RESET_MS', 24 * 60 * 60 * 1000),
  cleanupIntervalMs: positiveIntegerEnv('OTA_CLAIM_CLEANUP_INTERVAL_MS', 60 * 1000),
});

function createDeviceOtaClaimLimiter(options = {}) {
  const settings = { ...config, ...options };
  const failed = new Map();
  const valid = new Map();

  function keys(ip, deviceId) {
    const normalizedIp = ipKeyGenerator(String(ip || 'unknown'));
    return {
      ip: `ip:${normalizedIp}`,
      pair: `pair:${JSON.stringify([normalizedIp, String(deviceId || '')])}`,
    };
  }

  function bucketFor(store, key) {
    let bucket = store.get(key);
    if (!bucket) {
      bucket = { events: [], level: 0, blockedUntil: 0, lastBlockedAt: 0 };
      store.set(key, bucket);
    }
    return bucket;
  }

  function trim(bucket, now) {
    const cutoff = now - settings.windowMs;
    bucket.events = bucket.events.filter((event) => event.at > cutoff);
    if (bucket.blockedUntil <= now) bucket.blockedUntil = 0;
    if (bucket.lastBlockedAt && now - bucket.lastBlockedAt >= settings.backoffResetMs) {
      bucket.level = 0;
    }
  }

  function secondsUntil(timestamp, now) {
    return Math.max(1, Math.ceil((timestamp - now) / 1000));
  }

  function failureBlock(ip, deviceId, now = Date.now()) {
    const requestKeys = keys(ip, deviceId);
    let retryAfter = 0;
    for (const key of [requestKeys.ip, requestKeys.pair]) {
      const bucket = failed.get(key);
      if (!bucket) continue;
      trim(bucket, now);
      if (bucket.blockedUntil > now) {
        retryAfter = Math.max(retryAfter, secondsUntil(bucket.blockedUntil, now));
      }
    }
    return retryAfter;
  }

  function recordFailure(ip, deviceId, now = Date.now()) {
    const existingBlock = failureBlock(ip, deviceId, now);
    if (existingBlock) return existingBlock;

    const requestKeys = keys(ip, deviceId);
    const limits = [
      [requestKeys.ip, settings.failedIpMax],
      [requestKeys.pair, settings.failedPairMax],
    ];
    let retryAfter = 0;
    for (const [key, maximum] of limits) {
      const bucket = bucketFor(failed, key);
      trim(bucket, now);
      bucket.events.push({ at: now });
      if (bucket.events.length > maximum) {
        if (bucket.lastBlockedAt
            && now - bucket.lastBlockedAt >= settings.backoffResetMs) {
          bucket.level = 0;
        }
        bucket.level = Math.min(bucket.level + 1, settings.backoffMs.length);
        bucket.lastBlockedAt = now;
        bucket.blockedUntil = now + settings.backoffMs[bucket.level - 1];
        retryAfter = Math.max(retryAfter, secondsUntil(bucket.blockedUntil, now));
      }
    }
    return retryAfter;
  }

  function reserveValidClaim(ip, deviceId, now = Date.now()) {
    const requestKeys = keys(ip, deviceId);
    const buckets = [
      [bucketFor(valid, requestKeys.ip), settings.validIpMax],
      [bucketFor(valid, requestKeys.pair), settings.validPairMax],
    ];
    let retryAfter = 0;
    for (const [bucket, maximum] of buckets) {
      trim(bucket, now);
      if (bucket.events.length >= maximum) {
        const availableAt = bucket.events[0].at + settings.windowMs;
        retryAfter = Math.max(retryAfter, secondsUntil(availableAt, now));
      }
    }
    if (retryAfter) return { allowed: false, retryAfter };

    const reservation = { at: now };
    for (const [bucket] of buckets) bucket.events.push(reservation);
    let released = false;
    return {
      allowed: true,
      release() {
        if (released) return;
        released = true;
        for (const [bucket] of buckets) {
          bucket.events = bucket.events.filter((event) => event !== reservation);
        }
      },
    };
  }

  function cleanup(now = Date.now()) {
    for (const [store, isFailureStore] of [[failed, true], [valid, false]]) {
      for (const [key, bucket] of store) {
        trim(bucket, now);
        const hasActiveBlock = bucket.blockedUntil > now;
        const keepsBackoffLevel = isFailureStore
          && bucket.level > 0
          && now - bucket.lastBlockedAt < settings.backoffResetMs;
        if (bucket.events.length === 0 && !hasActiveBlock && !keepsBackoffLevel) {
          store.delete(key);
        }
      }
    }
  }

  function reset() {
    failed.clear();
    valid.clear();
  }

  return {
    config: settings,
    failureBlock,
    recordFailure,
    reserveValidClaim,
    cleanup,
    reset,
  };
}

const deviceOtaClaimLimiter = createDeviceOtaClaimLimiter();
let cleanupTimer = null;

function startCleanupTimer() {
  if (cleanupTimer) return cleanupTimer;
  cleanupTimer = setInterval(() => deviceOtaClaimLimiter.cleanup(), config.cleanupIntervalMs);
  cleanupTimer.unref();
  return cleanupTimer;
}

function stopCleanupTimer() {
  if (!cleanupTimer) return;
  clearInterval(cleanupTimer);
  cleanupTimer = null;
}

function isCleanupTimerRunning() {
  return cleanupTimer !== null;
}

module.exports = {
  createDeviceOtaClaimLimiter,
  deviceOtaClaimLimiter,
  startCleanupTimer,
  stopCleanupTimer,
  isCleanupTimerRunning,
};
