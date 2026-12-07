const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const jwt = require('jsonwebtoken');
const { createRealtimeFixture } = require('./realtime.test-support');

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL es obligatorio para ejecutar tenant-admin-authorization.integration.test.js');
}

let fixture;
let baseUrl;
let migrationSql;
let legacyAlertId;

test.before(async () => {
  fixture = await createRealtimeFixture();
  baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  migrationSql = fs.readFileSync(
    path.resolve(__dirname, '../../migrations/029_alert_recovered_at.sql'),
    'utf8',
  );
  legacyAlertId = await crearAlerta(fixture.seed.devices.a, fixture.seed.clients.a.id);
  await fixture.pool.query(migrationSql);
});

test.after(async () => {
  if (fixture) await fixture.close();
});

function tokenFor(user, rol = 'comun') {
  return jwt.sign({
    sub: user.id,
    username: user.username,
    rol,
    clienteId: user.cliente_id,
    tv: user.token_version,
  }, process.env.JWT_SECRET);
}

test('US1/US4: migration 029 es repetible, permite comentario y no inventa recuperación', async () => {
  await fixture.pool.query(migrationSql);

  const { rows: [column] } = await fixture.pool.query(
    `SELECT is_nullable
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'alertas'
       AND column_name = 'recuperada_en'`,
  );
  const { rows: [constraint] } = await fixture.pool.query(
    `SELECT pg_get_constraintdef(oid) AS definition
     FROM pg_constraint
     WHERE conname = 'chk_alerta_acciones_accion'`,
  );
  const { rows: [legacyAlert] } = await fixture.pool.query(
    'SELECT recuperada_en FROM alertas WHERE id = $1',
    [legacyAlertId],
  );

  assert.equal(column.is_nullable, 'YES');
  assert.match(constraint.definition, /agregar_comentario/);
  assert.equal(legacyAlert.recuperada_en, null);
});

