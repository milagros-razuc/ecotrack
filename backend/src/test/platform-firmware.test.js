const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const express = require('express');
const requirePlatformAdmin = require('../middleware/platformAdmin');
const createPlatformFirmwareRouter = require('../routes/platform-firmware');
const {
  PlatformFirmwareError,
  createPlatformFirmwareService,
} = require('../services/platformFirmware.service');

class FakeDatabase {
  constructor({ releases = [], devices = [], failInsert = false } = {}) {
    this.releases = new Map(releases.map((release) => [release.version, { ...release }]));
    this.devices = devices;
    this.failInsert = failInsert;
    this.events = [];
    this.audits = [];
    this.nextId = 1;
    this.snapshot = null;
  }

  async connect() {
    return {
      query: async (sql, params = []) => this.query(sql, params),
      release: () => this.events.push({ type: 'release-client' }),
    };
  }

  async query(sql, params = []) {
    const statement = sql.replace(/\s+/g, ' ').trim();
    this.events.push({ type: 'query', statement });
    if (statement === 'BEGIN') {
      this.snapshot = {
        releases: new Map([...this.releases].map(([key, value]) => [key, { ...value }])),
        audits: [...this.audits],
      };
      return { rows: [], rowCount: 0 };
    }
    if (statement === 'COMMIT') {
      this.snapshot = null;
      return { rows: [], rowCount: 0 };
    }
    if (statement === 'ROLLBACK') {
      if (this.snapshot) {
        this.releases = this.snapshot.releases;
        this.audits = this.snapshot.audits;
        this.snapshot = null;
      }
      return { rows: [], rowCount: 0 };
    }
    if (statement.startsWith('SELECT id FROM firmware_release WHERE version')) {
      const release = this.releases.get(params[0]);
      return { rows: release ? [{ id: release.id }] : [], rowCount: release ? 1 : 0 };
    }
    if (statement.startsWith('INSERT INTO firmware_release')) {
      if (this.failInsert) throw new Error('simulated insert failure');
      const [version, sha256, size_bytes, file_path, notes, created_by] = params;
      const release = {
        id: this.nextId++,
        version,
        sha256,
        size_bytes,
        file_path,
        notes,
        created_by,
        created_by_username: 'platform-fixture',
        active: true,
        created_at: new Date().toISOString(),
      };
      this.releases.set(version, release);
      return { rows: [release], rowCount: 1 };
    }
    if (statement.startsWith('SELECT id, version, size_bytes, active FROM firmware_release')) {
      const release = this.releases.get(params[0]);
      return { rows: release ? [{ ...release }] : [], rowCount: release ? 1 : 0 };
    }
    if (statement.startsWith('SELECT d.codigo, d.firmware_version, o.*')) {
      const rows = this.devices.filter((device) => device.releaseId === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('UPDATE firmware_release SET active')) {
      const release = [...this.releases.values()].find((item) => item.id === params[0]);
      release.active = params[1];
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith('SELECT fr.version, fr.size_bytes')) {
      const rows = [...this.releases.values()].map((release) => ({
        ...release,
        created_by_username: release.created_by_username || 'platform-fixture',
      }));
      return { rows, rowCount: rows.length };
    }
    throw new Error(`Unexpected SQL in fixture: ${statement}`);
  }
}

async function makeService(options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ecotrack-platform-firmware-'));
  const database = options.database || new FakeDatabase();
  const audits = [];
  const audit = {
    async registrarEnTransaccion(_client, entry) {
      audits.push(entry);
      database.audits.push(entry);
    },
  };
  const derivedStates = [];
  const otaService = options.otaService || {
    deriveOtaState({ ota }) {
      derivedStates.push(ota.derivedState);
      return ota.derivedState;
    },
  };
  const service = createPlatformFirmwareService({
    database,
    firmwareDir: 'firmware',
    repositoryRoot: root,
    audit,
    otaService,
  });
  return {
    root,
    database,
    service,
    audits,
    derivedStates,
    async close() {
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

function firmwareBytes(size = 128, firstByte = 0xE9) {
  const buffer = Buffer.alloc(size, 0x5A);
  if (size > 0) buffer[0] = firstByte;
  return buffer;
}

async function withServer(service, callback, limiter) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const role = req.headers['x-test-role'];
    if (role) {
      req.usuario = {
        sub: 47,
        username: 'platform-fixture',
        clienteId: 9,
        rol: role,
      };
    }
    next();
  });
  app.use(
    '/api/plataforma/firmware/releases',
    requirePlatformAdmin,
    createPlatformFirmwareRouter({ service, uploadLimiter: limiter }),
  );
  app.use((error, _req, res, _next) => {
    res.status(500).json({ error: 'Error interno del servidor' });
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function upload(baseUrl, {
  role = 'platform_admin',
  version = '2.0.0',
  notes,
  body = firmwareBytes(),
  headers = {},
} = {}) {
  const query = new URLSearchParams({ version });
  if (notes !== undefined) query.set('notas', notes);
  return fetch(`${baseUrl}/api/plataforma/firmware/releases?${query}`, {
    method: 'POST',
    headers: {
      'x-test-role': role,
      'Content-Type': 'application/octet-stream',
      ...headers,
    },
    body,
  });
}

function requestChunked(baseUrl, { role = 'platform_admin', version, chunks }) {
  const url = new URL(`/api/plataforma/firmware/releases?version=${version}`, baseUrl);
  return new Promise((resolve, reject) => {
    const request = http.request(url, {
      method: 'POST',
      headers: {
        'x-test-role': role,
        'Content-Type': 'application/octet-stream',
        'Transfer-Encoding': 'chunked',
      },
    }, (response) => {
      const parts = [];
      response.on('data', (part) => parts.push(part));
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(parts).toString('utf8'),
      }));
    });
    request.on('error', reject);
    for (const chunk of chunks) request.write(chunk);
    request.end();
  });
}

const user = { sub: 47, username: 'platform-fixture', clienteId: 9 };

test('platform firmware endpoints return 401 without a session', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plataforma/firmware/releases`);
      assert.equal(response.status, 401);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware endpoints reject tenant admins with 403', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plataforma/firmware/releases`, {
        headers: { 'x-test-role': 'admin' },
      });
      assert.equal(response.status, 403);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware endpoints reject common users with 403', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plataforma/firmware/releases`, {
        headers: { 'x-test-role': 'comun' },
      });
      assert.equal(response.status, 403);
    });
  } finally {
    await fixture.close();
  }
});

