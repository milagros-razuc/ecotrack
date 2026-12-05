require('dotenv').config({ path: require('node:path').resolve(__dirname, '../.env') });

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const pool = require('../src/config/db');
const {
  MAX_FIRMWARE_SIZE,
  FirmwareRegistrationError,
  assertVersion,
  assertAllowedFilename,
  assertFirmwareFile,
  sha256File,
} = require('../src/services/firmwareFile.service');

const REPOSITORY_ROOT = path.resolve(__dirname, '..', '..');

async function registerFirmware({
  sourcePath,
  version,
  notes = null,
  firmwareDir = process.env.FIRMWARE_DIR || 'firmware',
  repositoryRoot = REPOSITORY_ROOT,
  database = pool,
} = {}) {
  assertVersion(version);
  assertAllowedFilename(sourcePath);
  const source = path.resolve(sourcePath);
  await assertFirmwareFile(source);

  const directory = path.resolve(repositoryRoot, firmwareDir);
  const destination = path.join(directory, `${version}.bin`);
  await fsp.mkdir(directory, { recursive: true });

  let copied = false;
  let client;
  let transactionOpen = false;
  try {
    client = await database.connect();
    await client.query('BEGIN');
    transactionOpen = true;
    const existing = await client.query(
      'SELECT 1 FROM firmware_release WHERE version = $1',
      [version],
    );
    if (existing.rowCount > 0) {
      throw new FirmwareRegistrationError('La versión ya está registrada.');
    }

    await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    copied = true;

    const sizeBytes = await assertFirmwareFile(destination);
    const sha256 = await sha256File(destination);
    await client.query(
      `INSERT INTO firmware_release
         (version, sha256, size_bytes, file_path, notes, created_by, active)
       VALUES ($1, $2, $3, $4, $5, NULL, true)`,
      [version, sha256, sizeBytes, path.basename(destination), notes || null],
    );
    await client.query('COMMIT');
    transactionOpen = false;
    return {
      version,
      sizeBytes,
      freeBytes: MAX_FIRMWARE_SIZE - sizeBytes,
      filePath: path.basename(destination),
    };
  } catch (error) {
    const cleanupErrors = [error];
    if (client && transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        cleanupErrors.push(rollbackError);
      }
    }
    if (copied) {
      try {
        await fsp.unlink(destination);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') cleanupErrors.push(cleanupError);
      }
    }
    if (cleanupErrors.length > 1) {
      throw new AggregateError(cleanupErrors, 'Falló la operación y su limpieza.');
    }
    throw error;
  } finally {
    if (client) client.release();
  }
}

async function main(args = process.argv.slice(2)) {
  const [sourcePath, version, ...noteParts] = args;
  if (!sourcePath || !version) {
    throw new FirmwareRegistrationError(
      'Uso: node scripts/register-firmware.js ruta-al-bin version [notas]',
    );
  }

  const result = await registerFirmware({
    sourcePath,
    version,
    notes: noteParts.join(' ').trim() || null,
  });
  console.log(
    `Release ${result.version} registrado: ${result.sizeBytes} bytes; margen libre ${result.freeBytes} bytes.`,
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      if (error instanceof FirmwareRegistrationError) {
        console.error(error.message);
      } else if (error?.code === '23505') {
        console.error('La versión ya está registrada.');
      } else if (error?.code === 'EEXIST') {
        console.error('La versión ya está registrada o el binario de destino ya existe.');
      } else {
        console.error('No se pudo completar el registro del firmware.');
      }
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = {
  MAX_FIRMWARE_SIZE,
  FirmwareRegistrationError,
  assertFirmwareFile,
  registerFirmware,
};
