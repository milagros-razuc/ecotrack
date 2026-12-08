const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  withMcpApi,
  createUser,
  requestJson,
} = require('./mcp-test-support');

const credentialsRoute = '/api/me/mcp-credentials';

test('credenciales MCP personales respetan propiedad, límites, vencimiento y revocación', async (context) => {
  await withMcpApi(async ({ pool, baseUrl, sessionToken }) => {
    await context.test('el secreto se revela una vez y solo se conserva su hash', async () => {
      const user = await createUser(pool);
      const token = sessionToken(user.id);
      const created = await requestJson(baseUrl, 'POST', credentialsRoute, token, {
        nombre: 'Claude personal',
      });

      assert.equal(created.status, 201);
      assert.equal(typeof created.body.secreto, 'string');
      assert.equal(created.body.prefijo, created.body.secreto.slice(0, 12));

      const { rows: stored } = await pool.query(
        `SELECT c.secreto_hash, c.prefijo,
                EXTRACT(EPOCH FROM (c.vence_en - c.creado_en)) / 86400 AS dias,
                c.usuario_id, c.cliente_id
         FROM mcp_credentials c
         WHERE c.id = $1`,
        [created.body.id],
      );
      assert.equal(stored[0].secreto_hash, crypto.createHash('sha256').update(created.body.secreto).digest('hex'));
      assert.notEqual(stored[0].secreto_hash, created.body.secreto);
      assert.equal(stored[0].prefijo, created.body.prefijo);
      assert.equal(Number(stored[0].dias), 90);
      assert.equal(stored[0].usuario_id, user.id);
      assert.equal(stored[0].cliente_id, user.cliente_id);

      const listed = await requestJson(baseUrl, 'GET', credentialsRoute, token);
      assert.equal(listed.status, 200);
      assert.equal(listed.body.length, 1);
      assert.equal(Object.prototype.hasOwnProperty.call(listed.body[0], 'secreto'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(listed.body[0], 'secreto_hash'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(listed.body[0], 'hash'), false);
    });

    await context.test('no permite más de dos credenciales activas aun con solicitudes simultáneas', async () => {
      const user = await createUser(pool);
      const token = sessionToken(user.id);
      const attempts = await Promise.all([1, 2, 3].map(() => (
        requestJson(baseUrl, 'POST', credentialsRoute, token, { nombre: 'concurrente' })
      )));

      assert.deepEqual(attempts.map((result) => result.status).sort(), [201, 201, 409]);
      const { rows: active } = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM mcp_credentials
         WHERE usuario_id = $1 AND revocada_en IS NULL AND vence_en > NOW()`,
        [user.id],
      );
      assert.equal(active[0].count, 2);
    });

    await context.test('solo el dueño puede listar o revocar y la revocación invalida el secreto', async () => {
      const owner = await createUser(pool);
      const other = await createUser(pool);
      const ownerToken = sessionToken(owner.id);
      const otherToken = sessionToken(other.id);
      const created = await requestJson(baseUrl, 'POST', credentialsRoute, ownerToken, {
        nombre: 'revocable',
      });
      assert.equal(created.status, 201);

      const otherList = await requestJson(baseUrl, 'GET', credentialsRoute, otherToken);
      assert.equal(otherList.status, 200);
      assert.deepEqual(otherList.body, []);
      const otherRevocation = await requestJson(
        baseUrl,
        'DELETE',
        `${credentialsRoute}/${created.body.id}`,
        otherToken,
      );
      assert.equal(otherRevocation.status, 404);

      const credentialService = require('../services/mcpCredentials.service');
      assert.equal((await credentialService.autenticar(created.body.secreto)).usuario_id, owner.id);

      const revoked = await requestJson(
        baseUrl,
        'DELETE',
        `${credentialsRoute}/${created.body.id}`,
        ownerToken,
      );
      assert.equal(revoked.status, 204);
      assert.equal(await credentialService.autenticar(created.body.secreto), null);
    });

    await context.test('creación y revocación se auditan sin registrar el secreto', async () => {
      const user = await createUser(pool);
      const token = sessionToken(user.id);
      const created = await requestJson(baseUrl, 'POST', credentialsRoute, token, {
        nombre: 'auditable',
      });
      assert.equal(created.status, 201);

      const { rows: creationAudit } = await pool.query(
        `SELECT cliente_id, usuario_id, accion, entidad, entidad_id, detalle
         FROM auditoria
         WHERE entidad = 'credencial_mcp' AND entidad_id = $1
           AND accion = 'crear_credencial_mcp'`,
        [String(created.body.id)],
      );
      assert.equal(creationAudit.length, 1);
      assert.equal(creationAudit[0].cliente_id, user.cliente_id);
      assert.equal(creationAudit[0].usuario_id, user.id);
      assert.equal(creationAudit[0].detalle, 'Credencial MCP creada');
      assert.equal(JSON.stringify(creationAudit[0]).includes(created.body.secreto), false);

      const revoked = await requestJson(
        baseUrl,
        'DELETE',
        `${credentialsRoute}/${created.body.id}`,
        token,
      );
      assert.equal(revoked.status, 204);

      const { rows: revocationAudit } = await pool.query(
        `SELECT cliente_id, usuario_id, accion, entidad, entidad_id, detalle
         FROM auditoria
         WHERE entidad = 'credencial_mcp' AND entidad_id = $1
           AND accion = 'revocar_credencial_mcp'`,
        [String(created.body.id)],
      );
      assert.equal(revocationAudit.length, 1);
      assert.equal(revocationAudit[0].cliente_id, user.cliente_id);
      assert.equal(revocationAudit[0].usuario_id, user.id);
      assert.equal(revocationAudit[0].detalle, 'Credencial MCP revocada');
      assert.equal(JSON.stringify(revocationAudit[0]).includes(created.body.secreto), false);
    });

    await context.test('si falla la auditoría de creación o revocación, la mutación hace rollback', async () => {
      const user = await createUser(pool);
      const token = sessionToken(user.id);
      const auditoriaService = require('../services/auditoria.service');
      const registrarOriginal = auditoriaService.registrarEnTransaccion;
      try {
        auditoriaService.registrarEnTransaccion = async () => {
          throw new Error('fallo de auditoría simulado');
        };

        const rejectedCreation = await requestJson(baseUrl, 'POST', credentialsRoute, token, {
          nombre: 'no debe persistir',
        });
        assert.equal(rejectedCreation.status, 500);
        assert.equal(Object.prototype.hasOwnProperty.call(rejectedCreation.body, 'secreto'), false);
        const { rows: credentialsAfterFailure } = await pool.query(
          'SELECT id FROM mcp_credentials WHERE usuario_id = $1',
          [user.id],
        );
        assert.deepEqual(credentialsAfterFailure, []);
        const { rows: creationAuditAfterFailure } = await pool.query(
          `SELECT id FROM auditoria
           WHERE usuario_id = $1 AND accion = 'crear_credencial_mcp'`,
          [user.id],
        );
        assert.deepEqual(creationAuditAfterFailure, []);

        auditoriaService.registrarEnTransaccion = registrarOriginal;
        const created = await requestJson(baseUrl, 'POST', credentialsRoute, token, {
          nombre: 'revocación fallida',
        });
        assert.equal(created.status, 201);

        auditoriaService.registrarEnTransaccion = async () => {
          throw new Error('fallo de auditoría simulado');
        };
        const rejectedRevocation = await requestJson(
          baseUrl,
          'DELETE',
          `${credentialsRoute}/${created.body.id}`,
          token,
        );
        assert.equal(rejectedRevocation.status, 500);
        assert.equal(Object.prototype.hasOwnProperty.call(rejectedRevocation.body, 'secreto'), false);
        const { rows: credentialAfterFailedRevocation } = await pool.query(
          'SELECT revocada_en FROM mcp_credentials WHERE id = $1 AND usuario_id = $2',
          [created.body.id, user.id],
        );
        assert.equal(credentialAfterFailedRevocation.length, 1);
        assert.equal(credentialAfterFailedRevocation[0].revocada_en, null);
        const { rows: revocationAuditAfterFailure } = await pool.query(
          `SELECT id FROM auditoria
           WHERE usuario_id = $1 AND entidad_id = $2
             AND accion = 'revocar_credencial_mcp'`,
          [user.id, String(created.body.id)],
        );
        assert.deepEqual(revocationAuditAfterFailure, []);
      } finally {
        auditoriaService.registrarEnTransaccion = registrarOriginal;
      }
    });

    await context.test('rechaza credenciales vencidas y platform_admin no puede gestionarlas', async () => {
      const user = await createUser(pool);
      const created = await requestJson(baseUrl, 'POST', credentialsRoute, sessionToken(user.id), {
        nombre: 'expirada',
      });
      assert.equal(created.status, 201);

      await pool.query(
        'UPDATE mcp_credentials SET vence_en = NOW() - INTERVAL \'1 second\' WHERE id = $1',
        [created.body.id],
      );
      const credentialService = require('../services/mcpCredentials.service');
      assert.equal(await credentialService.autenticar(created.body.secreto), null);

      const platformAdmin = await createUser(pool, 'platform_admin');
      const rejected = await requestJson(
        baseUrl,
        'POST',
        credentialsRoute,
        sessionToken(platformAdmin.id),
        { nombre: 'no permitido' },
      );
      assert.equal(rejected.status, 403);
    });

    await context.test('rechaza campos no declarados en la creación', async () => {
      const user = await createUser(pool);
      const rejected = await requestJson(baseUrl, 'POST', credentialsRoute, sessionToken(user.id), {
        nombre: 'inválida',
        cliente_id: user.cliente_id,
      });
      assert.equal(rejected.status, 400);
    });

    await context.test('DELETE con IDs inválidos y límites INTEGER responde 404', async () => {
      const user = await createUser(pool);
      for (const id of [
        '0',
        '-1',
        'abc',
        '007',
        '2147483647',
        '2147483648',
        '99999999999999999999',
      ]) {
        const response = await requestJson(
          baseUrl,
          'DELETE',
          `${credentialsRoute}/${id}`,
          sessionToken(user.id),
        );
        assert.equal(response.status, 404);
        assert.deepEqual(response.body, { error: 'Credencial no encontrada' });
      }
    });
  });
});
