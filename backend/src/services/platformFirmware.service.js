const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const pool = require('../config/db');
const auditoriaService = require('./auditoria.service');
const deviceOtaService = require('./deviceOta.service');
const {
  MAX_FIRMWARE_SIZE,
  FirmwareRegistrationError,
  assertVersion,
  assertFirmwareSize,
  assertMagicByte,
} = require('./firmwareFile.service');

const REPOSITORY_ROOT = path.resolve(__dirname, '../../..');

class PlatformFirmwareError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.name = 'PlatformFirmwareError';
    this.status = status;
    this.details = details;
  }
}

function validateVersion(version) {
  try {
    assertVersion(version);
  } catch {
    throw new PlatformFirmwareError(400, 'La versión debe tener formato SemVer X.Y.Z.');
  }
}

function validateNotes(notes) {
  if (notes !== null && notes !== undefined
      && (typeof notes !== 'string' || notes.length > 500)) {
    throw new PlatformFirmwareError(400, 'Las notas deben tener como máximo 500 caracteres.');
  }
  return notes || null;
}

function publicRelease(row) {
  return {
    version: row.version,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256 ? row.sha256.slice(0, 12) : undefined,
    notes: row.notes,
    active: row.active,
    createdAt: row.created_at,
    createdBy: row.created_by_username ?? row.created_by ?? null,
  };
}