test('octet-stream publication passes global express.json and creates a release', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, {
        version: '2.0.0',
        body: firmwareBytes(256 * 1024),
      });
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.equal(body.version, '2.0.0');
      assert.equal(body.sizeBytes, 256 * 1024);
      assert.equal(body.active, true);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware publication rejects a non-octet-stream request', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, {
        headers: { 'Content-Type': 'text/plain' },
      });
      assert.equal(response.status, 400);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware publication rejects invalid SemVer', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, { version: '..\\outside' });
      assert.equal(response.status, 400);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware publication rejects notes longer than 500 characters', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, { notes: 'n'.repeat(501) });
      assert.equal(response.status, 400);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware publication rejects an invalid ESP32 magic byte', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, { body: firmwareBytes(128, 0) });
      assert.equal(response.status, 400);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware publication rejects an empty body', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, { body: Buffer.alloc(0) });
      assert.equal(response.status, 400);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware upload counts chunked bytes and returns 413 above the cap', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const chunk = firmwareBytes(65536);
      const response = await requestChunked(baseUrl, {
        version: '2.0.1',
        chunks: [chunk, ...Array.from({ length: 29 }, () => Buffer.alloc(65536, 0x5A)), Buffer.alloc(1)],
      });
      assert.equal(response.status, 413);
      assert.equal(response.headers['content-type'].includes('application/json'), true);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware upload does not trust a stream Content-Length header', async () => {
  const fixture = await makeService();
  const body = [firmwareBytes(1), Buffer.alloc(1966080, 0x5A)];
  const stream = Readable.from(body);
  stream.headers = { 'content-length': '1' };
  try {
    await assert.rejects(
      fixture.service.publishFromStream({
        stream,
        version: '2.0.2',
        notes: null,
        usuario: user,
      }),
      (error) => error instanceof PlatformFirmwareError && error.status === 413,
    );
    assert.equal(fixture.database.events.some((event) => event.statement?.includes('content-length')), false);
  } finally {
    await fixture.close();
  }
});

