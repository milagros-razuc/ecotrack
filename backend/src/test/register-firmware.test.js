const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Pool } = require('pg');
const { withTemporaryMigrationDatabase } = require('./platform-panel.test-support');

async function loadRegisterFirmware(connectionString) {
  const url = new URL(connectionString);
  const previousEnv = {
    DB_HOST: process.env.DB_HOST,
    DB_PORT: process.env.DB_PORT,
    DB_NAME: process.env.DB_NAME,
    DB_USER: process.env.DB_USER,
    DB_PASS: process.env.DB_PASS,
  };
  process.env.DB_HOST = url.hostname;
  process.env.DB_PORT = url.port || '5432';
  process.env.DB_NAME = decodeURIComponent(url.pathname.slice(1));
  process.env.DB_USER = decodeURIComponent(url.username);
  process.env.DB_PASS = decodeURIComponent(url.password);

  const dbPath = require.resolve('../config/db');
  const scriptPath = require.resolve('../../scripts/register-firmware');
  delete require.cache[dbPath];
  delete require.cache[scriptPath];
  const script = require('../../scripts/register-firmware');

  return {
    script,
    async restore() {
      await require('../config/db').end();
      delete require.cache[scriptPath];
      delete require.cache[dbPath];
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

test('register-firmware valida, calcula y registra un binario ESP32 de forma única', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const databasePool = new Pool({ connectionString });
    const loaded = await loadRegisterFirmware(connectionString);
    const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ecotrack-firmware-'));
    const sourcePath = path.join(temporaryRoot, 'compiled.ino.bin');
    const firmwareDirectory = path.join(temporaryRoot, 'firmware');
    const version = `8.0.${Date.now()}`;
    const contents = Buffer.alloc(512, 0x5A);
    contents[0] = 0xE9;

    try {
      await fs.writeFile(sourcePath, contents);
      const result = await loaded.script.registerFirmware({
        sourcePath,
        version,
        notes: 'build de prueba',
        firmwareDir: firmwareDirectory,
        repositoryRoot: temporaryRoot,
      });

      assert.equal(result.version, version);
      assert.equal(result.sizeBytes, contents.length);
      assert.equal(result.freeBytes, 1966080 - contents.length);
      assert.equal(result.filePath, `${version}.bin`);
      const copied = await fs.readFile(path.join(firmwareDirectory, result.filePath));
      assert.equal(copied.equals(contents), true);

      const { rows } = await databasePool.query(
        `SELECT sha256, size_bytes, file_path, notes, created_by, active
         FROM firmware_release WHERE version = $1`,
        [version],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].sha256 === crypto.createHash('sha256').update(contents).digest('hex'), true);
      assert.equal(rows[0].size_bytes, contents.length);
      assert.equal(rows[0].file_path, `${version}.bin`);
      assert.equal(rows[0].notes, 'build de prueba');
      assert.equal(rows[0].created_by, null);
      assert.equal(rows[0].active, true);

      await assert.rejects(
        loaded.script.registerFirmware({
          sourcePath,
          version,
          firmwareDir: firmwareDirectory,
          repositoryRoot: temporaryRoot,
        }),
        (error) => error instanceof loaded.script.FirmwareRegistrationError,
      );

      for (const invalidName of ['upload.merged.bin', 'upload.bootloader.bin']) {
        const invalidPath = path.join(temporaryRoot, invalidName);
        await fs.writeFile(invalidPath, contents);
        await assert.rejects(
          loaded.script.registerFirmware({
            sourcePath: invalidPath,
            version: `${version}1`,
            firmwareDir: firmwareDirectory,
            repositoryRoot: temporaryRoot,
          }),
          (error) => error instanceof loaded.script.FirmwareRegistrationError,
        );
      }

      const invalidMagicPath = path.join(temporaryRoot, 'invalid.ino.bin');
      await fs.writeFile(invalidMagicPath, Buffer.alloc(4, 0));
      await assert.rejects(
        loaded.script.registerFirmware({
          sourcePath: invalidMagicPath,
          version: `${version}2`,
          firmwareDir: firmwareDirectory,
          repositoryRoot: temporaryRoot,
        }),
        (error) => error instanceof loaded.script.FirmwareRegistrationError,
      );

      const oversizePath = path.join(temporaryRoot, 'oversize.ino.bin');
      const oversize = Buffer.alloc(1966081, 0);
      oversize[0] = 0xE9;
      await fs.writeFile(oversizePath, oversize);
      await assert.rejects(
        loaded.script.registerFirmware({
          sourcePath: oversizePath,
          version: `${version}3`,
          firmwareDir: firmwareDirectory,
          repositoryRoot: temporaryRoot,
        }),
        (error) => error instanceof loaded.script.FirmwareRegistrationError,
      );
    } finally {
      await loaded.restore();
      await databasePool.end();
      await fs.rm(temporaryRoot, { recursive: true, force: true });
    }
  });
});
