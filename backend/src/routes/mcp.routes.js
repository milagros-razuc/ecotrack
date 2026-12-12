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

function hostConfigurationError(variableName) {
  return new Error(
    `Configuración de host MCP inválida en ${variableName}; use un hostname sin puerto o una URL http(s) de origen sin ruta ni credenciales.`,
  );
}

function parseConfiguredHostname(value, variableName) {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (
        !url.hostname
        || url.username
        || url.password
        || url.pathname !== '/'
        || url.search
        || url.hash
      ) {
        throw hostConfigurationError(variableName);
      }
      return url.hostname;
    } catch {
      throw hostConfigurationError(variableName);
    }
  }

  const bracketedIpv6 = /^\[[\da-f:.]+\]$/i.test(trimmed);
  if (trimmed.includes(':') && !bracketedIpv6) {
    throw hostConfigurationError(variableName);
  }

  try {
    const url = new URL(`http://${trimmed}`);
    if (
      !url.hostname
      || url.username
      || url.password
      || url.port
      || url.pathname !== '/'
      || url.search
      || url.hash
    ) {
      throw hostConfigurationError(variableName);
    }
    return url.hostname;
  } catch {
    throw hostConfigurationError(variableName);
  }
}

function allowedHostnames() {
  const defaults = process.env.NODE_ENV === 'production'
    ? []
    : ['localhost', '127.0.0.1', '[::1]'];
  const configured = [
    ['MCP_ALLOWED_HOSTS', process.env.MCP_ALLOWED_HOSTS],
    ['PUBLIC_HOST', process.env.PUBLIC_HOST],
    ['WEB_PUBLIC_HOST', process.env.WEB_PUBLIC_HOST],
    ['CORS_ORIGIN', process.env.CORS_ORIGIN],
  ].flatMap(([variableName, value]) => (
    value
      ? value.split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => parseConfiguredHostname(entry, variableName))
      : []
  ));
  return [...new Set([...defaults, ...configured])];
}

function sendUnauthorized(res) {
  return res
    .set('WWW-Authenticate', 'Bearer')
    .status(401)
    .json({ error: { code: 'UNAUTHENTICATED' } });
}

function requirePost(req, res, next) {
  if (req.method === 'OPTIONS') return next();
  if (req.method !== 'POST') {
    return res
      .set('Allow', 'POST')
      .status(405)
      .json({ error: { code: 'METHOD_NOT_ALLOWED' } });
  }
  return next();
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
  let connected = false;
  let closePromise;
  const closeResources = () => {
    if (!closePromise) {
      closePromise = (async () => {
        const errors = [];
        try {
          await server.close();
        } catch (error) {
          errors.push(error);
        }
        if (!connected || errors.length > 0) {
          try {
            await transport.close();
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) {
          throw new AggregateError(errors, 'No se pudieron cerrar los recursos MCP');
        }
      })();
    }
    return closePromise;
  };
  const closeOnResponseEnd = () => {
    closeResources().catch((error) => {
      console.error('Error al cerrar recursos MCP:', error.code || error.name || 'UNKNOWN');
    });
  };
  res.once('finish', closeOnResponseEnd);
  res.once('close', closeOnResponseEnd);
  req.once('aborted', closeOnResponseEnd);

  try {
    await server.connect(transport);
    connected = true;
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    try {
      await closeResources();
    } catch (closeError) {
      console.error('Error al cerrar recursos MCP:', closeError.code || closeError.name || 'UNKNOWN');
    }
    if (req.aborted || res.destroyed) return;
    return next(error);
  }
}

const allowedHosts = allowedHostnames();
router.all(
  '/',
  requirePost,
  mcpRateLimiters.byIp,
  hostHeaderValidation(allowedHosts),
  originValidation(allowedHosts),
  authenticateMcp,
  mcpRateLimiters.byCredential,
  handleMcpRequest,
);

module.exports = router;
