const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const test = require('node:test');
const {
  createRealtimeFixture,
  TEST_JWT_SECRET,
} = require('./realtime.test-support');

let fixture;
let baseUrl;
let platformUser;
let platformToken;
let clientAdminToken;
const releaseIds = [];

test.before(async () => {
  fixture = await createRealtimeFixture();
  platformUser = fixture.seed.users.a;
  baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  await fixture.pool.query(
    'UPDATE usuarios SET rol = $1 WHERE id = $2',
    ['platform_admin', platformUser.id],
  );
  platformToken = jwt.sign({
    sub: platformUser.id,
    username: platformUser.username,
    rol: 'platform_admin',
    clienteId: platformUser.cliente_id,
    tv: platformUser.token_version,
  }, TEST_JWT_SECRET);
  clientAdminToken = fixture.signToken(fixture.seed.users.b);
});

test.after(async () => {
  if (!fixture) return;
  try {
    for (const releaseId of releaseIds) {
      await fixture.pool.query(
        `DELETE FROM auditoria
         WHERE entidad = 'firmware_release' AND entidad_id = $1`,
        [String(releaseId)],
      );
      await fixture.pool.query(
        'DELETE FROM firmware_release WHERE id = $1',
        [releaseId],
      );
    }
  } finally {
    await fixture.close();
  }
});

async function createInactiveRelease(version) {
  const { rows } = await fixture.pool.query(
    `INSERT INTO firmware_release
       (version, sha256, size_bytes, file_path, created_by, active)
     VALUES ($1, $2, 1, $3, $4, false)
     RETURNING id`,
    [version, 'a'.repeat(64), `${version}.bin`, platformUser.id],
  );
  releaseIds.push(rows[0].id);
  return rows[0].id;
}

function releaseRoute(version) {
  return `/api/plataforma/firmware/releases/${encodeURIComponent(version)}`;
}

async function patchActive(baseUrl, route, token, active) {
  return fetch(`${baseUrl}${route}`, {
    method: 'PATCH',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ active }),
  });
}

test('reactivar un release vuelve a incluirlo en el catálogo de admins de cliente', async () => {
  const version = `8.4.${Date.now()}`;
  await createInactiveRelease(version);

  const before = await fetch(`${baseUrl}/api/firmware/releases`, {
    headers: { Authorization: clientAdminToken },
  });
  assert.equal(before.status, 200);
  assert.equal(
    (await before.json()).some((release) => release.version === version),
    false,
  );

  const reactivated = await patchActive(
    baseUrl,
    releaseRoute(version),
    platformToken,
    true,
  );
  assert.equal(reactivated.status, 200);
  assert.deepEqual(await reactivated.json(), { version, active: true });

  const after = await fetch(`${baseUrl}/api/firmware/releases`, {
    headers: { Authorization: clientAdminToken },
  });
  assert.equal(after.status, 200);
  assert.equal(
    (await after.json()).some((release) => release.version === version),
    true,
  );
  const state = await fixture.pool.query(
    'SELECT active FROM firmware_release WHERE version = $1',
    [version],
  );
  assert.equal(state.rows[0].active, true);
});

test('repetir active true y active false responde 200 sin duplicar auditoría ni cambiar estado', async () => {
  const version = `8.5.${Date.now()}`;
  const releaseId = await createInactiveRelease(version);
  await fixture.pool.query(
    'UPDATE firmware_release SET active = true WHERE id = $1',
    [releaseId],
  );

  const expectedActions = [];
  let currentActive = true;
  for (const active of [true, true, false, false, true, true]) {
    const response = await patchActive(
      baseUrl,
      releaseRoute(version),
      platformToken,
      active,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { version, active });

    if (active !== currentActive) {
      expectedActions.push(active
        ? 'reactivar_firmware_release'
        : 'desactivar_firmware_release');
      currentActive = active;
    }

    const state = await fixture.pool.query(
      'SELECT active FROM firmware_release WHERE id = $1',
      [releaseId],
    );
    assert.equal(state.rows[0].active, active);

    const audit = await fixture.pool.query(
      `SELECT accion
       FROM auditoria
       WHERE entidad = 'firmware_release' AND entidad_id = $1
         AND usuario_id = $2
       ORDER BY id`,
      [String(releaseId), platformUser.id],
    );
    assert.deepEqual(audit.rows.map((row) => row.accion), expectedActions);
  }
});