test('platform firmware publication returns 409 for a duplicate version', async () => {
  const fixture = await makeService({
    database: new FakeDatabase({
      releases: [{ id: 5, version: '2.0.0', active: true, size_bytes: 5 }],
    }),
  });
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await upload(baseUrl, { version: '2.0.0' });
      assert.equal(response.status, 409);
    });
  } finally {
    await fixture.close();
  }
});

test('platform firmware SHA-256 is calculated from the uploaded bytes and abbreviated in response', async () => {
  const fixture = await makeService();
  const bytes = firmwareBytes();
  const expectedHash = crypto.createHash('sha256').update(bytes).digest('hex');
  try {
    const result = await fixture.service.publishFromStream({
      stream: Readable.from([bytes]),
      version: '2.0.3',
      usuario: user,
    });
    const stored = fixture.database.releases.get('2.0.3');
    assert.equal(stored.sha256, expectedHash);
    assert.equal(result.sha256, expectedHash.slice(0, 12));
    assert.equal(result.sha256.length, 12);
  } finally {
    await fixture.close();
  }
});

test('platform firmware file path is derived from the validated version', async () => {
  const fixture = await makeService();
  try {
    const result = await fixture.service.publishFromStream({
      stream: Readable.from([firmwareBytes()]),
      version: '2.0.4',
      usuario: user,
    });
    const saved = await fs.readFile(path.join(fixture.root, 'firmware', '2.0.4.bin'));
    assert.equal(result.version, '2.0.4');
    assert.equal(saved.equals(firmwareBytes()), true);
    assert.equal(fixture.database.releases.get('2.0.4').file_path, '2.0.4.bin');
    assert.deepEqual(await fs.readdir(path.join(fixture.root, 'firmware')), ['2.0.4.bin']);
  } finally {
    await fixture.close();
  }
});

test('platform firmware version validation prevents path traversal', async () => {
  const fixture = await makeService();
  try {
    await assert.rejects(
      fixture.service.publishFromStream({
        stream: Readable.from([firmwareBytes()]),
        version: '..\\outside',
        usuario: user,
      }),
      (error) => error instanceof PlatformFirmwareError && error.status === 400,
    );
    await assert.rejects(fs.stat(path.join(fixture.root, 'outside.bin')), { code: 'ENOENT' });
  } finally {
    await fixture.close();
  }
});

test('platform firmware destination is opened exclusively and is never overwritten', async () => {
  const fixture = await makeService();
  const destination = path.join(fixture.root, 'firmware', '2.0.5.bin');
  try {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, 'existing');
    await assert.rejects(
      fixture.service.publishFromStream({
        stream: Readable.from([firmwareBytes()]),
        version: '2.0.5',
        usuario: user,
      }),
      (error) => error instanceof PlatformFirmwareError && error.status === 409,
    );
    assert.equal(await fs.readFile(destination, 'utf8'), 'existing');
  } finally {
    await fixture.close();
  }
});

test('platform firmware file is removed when the database insert fails', async () => {
  const database = new FakeDatabase({ failInsert: true });
  const fixture = await makeService({ database });
  const destination = path.join(fixture.root, 'firmware', '2.0.6.bin');
  try {
    await assert.rejects(
      fixture.service.publishFromStream({
        stream: Readable.from([firmwareBytes()]),
        version: '2.0.6',
        usuario: user,
      }),
      /simulated insert failure/,
    );
    await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
    assert.deepEqual(await fs.readdir(path.dirname(destination)), []);
    assert.equal(database.events.some((event) => event.statement === 'ROLLBACK'), true);
  } finally {
    await fixture.close();
  }
});

