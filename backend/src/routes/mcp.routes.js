const express = require('express');
const { McpServer } = require('@modelcontextprotocol/server');
const { NodeStreamableHTTPServerTransport } = require('@modelcontextprotocol/node');
const {
  hostHeaderValidation,
  originValidation,
} = require('@modelcontextprotocol/express');
const mcpCredentialsService = require('../services/mcpCredentials.service');
const mcpReadonlyService = require('../services/mcp-readonly.service');
const { mcpRateLimiters } = require('../middleware/mcpRateLimiter');
const { estadoDispositivosSchema } = require('../mcp.schemas');

const router = express.Router();

function allowedHostnames() {
  const defaults = process.env.NODE_ENV === 'production'
    ? []
    : ['localhost', '127.0.0.1', '[::1]'];
  const configured = [
    process.env.MCP_ALLOWED_HOSTS,
    process.env.PUBLIC_HOST,
    process.env.WEB_PUBLIC_HOST,
    process.env.CORS_ORIGIN,
  ]
    .filter(Boolean)
    .flatMap((value) => value.split(','))
    .map((value) => {
      const trimmed = value.trim();
      if (/^https?:\/\//i.test(trimmed)) {
        return new URL(trimmed).hostname;
      }
      return trimmed;
    })
    .filter(Boolean);
  return [...new Set([...defaults, ...configured])];
}

function sendUnauthorized(res) {
  return res
    .set('WWW-Authenticate', 'Bearer')
    .status(401)
    .json({ error: { code: 'UNAUTHENTICATED' } });
}

async function authenticateMcp(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!match) return sendUnauthorized(res);

  try {
    const identity = await mcpCredentialsService.autenticar(match[1]);
    if (!identity) return sendUnauthorized(res);
    if (!['admin', 'comun'].includes(identity.rol) || !identity.cliente_id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN' } });
    }
    req.mcpIdentity = identity;
    return next();
  } catch (error) {
    return next(error);
  }
}

function toolError(code, message) {
  return {
    isError: true,
    content: [{
      type: 'text',
      text: JSON.stringify({ error: code, message }),
    }],
  };
}

function createMcpServer(identity) {
  const server = new McpServer({
    name: 'ecotrack-readonly',
    version: '1.0.0',
  });

  server.registerTool(
    'estado_dispositivos',
    {
      title: 'Estado de dispositivos',
      description: 'Consulta una instantánea del estado de los dispositivos del cliente autenticado.',
      inputSchema: estadoDispositivosSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const output = await mcpReadonlyService.estadoDispositivos(identity, input);
        return {
          content: [{ type: 'text', text: JSON.stringify(output) }],
          structuredContent: output,
        };
      } catch (error) {
        if (error.code === 'AUDIT_UNAVAILABLE') {
          return toolError('AUDIT_UNAVAILABLE', 'No se pudo registrar la consulta');
        }
        if (error.code === 'RESULT_LIMIT_EXCEEDED') {
          return toolError('RESULT_LIMIT_EXCEEDED', 'El resultado supera el límite permitido');
        }
        if (error.name === 'ZodError') {
          return toolError('INVALID_ARGUMENT', 'Los argumentos de la herramienta no son válidos');
        }
        console.error('Error en herramienta MCP:', error.code || error.name || 'UNKNOWN');
        return toolError('INTERNAL_ERROR', 'No se pudo completar la consulta');
      }
    },
  );

  return server;
}

async function handleMcpRequest(req, res, next) {
  const server = createMcpServer(req.mcpIdentity);
  const transport = new NodeStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    return next(error);
  }
}

const allowedHosts = allowedHostnames();
router.all(
  '/',
  mcpRateLimiters.byIp,
  hostHeaderValidation(allowedHosts),
  originValidation(allowedHosts),
  authenticateMcp,
  mcpRateLimiters.byCredential,
  handleMcpRequest,
);

module.exports = router;
