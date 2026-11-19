const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mqtt = require('mqtt');

const repoRoot = path.resolve(__dirname, '../..');
const statePath = process.env.DYNSEC_STATE_FILE
  || path.join(os.tmpdir(), 'ecotrack-dynsec-test-clients.json');
const insideDocker = fs.existsSync('/.dockerenv');
const brokerUrl = process.env.DYNSEC_BROKER_URL
  || (insideDocker ? 'mqtts://mosquitto:8883' : 'mqtts://localhost:8883');
const caPath = process.env.DYNSEC_CA_PATH
  || path.join(repoRoot, 'mosquitto', 'config', 'certs', 'ecotrack-ca.crt');
const clientId = process.env.SHADOW_TEST_CLIENT_ID || '1';

function readArgument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return null;
  return process.argv[index + 1] || null;
}

function validateScenario(scenario) {
  if (!['versions', 'duplicate'].includes(scenario)) {
    throw new Error('Scenario inicial no soportado. Use --scenario versions o duplicate.');
  }
}

function loadDevice(deviceArg) {
  if (!deviceArg) throw new Error('Falta --device.');
  const clientIdArg = readArgument('client-id')
    || process.env.SHADOW_TEST_CLIENT_ID
    || null;
  const directUsername = readArgument('username') || process.env.SHADOW_DEVICE_USER;
  const directPassword = readArgument('password') || process.env.SHADOW_DEVICE_PASS;

  if (directUsername || directPassword) {
    if (!directUsername || !directPassword) {
      throw new Error('Debes proporcionar usuario y contraseña, por argumento o por entorno.');
    }
    return {
      state: {},
      clientId: clientIdArg,
      device: {
        username: directUsername,
        password: directPassword,
        deviceId: deviceArg,
      },
    };
  }

  if (!fs.existsSync(statePath)) {
    throw new Error(
      `No hay credenciales directas y no existe el estado externo de dispositivos: ${statePath}`,
    );
  }

  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const device = (state.clients || []).find((entry) =>
    entry.deviceId === deviceArg
    || entry.label === deviceArg
  );
  if (!device) throw new Error(`No se encontro el dispositivo de prueba ${deviceArg}.`);
  if (!device.username || !device.password || !device.deviceId) {
    throw new Error('El estado externo del dispositivo no contiene credenciales completas.');
  }
  return {
    state,
    device,
    clientId: clientIdArg || state.clientId || device.clientId || null,
  };
}

function connect({ state, device }) {
  const certPath = state.caPath || caPath;
  if (!fs.existsSync(certPath)) throw new Error(`No existe el CA MQTT: ${certPath}`);

  return mqtt.connect(state.brokerUrl || brokerUrl, {
    username: device.username,
    password: device.password,
    ca: fs.readFileSync(certPath),
    rejectUnauthorized: true,
    protocolVersion: 5,
  });
}

function publish(client, topic, payload) {
  return new Promise((resolve, reject) => {
    client.publish(topic, JSON.stringify(payload), { qos: 1, retain: false }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function run() {
  const scenario = readArgument('scenario');
  const deviceArg = readArgument('device');
  validateScenario(scenario);
  const loaded = loadDevice(deviceArg);
  const client = connect(loaded);

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timeout conectando al broker')), 10000);
    client.once('connect', () => {
      clearTimeout(timeout);
      resolve();
    });
    client.once('error', reject);
  });

  const shadowClientId = loaded.clientId || clientId;
  if (!Number.isInteger(Number(shadowClientId)) || Number(shadowClientId) < 1) {
    throw new Error('Se requiere cliente válido via --client-id, SHADOW_TEST_CLIENT_ID o JSON externo');
  }
  const topic = `ecotrack/${shadowClientId}/${loaded.device.deviceId}/shadow/reported`;
  const now = () => new Date().toISOString();

  if (scenario === 'versions') {
    await publish(client, topic, {
      key: 'measurement_interval',
      value: 30,
      version: 1,
      result: 'applied',
      reportedAt: now(),
    });
    await publish(client, topic, {
      key: 'measurement_interval',
      value: 30,
      version: 2,
      result: 'applied',
      reportedAt: now(),
    });
  } else {
    const duplicate = {
      key: 'measurement_interval',
      value: 30,
      version: 3,
      result: 'applied',
      reportedAt: now(),
    };
    await publish(client, topic, duplicate);
    await publish(client, topic, duplicate);
  }

  console.log(`Simulador shadow: device=${loaded.device.deviceId} scenario=${scenario} topic=${topic}`);
  client.end(true);
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