test('platform firmware audit contains action version size and author but no bytes or full hash', async () => {
  const fixture = await makeService();
  const bytes = firmwareBytes();
  const fullHash = crypto.createHash('sha256').update(bytes).digest('hex');
  try {
    await fixture.service.publishFromStream({
      stream: Readable.from([bytes]),
      version: '2.0.7',
      usuario: user,
    });
    const audit = fixture.audits[0];
    assert.equal(audit.accion, 'publicar_firmware_release');
    assert.match(audit.detalle, /2\.0\.7/);
    assert.ok(audit.detalle.includes(String(bytes.length)));
    assert.ok(audit.detalle.includes(user.username));
    assert.doesNotMatch(audit.detalle, /[0-9a-f]{64}/);
    assert.ok(!audit.detalle.includes(bytes.toString('hex')));
    assert.ok(!audit.detalle.includes(fullHash));
  } finally {
    await fixture.close();
  }
});

test('platform firmware upload limiter counts invalid attempts per platform user', async () => {
  const fixture = await makeService();
  const limiter = createPlatformFirmwareRouter.createUploadLimiter({
    max: 1,
    windowMs: 60_000,
  });
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const first = await upload(baseUrl, { headers: { 'Content-Type': 'text/plain' } });
      const second = await upload(baseUrl, { headers: { 'Content-Type': 'text/plain' } });
      assert.equal(first.status, 400);
      assert.equal(second.status, 429);
    }, limiter);
  } finally {
    await fixture.close();
  }
});

test('platform firmware list includes active and inactive releases in numeric SemVer order', async () => {
  const fixture = await makeService({
    database: new FakeDatabase({
      releases: [
        { id: 1, version: '1.2.9', size_bytes: 2, sha256: 'a'.repeat(64), active: true },
        { id: 2, version: '1.2.10', size_bytes: 3, sha256: 'b'.repeat(64), active: false },
      ],
    }),
  });
  try {
    const releases = await fixture.service.listar();
    assert.deepEqual(releases.map((release) => [release.version, release.active]), [
      ['1.2.10', false],
      ['1.2.9', true],
    ]);
    assert.equal(releases[0].sha256.length, 12);
  } finally {
    await fixture.close();
  }
});

test('release deactivation counts distinct derived in-progress device states in one transaction', async () => {
  const database = new FakeDatabase({
    releases: [{ id: 11, version: '3.0.0', active: true, size_bytes: 64 }],
    devices: [
      { releaseId: 11, codigo: 'OTA-A', firmware_version: '1.2.0', derivedState: 'pendiente' },
      { releaseId: 11, codigo: 'OTA-A', firmware_version: '1.2.0', derivedState: 'descargando' },
      { releaseId: 11, codigo: 'OTA-B', firmware_version: '1.2.0', derivedState: 'descargando' },
      { releaseId: 11, codigo: 'OTA-C', firmware_version: '1.2.0', derivedState: 'sin_respuesta' },
      { releaseId: 11, codigo: 'OTA-D', firmware_version: '1.2.0', derivedState: 'aplicada' },
    ],
  });
  const fixture = await makeService({ database });
  try {
    await assert.rejects(
      fixture.service.actualizarEstado({ version: '3.0.0', active: false, usuario: user }),
      (error) => error instanceof PlatformFirmwareError
        && error.status === 409
        && error.details.dispositivosAfectados === 3,
    );
    const statements = database.events
      .filter((event) => event.type === 'query')
      .map((event) => event.statement);
    const beginIndex = statements.indexOf('BEGIN');
    const lockIndex = statements.findIndex((statement) => statement.includes('FOR UPDATE'));
    const countIndex = statements.findIndex((statement) => statement.startsWith('SELECT d.codigo'));
    const rollbackIndex = statements.indexOf('ROLLBACK');
    assert.ok(beginIndex < lockIndex && lockIndex < countIndex && countIndex < rollbackIndex);
    assert.equal(statements.some((statement) => statement.startsWith('UPDATE firmware_release')), false);
    assert.equal(database.releases.get('3.0.0').active, true);
    assert.deepEqual(fixture.derivedStates, [
      'pendiente',
      'descargando',
      'descargando',
      'sin_respuesta',
      'aplicada',
    ]);
  } finally {
    await fixture.close();
  }
});