function compareVersions(leftVersion, rightVersion) {
  const left = leftVersion.split('.').map(BigInt);
  const right = rightVersion.split('.').map(BigInt);
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

function createPlatformFirmwareService({
  database = pool,
  firmwareDir = process.env.FIRMWARE_DIR || 'firmware',
  repositoryRoot = REPOSITORY_ROOT,
  fileSystem = fs,
  audit = auditoriaService,
  otaService = deviceOtaService,
} = {}) {
  const directory = path.resolve(repositoryRoot, firmwareDir);

  async function publishFromStream({ stream, version, notes, usuario }) {
    validateVersion(version);
    const cleanNotes = validateNotes(notes);
    await fileSystem.mkdir(directory, { recursive: true });

    const destination = path.join(directory, `${version}.bin`);
    const temporaryPath = path.join(
      directory,
      `.${version}.${crypto.randomBytes(8).toString('hex')}.tmp`,
    );
    const client = await database.connect();
    let transactionOpen = false;
    let temporaryCreated = false;
    let destinationCreated = false;
    let fileHandle;

    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const existing = await client.query(
        'SELECT id FROM firmware_release WHERE version = $1',
        [version],
      );
      if (existing.rowCount > 0) {
        throw new PlatformFirmwareError(409, 'La versión ya está registrada.');
      }

      fileHandle = await fileSystem.open(temporaryPath, 'wx', 0o600);
      temporaryCreated = true;

      const hash = crypto.createHash('sha256');
      let sizeBytes = 0;
      let firstByteChecked = false;
      for await (const inputChunk of stream) {
        const chunk = Buffer.isBuffer(inputChunk) ? inputChunk : Buffer.from(inputChunk);
        if (chunk.length === 0) continue;
        if (sizeBytes + chunk.length > MAX_FIRMWARE_SIZE) {
          throw new PlatformFirmwareError(413, 'El binario supera el tamaño máximo permitido.');
        }
        if (!firstByteChecked) {
          try {
            assertMagicByte(chunk[0]);
          } catch {
            throw new PlatformFirmwareError(400, 'El binario no tiene el formato ESP32 esperado.');
          }
          firstByteChecked = true;
        }
        sizeBytes += chunk.length;
        hash.update(chunk);
        await fileHandle.writeFile(chunk);
      }
      if (sizeBytes === 0) {
        try {
          assertFirmwareSize(sizeBytes);
        } catch {
          throw new PlatformFirmwareError(400, 'El tamaño del binario debe ser mayor que cero.');
        }
      }
      await fileHandle.close();
      fileHandle = null;
      try {
        await fileSystem.link(temporaryPath, destination);
        destinationCreated = true;
      } catch (error) {
        if (error.code === 'EEXIST') {
          throw new PlatformFirmwareError(409, 'La versión ya está registrada.');
        }
        throw error;
      }
      await fileSystem.unlink(temporaryPath);
      temporaryCreated = false;
      const sha256 = hash.digest('hex');
      const inserted = await client.query(
        `INSERT INTO firmware_release
           (version, sha256, size_bytes, file_path, notes, created_by, active)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         RETURNING id, version, sha256, size_bytes, notes, active, created_at`,
        [version, sha256, sizeBytes, path.basename(destination), cleanNotes, usuario.sub],
      );
      const release = inserted.rows[0];
      await audit.registrarEnTransaccion(client, {
        clienteId: usuario.clienteId,
        usuarioId: usuario.sub,
        usuarioUsername: usuario.username,
        actorTipo: 'platform_admin',
        accion: 'publicar_firmware_release',
        entidad: 'firmware_release',
        entidadId: String(release.id),
        detalle: JSON.stringify({
          version,
          sizeBytes,
          autor: usuario.username,
        }),
      });
      await client.query('COMMIT');
      transactionOpen = false;
      return publicRelease({
        ...release,
        created_by_username: usuario.username,
      });
    } catch (error) {
      if (fileHandle) {
        try {
          await fileHandle.close();
        } catch (closeError) {
          error.cleanupError = closeError;
        }
      }
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }
      }
      if (temporaryCreated) {
        try {
          await fileSystem.unlink(temporaryPath);
        } catch (cleanupError) {
          if (cleanupError.code !== 'ENOENT') error.cleanupError = cleanupError;
        }
      }
      if (destinationCreated) {
        try {
          await fileSystem.unlink(destination);
        } catch (cleanupError) {
          if (cleanupError.code !== 'ENOENT') error.cleanupError = cleanupError;
        }
      }
      if (error.code === '23505') {
        throw new PlatformFirmwareError(409, 'La versión ya está registrada.');
      }
      if (error instanceof FirmwareRegistrationError) {
        throw new PlatformFirmwareError(400, 'El binario no es válido.');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function listar() {
    const { rows } = await database.query(
      `SELECT fr.version, fr.size_bytes, LEFT(fr.sha256, 12) AS sha256,
              fr.notes, fr.active, fr.created_at,
              u.username AS created_by_username
       FROM firmware_release fr
       LEFT JOIN usuarios u ON u.id = fr.created_by`,
    );
    return rows.sort((left, right) => compareVersions(right.version, left.version)).map(publicRelease);
  }

  async function actualizarEstado({ version, active, usuario }) {
    validateVersion(version);
    const client = await database.connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const releaseResult = await client.query(
        `SELECT id, version, size_bytes, active
         FROM firmware_release
         WHERE version = $1
         FOR UPDATE`,
        [version],
      );
      if (releaseResult.rowCount === 0) {
        throw new PlatformFirmwareError(404, 'No se encontró el release solicitado.');
      }
      const release = releaseResult.rows[0];

      if (active === false) {
        const { rows } = await client.query(
          `SELECT d.codigo, d.firmware_version, o.*,
                  fr.version AS desired_firmware
           FROM device_ota o
           JOIN dispositivos d ON d.codigo = o.dispositivo_codigo
           JOIN firmware_release fr ON fr.id = o.desired_release_id
           WHERE o.desired_release_id = $1`,
          [release.id],
        );
        const affected = new Set();
        const now = new Date();
        for (const row of rows) {
          const state = otaService.deriveOtaState({
            ota: row,
            firmwareVersion: row.firmware_version,
            now,
          });
          if (['pendiente', 'descargando', 'sin_respuesta'].includes(state)) {
            affected.add(row.codigo);
          }
        }
        if (affected.size > 0) {
          throw new PlatformFirmwareError(
            409,
            'No se puede desactivar mientras haya OTAs en curso.',
            { dispositivosAfectados: affected.size },
          );
        }
      }

      if (release.active !== active) {
        await client.query(
          'UPDATE firmware_release SET active = $2 WHERE id = $1',
          [release.id, active],
        );
        await audit.registrarEnTransaccion(client, {
          clienteId: usuario.clienteId,
          usuarioId: usuario.sub,
          usuarioUsername: usuario.username,
          actorTipo: 'platform_admin',
          accion: active ? 'reactivar_firmware_release' : 'desactivar_firmware_release',
          entidad: 'firmware_release',
          entidadId: String(release.id),
          detalle: JSON.stringify({
            version: release.version,
            sizeBytes: Number(release.size_bytes),
            autor: usuario.username,
          }),
        });
      }

      await client.query('COMMIT');
      transactionOpen = false;
      return { version: release.version, active };
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return { publishFromStream, listar, actualizarEstado };
}

const platformFirmwareService = createPlatformFirmwareService();

module.exports = {
  MAX_FIRMWARE_SIZE,
  PlatformFirmwareError,
  compareVersions,
  createPlatformFirmwareService,
  publishFromStream: platformFirmwareService.publishFromStream,
  listar: platformFirmwareService.listar,
  actualizarEstado: platformFirmwareService.actualizarEstado,
};
