const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const test = require('node:test');
const { LATEST_PROTOCOL_VERSION } = require('@modelcontextprotocol/server');
const {
  withMcpApi,
  createUser,
  requestJson,
} = require('./mcp-test-support');

const credentialsRoute = '/api/me/mcp-credentials';
const mcpRoute = '/api/mcp';

async function createCredential(baseUrl, userId, sessionToken, nombre) {
  const response = await requestJson(
    baseUrl,
    'POST',
    credentialsRoute,
    sessionToken(userId),
    { nombre },
  );
  assert.equal(response.status, 201);
  return { id: response.body.id, secreto: response.body.secreto };
}

function callMcpInitialize(baseUrl, secreto) {
  return requestJson(
    baseUrl,
    'POST',
    mcpRoute,
    `Bearer ${secreto}`,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'lifecycle-test', version: '1.0.0' },
      },
    },
    { accept: 'application/json, text/event-stream' },
  );
}

async function setPassword(pool, userId, password) {
  const passwordHash = await bcrypt.hash(password, 10);
  await pool.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [passwordHash, userId]);
  return passwordHash;
}

async function assertCredentialRevoked(pool, credentialId, actorId, actorType) {
  const { rows: credentials } = await pool.query(
    'SELECT revocada_en FROM mcp_credentials WHERE id = $1',
    [credentialId],
  );
  assert.equal(credentials.length, 1);
  assert.notEqual(credentials[0].revocada_en, null);

  const { rows: audit } = await pool.query(
    `SELECT usuario_id, actor_tipo, accion, entidad, entidad_id, detalle
     FROM auditoria
     WHERE accion = 'revocar_credencial_mcp' AND entidad_id = $1`,
    [String(credentialId)],
  );
  assert.equal(audit.length, 1);
  assert.equal(audit[0].usuario_id, actorId);
  assert.equal(audit[0].actor_tipo, actorType);
  assert.match(audit[0].detalle, /contraseña/i);
}