test('release deactivation updates active after an empty affected-device count under the row lock', async () => {
  const database = new FakeDatabase({
    releases: [{ id: 12, version: '3.0.1', active: true, size_bytes: 128 }],
  });
  const fixture = await makeService({ database });
  try {
    const result = await fixture.service.actualizarEstado({
      version: '3.0.1',
      active: false,
      usuario: user,
    });
    assert.deepEqual(result, { version: '3.0.1', active: false });
    const statements = database.events
      .filter((event) => event.type === 'query')
      .map((event) => event.statement);
    const beginIndex = statements.indexOf('BEGIN');
    const lockIndex = statements.findIndex((statement) => statement.includes('FOR UPDATE'));
    const countIndex = statements.findIndex((statement) => statement.startsWith('SELECT d.codigo'));
    const updateIndex = statements.findIndex((statement) => statement.startsWith('UPDATE firmware_release'));
    const commitIndex = statements.indexOf('COMMIT');
    assert.ok(beginIndex < lockIndex && lockIndex < countIndex && countIndex < updateIndex && updateIndex < commitIndex);
    assert.equal(database.releases.get('3.0.1').active, false);
    assert.equal(fixture.audits[0].accion, 'desactivar_firmware_release');
    assert.deepEqual(JSON.parse(fixture.audits[0].detalle), {
      version: '3.0.1',
      sizeBytes: 128,
      autor: user.username,
    });
  } finally {
    await fixture.close();
  }
});

test('reactivation restores the release without checking in-progress devices', async () => {
  const database = new FakeDatabase({
    releases: [{ id: 13, version: '3.0.2', active: false, size_bytes: 256 }],
    devices: [{ releaseId: 13, codigo: 'OTA-E', firmware_version: '1.2.0', derivedState: 'pendiente' }],
  });
  const fixture = await makeService({ database });
  try {
    const result = await fixture.service.actualizarEstado({
      version: '3.0.2',
      active: true,
      usuario: user,
    });
    assert.deepEqual(result, { version: '3.0.2', active: true });
    assert.equal(database.releases.get('3.0.2').active, true);
    assert.equal(fixture.derivedStates.length, 0);
    assert.equal(fixture.audits[0].accion, 'reactivar_firmware_release');
  } finally {
    await fixture.close();
  }
});

test('release state changes are idempotent and only audit actual transitions', async () => {
  const database = new FakeDatabase({
    releases: [{ id: 14, version: '3.0.3', active: true, size_bytes: 512 }],
  });
  const fixture = await makeService({ database });
  try {
    await fixture.service.actualizarEstado({
      version: '3.0.3',
      active: false,
      usuario: user,
    });
    await fixture.service.actualizarEstado({
      version: '3.0.3',
      active: false,
      usuario: user,
    });
    const updates = database.events.filter(
      (event) => event.type === 'query' && event.statement.startsWith('UPDATE firmware_release'),
    );
    assert.equal(updates.length, 1);
    assert.equal(fixture.audits.length, 1);
    assert.equal(database.releases.get('3.0.3').active, false);
  } finally {
    await fixture.close();
  }
});

test('release activation endpoint returns 404 for an unknown version', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plataforma/firmware/releases/8.0.0`, {
        method: 'PATCH',
        headers: {
          'x-test-role': 'platform_admin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ active: false }),
      });
      assert.equal(response.status, 404);
    });
  } finally {
    await fixture.close();
  }
});

test('release state patch rejects bodies without one boolean active property', async () => {
  const fixture = await makeService();
  try {
    await withServer(fixture.service, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plataforma/firmware/releases/8.0.0`, {
        method: 'PATCH',
        headers: {
          'x-test-role': 'platform_admin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ active: false, extra: true }),
      });
      assert.equal(response.status, 400);
    });
  } finally {
    await fixture.close();
  }
});
