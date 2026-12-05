const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createDeviceOtaClaimLimiter,
  isCleanupTimerRunning,
  startCleanupTimer,
  stopCleanupTimer,
} = require('../middleware/deviceOtaClaimLimiter');

test('importar el limitador no inicia su limpieza y el temporizador activo no mantiene Node vivo', () => {
  assert.equal(isCleanupTimerRunning(), false);
  const timer = startCleanupTimer();
  try {
    assert.equal(isCleanupTimerRunning(), true);
    assert.equal(timer.hasRef(), false);
  } finally {
    stopCleanupTimer();
  }
  assert.equal(isCleanupTimerRunning(), false);
});

test('las fallas tienen ventanas deslizantes por IP y por IP más deviceId', () => {
  const limiter = createDeviceOtaClaimLimiter({
    windowMs: 10_000,
    failedIpMax: 3,
    failedPairMax: 2,
    validIpMax: 10,
    validPairMax: 10,
    backoffMs: [1_000, 5_000],
    backoffResetMs: 24 * 60 * 60 * 1000,
  });
  const now = 100_000;

  assert.equal(limiter.recordFailure('192.0.2.1', 'device-a', now), 0);
  assert.equal(limiter.recordFailure('192.0.2.1', 'device-a', now + 1), 0);
  assert.equal(limiter.recordFailure('192.0.2.1', 'device-a', now + 2), 1);
  assert.equal(limiter.failureBlock('192.0.2.1', 'device-a', now + 500), 1);
  assert.equal(limiter.recordFailure('192.0.2.1', 'device-a', now + 500), 1);
  assert.equal(limiter.failureBlock('192.0.2.2', 'device-a', now + 500), 0);
  assert.equal(limiter.recordFailure('192.0.2.1', 'device-a', now + 1_002), 5);
  assert.equal(
    limiter.recordFailure('192.0.2.1', 'device-a', now + 24 * 60 * 60 * 1000 + 1_003),
    0,
  );
  assert.equal(
    limiter.recordFailure('192.0.2.1', 'device-a', now + 24 * 60 * 60 * 1000 + 1_004),
    0,
  );
  assert.equal(
    limiter.recordFailure('192.0.2.1', 'device-a', now + 24 * 60 * 60 * 1000 + 1_005),
    1,
  );
});

test('el límite de fallos por IP se comparte entre deviceId sin crear una clave solo por ID', () => {
  const limiter = createDeviceOtaClaimLimiter({
    windowMs: 10_000,
    failedIpMax: 2,
    failedPairMax: 5,
    validIpMax: 10,
    validPairMax: 10,
    backoffMs: [1_000],
    backoffResetMs: 24 * 60 * 60 * 1000,
  });

  assert.equal(limiter.recordFailure('192.0.2.10', 'device-a', 1_000), 0);
  assert.equal(limiter.recordFailure('192.0.2.10', 'device-b', 1_001), 0);
  assert.equal(limiter.recordFailure('192.0.2.10', 'device-c', 1_002), 1);
  assert.equal(limiter.failureBlock('192.0.2.11', 'device-c', 1_003), 0);
});

test('los claims válidos tienen contadores separados por IP y por el par IP-deviceId', () => {
  const limiter = createDeviceOtaClaimLimiter({
    windowMs: 10_000,
    failedIpMax: 10,
    failedPairMax: 5,
    validIpMax: 2,
    validPairMax: 1,
    backoffMs: [1_000],
    backoffResetMs: 24 * 60 * 60 * 1000,
  });

  const first = limiter.reserveValidClaim('192.0.2.20', 'device-a', 1_000);
  assert.equal(first.allowed, true);
  const pairLimited = limiter.reserveValidClaim('192.0.2.20', 'device-a', 1_001);
  assert.equal(pairLimited.allowed, false);
  assert.equal(pairLimited.retryAfter, 10);
  const second = limiter.reserveValidClaim('192.0.2.20', 'device-b', 1_002);
  assert.equal(second.allowed, true);
  const ipLimited = limiter.reserveValidClaim('192.0.2.20', 'device-c', 1_003);
  assert.equal(ipLimited.allowed, false);
  assert.equal(ipLimited.retryAfter, 10);
  const differentIp = limiter.reserveValidClaim('192.0.2.21', 'device-a', 1_004);
  assert.equal(differentIp.allowed, true);
});

test('el máximo de claims válidos por IP es independiente del límite por dispositivo', () => {
  const limiter = createDeviceOtaClaimLimiter();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    assert.equal(
      limiter.reserveValidClaim('192.0.2.25', `device-${attempt}`, 2_000 + attempt).allowed,
      true,
    );
  }
  const limited = limiter.reserveValidClaim('192.0.2.25', 'device-next', 2_031);
  assert.equal(limited.allowed, false);
  assert.equal(limited.retryAfter, 900);
});

test('la limpieza elimina eventos vencidos de las ventanas', () => {
  const limiter = createDeviceOtaClaimLimiter({
    windowMs: 1_000,
    failedIpMax: 1,
    failedPairMax: 1,
    validIpMax: 1,
    validPairMax: 1,
    backoffMs: [100],
    backoffResetMs: 2_000,
  });
  const reservation = limiter.reserveValidClaim('192.0.2.30', 'device-a', 10_000);
  assert.equal(reservation.allowed, true);
  limiter.cleanup(11_001);
  assert.equal(limiter.reserveValidClaim('192.0.2.30', 'device-a', 11_001).allowed, true);
});