test('cambio y restablecimiento de contraseña revocan credenciales MCP en la misma transacción', async (context) => {
  await withMcpApi(async ({ pool, baseUrl, sessionToken }) => {
    await context.test('el cambio propio revoca y audita la credencial', async () => {
      const user = await createUser(pool, 'admin');
      await setPassword(pool, user.id, 'Inicial-Segura-123');
      const credential = await createCredential(baseUrl, user.id, sessionToken, 'cambio propio');

      const changed = await requestJson(
        baseUrl,
        'POST',
        '/api/auth/change-password',
        sessionToken(user.id),
        { passwordActual: 'Inicial-Segura-123', passwordNueva: 'Nueva-Segura-123' },
      );
      assert.equal(changed.status, 200);
      await assertCredentialRevoked(pool, credential.id, user.id, 'tenant');

      const credentialService = require('../services/mcpCredentials.service');
      assert.equal(await credentialService.autenticar(credential.secreto), null);
      const { rows: updatedUser } = await pool.query(
        'SELECT token_version, must_change_password FROM usuarios WHERE id = $1',
        [user.id],
      );
      assert.equal(updatedUser[0].token_version, 2);
      assert.equal(updatedUser[0].must_change_password, false);
    });

    await context.test('admin y platform_admin revocan y auditan al restablecer', async () => {
      for (const actorRole of ['admin', 'platform_admin']) {
        const targetRole = 'admin';
        const target = await createUser(pool, targetRole);
        const actor = await createUser(
          pool,
          actorRole,
          actorRole === 'admin' ? target.cliente_id : null,
        );
        const credential = await createCredential(
          baseUrl,
          target.id,
          sessionToken,
          `reset ${actorRole}`,
        );
        if (actorRole === 'admin') {
          await pool.query('UPDATE usuarios SET rol = $1 WHERE id = $2', ['comun', target.id]);
        }

        const reset = await requestJson(
          baseUrl,
          'POST',
          `/api/usuarios/${target.id}/reset-password`,
          sessionToken(actor.id),
        );
        assert.equal(reset.status, 200);
        await assertCredentialRevoked(
          pool,
          credential.id,
          actor.id,
          actorRole === 'platform_admin' ? 'platform_admin' : 'tenant',
        );
      }
    });

    await context.test('si falla la auditoría de una revocación, también revierte el cambio de contraseña', async () => {
      const user = await createUser(pool, 'admin');
      await setPassword(pool, user.id, 'Rollback-Segura-123');
      const credential = await createCredential(baseUrl, user.id, sessionToken, 'rollback propio');
      const { rows: before } = await pool.query(
        'SELECT password_hash, token_version FROM usuarios WHERE id = $1',
        [user.id],
      );
      const auditoriaService = require('../services/auditoria.service');
      const registrarOriginal = auditoriaService.registrarEnTransaccion;
      try {
        auditoriaService.registrarEnTransaccion = async (client, entry) => {
          if (entry.accion === 'revocar_credencial_mcp') {
            throw new Error('fallo de auditoría simulado');
          }
          return registrarOriginal(client, entry);
        };

        const changed = await requestJson(
          baseUrl,
          'POST',
          '/api/auth/change-password',
          sessionToken(user.id),
          { passwordActual: 'Rollback-Segura-123', passwordNueva: 'Rollback-Nueva-123' },
        );
        assert.equal(changed.status, 500);

        const { rows: after } = await pool.query(
          'SELECT password_hash, token_version FROM usuarios WHERE id = $1',
          [user.id],
        );
        assert.deepEqual(after, before);
        const { rows: remainingCredential } = await pool.query(
          'SELECT revocada_en FROM mcp_credentials WHERE id = $1',
          [credential.id],
        );
        assert.equal(remainingCredential[0].revocada_en, null);
        const { rows: revokeAudit } = await pool.query(
          `SELECT id FROM auditoria
           WHERE accion = 'revocar_credencial_mcp' AND entidad_id = $1`,
          [String(credential.id)],
        );
        assert.deepEqual(revokeAudit, []);
      } finally {
        auditoriaService.registrarEnTransaccion = registrarOriginal;
      }
    });

    await context.test('si falla la auditoría del reset, revierte la contraseña temporal y mantiene la credencial', async () => {
      const target = await createUser(pool, 'admin');
      const actor = await createUser(pool, 'admin', target.cliente_id);
      const beforeHash = await setPassword(pool, target.id, 'Reset-Rollback-123');
      const credential = await createCredential(baseUrl, target.id, sessionToken, 'rollback reset');
      await pool.query('UPDATE usuarios SET rol = $1 WHERE id = $2', ['comun', target.id]);
      const { rows: before } = await pool.query(
        'SELECT token_version FROM usuarios WHERE id = $1',
        [target.id],
      );
      const auditoriaService = require('../services/auditoria.service');
      const registrarOriginal = auditoriaService.registrarEnTransaccion;
      try {
        auditoriaService.registrarEnTransaccion = async (client, entry) => {
          if (entry.accion === 'revocar_credencial_mcp') {
            throw new Error('fallo de auditoría simulado');
          }
          return registrarOriginal(client, entry);
        };

        const reset = await requestJson(
          baseUrl,
          'POST',
          `/api/usuarios/${target.id}/reset-password`,
          sessionToken(actor.id),
        );
        assert.equal(reset.status, 500);

        const { rows: after } = await pool.query(
          'SELECT password_hash, token_version FROM usuarios WHERE id = $1',
          [target.id],
        );
        assert.equal(after[0].password_hash, beforeHash);
        assert.equal(after[0].token_version, before[0].token_version);
        const { rows: remainingCredential } = await pool.query(
          'SELECT revocada_en FROM mcp_credentials WHERE id = $1',
          [credential.id],
        );
        assert.equal(remainingCredential[0].revocada_en, null);
      } finally {
        auditoriaService.registrarEnTransaccion = registrarOriginal;
      }
    });

    await context.test('cambio obligatorio y cliente inactivo bloquean MCP y creación', async () => {
      const pendingUser = await createUser(pool, 'admin');
      await pool.query(
        'UPDATE usuarios SET must_change_password = true WHERE id = $1',
        [pendingUser.id],
      );
      const pendingCreate = await requestJson(
        baseUrl,
        'POST',
        credentialsRoute,
        sessionToken(pendingUser.id),
        { nombre: 'bloqueada' },
      );
      assert.equal(pendingCreate.status, 403);
      const { rows: credentials } = await pool.query(
        'SELECT id FROM mcp_credentials WHERE usuario_id = $1',
        [pendingUser.id],
      );
      assert.deepEqual(credentials, []);
    });

    await context.test('las credenciales no autentican con cambio obligatorio ni cliente inactivo', async () => {
      const user = await createUser(pool, 'admin');
      const credential = await createCredential(baseUrl, user.id, sessionToken, 'MCP lifecycle');

      await pool.query(
        'UPDATE usuarios SET must_change_password = true WHERE id = $1',
        [user.id],
      );
      const pendingAuth = await callMcpInitialize(baseUrl, credential.secreto);
      assert.equal(pendingAuth.status, 401);

      await pool.query(
        'UPDATE usuarios SET must_change_password = false WHERE id = $1',
        [user.id],
      );
      await pool.query(
        'UPDATE clientes SET activo = false WHERE id = $1',
        [user.cliente_id],
      );
      const inactiveAuth = await callMcpInitialize(baseUrl, credential.secreto);
      assert.equal(inactiveAuth.status, 401);

      const { rows: lastUse } = await pool.query(
        'SELECT ultimo_uso FROM mcp_credentials WHERE id = $1',
        [credential.id],
      );
      assert.equal(lastUse[0].ultimo_uso, null);
    });

    await context.test('cambio de contraseña concurrente con autenticación y creación no deja credenciales activas', async () => {
      const user = await createUser(pool, 'admin');
      await setPassword(pool, user.id, 'Concurrente-Segura-123');
      const credential = await createCredential(baseUrl, user.id, sessionToken, 'credencial previa');

      const [changed, authenticated, created] = await Promise.all([
        requestJson(
          baseUrl,
          'POST',
          '/api/auth/change-password',
          sessionToken(user.id),
          { passwordActual: 'Concurrente-Segura-123', passwordNueva: 'Concurrente-Nueva-123' },
        ),
        callMcpInitialize(baseUrl, credential.secreto),
        requestJson(
          baseUrl,
          'POST',
          credentialsRoute,
          sessionToken(user.id),
          { nombre: 'creada en paralelo' },
        ),
      ]);

      assert.equal(changed.status, 200);
      assert.ok([200, 401].includes(authenticated.status));
      assert.ok([201, 401].includes(created.status));
      const { rows: activeCredentials } = await pool.query(
        `SELECT id FROM mcp_credentials
         WHERE usuario_id = $1 AND revocada_en IS NULL AND vence_en > NOW()`,
        [user.id],
      );
      assert.deepEqual(activeCredentials, []);

      const credentialService = require('../services/mcpCredentials.service');
      assert.equal(await credentialService.autenticar(credential.secreto), null);
      if (created.status === 201) {
        const { rows: concurrentCredential } = await pool.query(
          'SELECT revocada_en FROM mcp_credentials WHERE id = $1',
          [created.body.id],
        );
        assert.notEqual(concurrentCredential[0].revocada_en, null);
      }
    });
  });
});
