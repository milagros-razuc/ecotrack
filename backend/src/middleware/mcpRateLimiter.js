const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const MCP_RATE_LIMITS = Object.freeze({
  windowMs: 5 * 60 * 1000,
  maxPerCredential: 100,
  maxPerIp: 300,
});

function createMcpRateLimiters(overrides = {}) {
  const windowMs = overrides.windowMs ?? MCP_RATE_LIMITS.windowMs;
  const maxPerCredential = overrides.maxPerCredential ?? MCP_RATE_LIMITS.maxPerCredential;
  const maxPerIp = overrides.maxPerIp ?? MCP_RATE_LIMITS.maxPerIp;
  const message = { error: { code: 'RATE_LIMITED' } };

  return {
    byIp: rateLimit({
      windowMs,
      max: maxPerIp,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip),
      message,
    }),
    byCredential: rateLimit({
      windowMs,
      max: maxPerCredential,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => String(req.mcpIdentity.credencial_id),
      message,
    }),
  };
}

const mcpRateLimiters = createMcpRateLimiters();

module.exports = {
  MCP_RATE_LIMITS,
  createMcpRateLimiters,
  mcpRateLimiters,
};
