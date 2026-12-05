const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const MAX_FIRMWARE_SIZE = 1966080;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

class FirmwareRegistrationError extends Error {}

function assertVersion(version) {
  if (!SEMVER_PATTERN.test(version || '')) {
    throw new FirmwareRegistrationError('La versión debe tener formato SemVer X.Y.Z.');
  }
}

function assertAllowedFilename(filePath) {
  const name = path.basename(filePath).toLowerCase();
  if (name.includes('.merged.bin') || name.includes('.bootloader.bin')) {
    throw new FirmwareRegistrationError('No se puede registrar un archivo merged ni bootloader.');
  }
}

function assertFirmwareSize(size) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_FIRMWARE_SIZE) {
    throw new FirmwareRegistrationError(`El tamaño debe estar entre 1 y ${MAX_FIRMWARE_SIZE} bytes.`);
  }
}

function assertMagicByte(firstByte) {
  if (firstByte !== 0xE9) {
    throw new FirmwareRegistrationError('El archivo no tiene el magic byte ESP32 0xE9.');
  }
}

async function assertFirmwareFile(filePath) {
  let stats;
  try {
    stats = await fsp.stat(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new FirmwareRegistrationError('El archivo de firmware no existe.');
    }
    throw error;
  }
  if (!stats.isFile()) {
    throw new FirmwareRegistrationError('La ruta de firmware debe ser un archivo.');
  }
  assertFirmwareSize(stats.size);

  const handle = await fsp.open(filePath, 'r');
  try {
    const firstByte = Buffer.alloc(1);
    const { bytesRead } = await handle.read(firstByte, 0, 1, 0);
    if (bytesRead !== 1) {
      throw new FirmwareRegistrationError('El archivo no tiene el magic byte ESP32 0xE9.');
    }
    assertMagicByte(firstByte[0]);
  } finally {
    await handle.close();
  }

  return stats.size;
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

module.exports = {
  MAX_FIRMWARE_SIZE,
  FirmwareRegistrationError,
  assertVersion,
  assertAllowedFilename,
  assertFirmwareSize,
  assertMagicByte,
  assertFirmwareFile,
  sha256File,
};