async function crearUsuarioComun(clienteId) {
  const username = `common-auth-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const { rows: [user] } = await fixture.pool.query(
    `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
     VALUES ($1, 'fixture-password-hash', 'Common User', 'comun', $2, 1)
     RETURNING id, username, cliente_id, token_version`,
    [username, clienteId],
  );
  return user;
}

async function crearAlerta(deviceCode, clientId) {
  const { rows: [alerta] } = await fixture.pool.query(
    `INSERT INTO alertas
      (dispositivo_codigo, variable, valor, umbral_min, umbral_max, estado, cliente_id)
     VALUES ($1, 'temperatura', 25, 0, 20, 'pendiente', $2)
     RETURNING id`,
    [deviceCode, clientId],
  );
  return alerta.id;
}

test('US1: common recibe 403 en rutas administrativas y conserva lecturas de configuración', async () => {
  const user = await crearUsuarioComun(fixture.seed.clients.a.id);
  const authorization = tokenFor(user);
  const options = { headers: { Authorization: authorization } };

  try {
    for (const [method, path] of [
      ['GET', '/api/usuarios'],
      ['GET', '/api/api-keys'],
      ['GET', '/api/auditoria'],
      ['POST', '/api/dispositivos'],
      ['DELETE', `/api/dispositivos/${encodeURIComponent(fixture.seed.devices.a)}`],
      ['POST', '/api/umbrales'],
      ['GET', `/api/dispositivos/${encodeURIComponent(fixture.seed.devices.a)}/ota`],
      ['PATCH', `/api/dispositivos/${encodeURIComponent(fixture.seed.devices.a)}/shadow/measurement_interval`],
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        ...options,
        method,
        ...(['POST', 'PATCH'].includes(method) ? {
          headers: { ...options.headers, 'Content-Type': 'application/json' },
          body: '{}',
        } : {}),
      });
      assert.equal(response.status, 403, `${method} ${path} debe rechazar common`);
    }

    const devices = await fetch(`${baseUrl}/api/dispositivos`, options);
    const thresholds = await fetch(
      `${baseUrl}/api/umbrales?dispositivo=${encodeURIComponent(fixture.seed.devices.a)}`,
      options,
    );
    assert.equal(devices.status, 200);
    assert.equal(thresholds.status, 200);
  } finally {
    await fixture.pool.query('DELETE FROM usuarios WHERE id = $1', [user.id]);
  }
});

test('US1: common comenta una alerta propia sin modificar estado y recibe su acción persistida', async () => {
  const user = await crearUsuarioComun(fixture.seed.clients.a.id);
  const alertaId = await crearAlerta(fixture.seed.devices.a, fixture.seed.clients.a.id);

  try {
    const response = await fetch(`${baseUrl}/api/alertas/${alertaId}/comentarios`, {
      method: 'POST',
      headers: {
        Authorization: tokenFor(user),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ comentario: 'Revisaré el sensor mañana' }),
    });

    assert.equal(response.status, 201);
    const action = await response.json();
    assert.equal(action.accion, 'agregar_comentario');
    assert.equal(action.detalle, 'Revisaré el sensor mañana');

    const { rows: [alerta] } = await fixture.pool.query(
      'SELECT estado, comentario FROM alertas WHERE id = $1',
      [alertaId],
    );
    assert.equal(alerta.estado, 'pendiente');
    assert.equal(alerta.comentario, null);

    const statePayload = await fetch(`${baseUrl}/api/alertas/${alertaId}/comentarios`, {
      method: 'POST',
      headers: {
        Authorization: tokenFor(user),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ comentario: 'No debe cambiar estado', estado: 'atendida' }),
    });
    assert.equal(statePayload.status, 400);

    const { rows: [persisted] } = await fixture.pool.query(
      `SELECT accion, usuario_id, usuario_username, detalle
       FROM alerta_acciones
       WHERE alerta_id = $1 AND cliente_id = $2 AND accion = 'agregar_comentario'`,
      [alertaId, fixture.seed.clients.a.id],
    );
    assert.equal(persisted.usuario_id, user.id);
    assert.equal(persisted.usuario_username, user.username);
    assert.equal(persisted.detalle, 'Revisaré el sensor mañana');

    const historyResponse = await fetch(`${baseUrl}/api/alertas/${alertaId}/historial`, {
      headers: { Authorization: tokenFor(user) },
    });
    assert.equal(historyResponse.status, 200);
    const history = await historyResponse.json();
    assert.ok(history.data.some((item) => item.accion === 'agregar_comentario'));
  } finally {
    await fixture.pool.query('DELETE FROM alertas WHERE id = $1', [alertaId]);
    await fixture.pool.query('DELETE FROM usuarios WHERE id = $1', [user.id]);
  }
});

test('US1: admin también puede comentar sin cambiar el estado', async () => {
  const alertaId = await crearAlerta(fixture.seed.devices.a, fixture.seed.clients.a.id);

  try {
    const response = await fetch(`${baseUrl}/api/alertas/${alertaId}/comentarios`, {
      method: 'POST',
      headers: {
        Authorization: fixture.signToken(fixture.seed.users.a),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ comentario: 'Comentario administrativo' }),
    });
    assert.equal(response.status, 201);

    const { rows: [alerta] } = await fixture.pool.query(
      'SELECT estado FROM alertas WHERE id = $1',
      [alertaId],
    );
    assert.equal(alerta.estado, 'pendiente');
  } finally {
    await fixture.pool.query('DELETE FROM alertas WHERE id = $1', [alertaId]);
  }
});

test('US1: common no comenta alertas de otro cliente y no cambia su estado', async () => {
  const foreignUser = await crearUsuarioComun(fixture.seed.clients.b.id);
  const ownUser = await crearUsuarioComun(fixture.seed.clients.a.id);
  const alertaId = await crearAlerta(fixture.seed.devices.a, fixture.seed.clients.a.id);

  try {
    const commentResponse = await fetch(`${baseUrl}/api/alertas/${alertaId}/comentarios`, {
      method: 'POST',
      headers: {
        Authorization: tokenFor(foreignUser),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ comentario: 'Comentario ajeno' }),
    });
    assert.equal(commentResponse.status, 404);

    const stateResponse = await fetch(`${baseUrl}/api/alertas/${alertaId}`, {
      method: 'PATCH',
      headers: {
        Authorization: tokenFor(ownUser),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ estado: 'atendida', comentario: 'Intento de cambio' }),
    });
    assert.equal(stateResponse.status, 403);

    const { rows: [alerta] } = await fixture.pool.query(
      `SELECT a.estado,
              (SELECT COUNT(*)::int FROM alerta_acciones aa
               WHERE aa.alerta_id = a.id AND aa.accion = 'agregar_comentario') AS comentarios
       FROM alertas a WHERE a.id = $1`,
      [alertaId],
    );
    assert.equal(alerta.estado, 'pendiente');
    assert.equal(alerta.comentarios, 0);
  } finally {
    await fixture.pool.query('DELETE FROM alertas WHERE id = $1', [alertaId]);
    await fixture.pool.query('DELETE FROM usuarios WHERE id = ANY($1::int[])', [
      [foreignUser.id, ownUser.id],
    ]);
  }
});
