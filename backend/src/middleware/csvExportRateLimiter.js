const { MemoryStore, rateLimit } = require('express-rate-limit');

const CSV_EXPORT_RATE_LIMIT = 5;
const CSV_EXPORT_RATE_WINDOW_MS = 60 * 1000;

function createCsvExportRateLimiter(options = {}) {
  const { store: configuredStore, ...limiterOptions } = options;
  const store = configuredStore || new MemoryStore();
  const limiter = rateLimit({
    windowMs: CSV_EXPORT_RATE_WINDOW_MS,
    max: CSV_EXPORT_RATE_LIMIT,
    keyGenerator: (req) => String(req.usuario.sub),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Se permiten hasta 5 exportaciones por minuto por usuario.' },
    ...limiterOptions,
    store,
  });
  limiter.resetAll = () => store.resetAll();
  return limiter;
}

const csvExportRateLimiter = createCsvExportRateLimiter();

module.exports = {
  CSV_EXPORT_RATE_LIMIT,
  CSV_EXPORT_RATE_WINDOW_MS,
  createCsvExportRateLimiter,
  csvExportRateLimiter,
};
