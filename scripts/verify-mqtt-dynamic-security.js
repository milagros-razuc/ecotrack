const fs = require('fs');
const path = require('path');
const mqtt = require('../backend/node_modules/mqtt');

const repoRoot = path.resolve(__dirname, '..');
const statePath = process.env.DYNSEC_STATE_FILE
  || path.join(require('os').tmpdir(), 'ecotrack-dynsec-test-clients.json');
const reportPath = process.env.DYNSEC_REPORT_FILE
  || path.join(repoRoot, 'specs', '013-enrolamiento-dynamic-security', 'evidence', 'report.md');

function connect(client, state) {
  const mqttClient = mqtt.connect(state.brokerUrl, {
    username: client.username,
    password: client.password,
    ca: fs.readFileSync(state.caPath),
    rejectUnauthorized: true,
    protocolVersion: 5,
    clientId: `verify-${client.deviceId}-${Date.now()}`,
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('connection timeout')), 10000);
    mqttClient.once('connect', () => {
      clearTimeout(timer);
      resolve(mqttClient);
    });
    mqttClient.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(error.message));
    });
  });
}

function publish(client, topic) {
  return new Promise((resolve) => {
    client.publish(topic, JSON.stringify({ test: true }), { qos: 1 }, (error) => {
      resolve(error ? { ok: false, detail: error.message } : { ok: true, detail: 'PUBACK' });
    });
  });
}

function subscribe(client, topic) {
  return new Promise((resolve) => {
    client.subscribe(topic, { qos: 1 }, (error, granted) => {
      if (error) resolve({ ok: false, detail: error.message });
      else resolve({
        ok: granted?.some((item) => item.qos === 128) === false,
        detail: granted?.map((item) => `qos=${item.qos}`).join(', ') || 'no grant',
      });
    });
  });
}

function subscribeAndWait(
  client,
  topicFilter,
  expectedTopic = topicFilter,
  onSubscribed = null,
  timeoutMs = 400,
) {
  return new Promise((resolve) => {
    let delivered = null;
    const timer = setTimeout(() => {
      client.removeListener('message', onMessage);
      client.unsubscribe(topicFilter);
      resolve(delivered
        ? { ok: true, kind: 'delivered', detail: 'mensaje recibido', payload: delivered }
        : { ok: false, kind: 'granted-not-delivered', detail: 'sin entrega durante la ventana' });
    }, timeoutMs);
    function onMessage(receivedTopic, message) {
      if (receivedTopic !== expectedTopic) return;
      clearTimeout(timer);
      client.removeListener('message', onMessage);
      client.unsubscribe(topicFilter);
      try {
        delivered = JSON.parse(message.toString());
      } catch {
        delivered = { raw: message.toString() };
      }
      resolve({ ok: true, kind: 'delivered', detail: 'mensaje recibido', payload: delivered });
    }
    client.on('message', onMessage);
    client.subscribe(topicFilter, { qos: 1 }, (error, granted) => {
      if (error) {
        clearTimeout(timer);
        client.removeListener('message', onMessage);
        resolve({ ok: false, kind: 'subscribe-rejected', detail: error.message });
      } else if (granted?.some((item) => item.qos === 128)) {
        clearTimeout(timer);
        client.removeListener('message', onMessage);
        resolve({ ok: false, kind: 'subscribe-denied', detail: 'qos=128' });
      } else if (onSubscribed) {
        Promise.resolve(onSubscribed()).catch(() => {
          clearTimeout(timer);
          client.removeListener('message', onMessage);
          client.unsubscribe(topicFilter);
          resolve({
            ok: false,
            kind: 'probe-publish-failed',
            detail: 'no se pudo publicar el mensaje de prueba',
          });
        });
      }
    });
  });
}

function publishRetained(client, topic, payload) {
  return new Promise((resolve) => {
    client.publish(topic, JSON.stringify(payload), { qos: 1, retain: true }, (error) => {
      resolve(error ? { ok: false, detail: error.message } : { ok: true, detail: 'PUBACK retained' });
    });
  });
}

function publishTestMessage(client, topic) {
  return new Promise((resolve, reject) => {
    client.publish(topic, JSON.stringify({ type: 'acl_test' }), {
      qos: 1,
      retain: false,
    }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function connectAdmin(state) {
  const username = process.env.DYNSEC_ADMIN_USER;
  const password = process.env.DYNSEC_ADMIN_PASS;
  if (!username || !password) return null;
  const mqttClient = mqtt.connect(state.brokerUrl, {
    username,
    password,
    ca: fs.readFileSync(state.caPath),
    rejectUnauthorized: true,
    protocolVersion: 5,
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('backend admin connection timeout')), 10000);
    mqttClient.once('connect', () => {
      clearTimeout(timer);
      resolve(mqttClient);
    });
    mqttClient.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(error.message));
    });
  });
}

async function runCase(identity, state, operation, target, expectedAllowed) {
  let client;
  try {
    client = await connect(identity, state);
    const result = operation === 'publish'
      ? await publish(client, target)
      : await subscribe(client, target);
    const passed = result.ok === expectedAllowed;
    return { passed, result: result.ok ? 'allowed' : 'rejected', detail: result.detail };
  } catch (error) {
    const passed = expectedAllowed === false;
    return { passed, result: 'rejected', detail: error.message };
  } finally {
    if (client) client.end(true);
  }
}

async function main() {
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const a = state.clients.find((client) => client.label === 'A');
  const b = state.clients.find((client) => client.label === 'B');
  if (!a || !b) throw new Error('A/B credentials are missing from the external state file');
  const cases = [
    ['A publish own', a, 'publish', `ecotrack/${a.deviceId}/lecturas`, true],
    ['A publish B', a, 'publish', `ecotrack/${b.deviceId}/lecturas`, false],
    ['A subscribe B', a, 'subscribe', `ecotrack/${b.deviceId}/lecturas`, false],
    ['B publish own', b, 'publish', `ecotrack/${b.deviceId}/lecturas`, true],
    ['B publish A', b, 'publish', `ecotrack/${a.deviceId}/lecturas`, false],
    ['B subscribe A', b, 'subscribe', `ecotrack/${a.deviceId}/lecturas`, false],
  ];
  const results = [];
  for (const [name, identity, operation, target, expectedAllowed] of cases) {
    const result = await runCase(identity, state, operation, target, expectedAllowed);
    results.push({ name, operation, target, expectedAllowed, ...result });
  }

  const clientIdA = Number(a.clientId);
  const clientIdB = Number(b.clientId);
  if (Number.isInteger(clientIdA) && clientIdA > 0
      && Number.isInteger(clientIdB) && clientIdB > 0) {
    let admin;
    try {
      admin = await connectAdmin(state);
    } catch (error) {
      admin = null;
    }

    if (admin) {
      await publishRetained(admin, `ecotrack/${clientIdA}/${a.deviceId}/shadow/desired`, {
        key: 'measurement_interval',
        value: 30,
        version: 1,
      });
      await publishRetained(admin, `ecotrack/${clientIdB}/${b.deviceId}/shadow/desired`, {
        key: 'measurement_interval',
        value: 60,
        version: 1,
      });
    }

    let ownDeliveryClient;
    try {
      ownDeliveryClient = await connect(a, state);
      const ownTopic = `ecotrack/+/${a.deviceId}/shadow/desired`;
      const ownExpectedTopic =
        `ecotrack/${clientIdA}/${a.deviceId}/shadow/desired`;
      const ownResult = admin
        ? await subscribeAndWait(
          ownDeliveryClient,
          ownTopic,
          ownExpectedTopic,
        )
        : { ok: false, kind: 'credentials-missing', detail: 'DYNSEC_ADMIN_USER/PASS no disponibles' };
      results.push({
        name: 'A recibe desired propio',
        operation: 'subscribe+mensaje',
        target: ownTopic,
        expectedAllowed: true,
        passed: ownResult.ok,
        result: ownResult.kind,
        detail: ownResult.detail,
      });
    } finally {
      if (ownDeliveryClient) ownDeliveryClient.end(true);
    }

    let foreignDeliveryClient;
    try {
      foreignDeliveryClient = await connect(a, state);
      const foreignTopic = `ecotrack/+/${b.deviceId}/shadow/desired`;
      const foreignExpectedTopic =
        `ecotrack/${clientIdB}/${b.deviceId}/shadow/desired`;
      const foreignResult = admin
        ? await subscribeAndWait(
          foreignDeliveryClient,
          foreignTopic,
          foreignExpectedTopic,
        )
        : { ok: false, kind: 'credentials-missing', detail: 'DYNSEC_ADMIN_USER/PASS no disponibles' };
      const foreignPassed = admin
        ? foreignResult.kind === 'subscribe-denied' || foreignResult.kind === 'granted-not-delivered'
        : false;
      results.push({
        name: 'A no recibe desired de B',
        operation: 'subscribe+mensaje',
        target: foreignTopic,
        expectedAllowed: false,
        passed: foreignPassed,
        result: foreignResult.kind,
        detail: foreignResult.detail,
      });
    } finally {
      if (foreignDeliveryClient) foreignDeliveryClient.end(true);
    }

    // Client id 0 is rejected by the firmware topic parser, so this probe cannot enqueue an OTA.
    const otaDesiredTopicA = `ecotrack/0/${a.deviceId}/ota/desired`;
    const otaDesiredTopicB = `ecotrack/0/${b.deviceId}/ota/desired`;
    let ownOtaDeliveryClient;
    try {
      ownOtaDeliveryClient = await connect(a, state);
      const ownOtaFilter = `ecotrack/+/${a.deviceId}/ota/desired`;
      const ownOtaResult = admin
        ? await subscribeAndWait(
          ownOtaDeliveryClient,
          ownOtaFilter,
          otaDesiredTopicA,
          () => publishTestMessage(admin, otaDesiredTopicA),
        )
        : { ok: false, kind: 'credentials-missing', detail: 'DYNSEC_ADMIN_USER/PASS no disponibles' };
      results.push({
        name: 'A recibe desired OTA propio',
        operation: 'subscribe+mensaje',
        target: ownOtaFilter,
        expectedAllowed: true,
        passed: ownOtaResult.ok,
        result: ownOtaResult.kind,
        detail: ownOtaResult.detail,
      });
    } finally {
      if (ownOtaDeliveryClient) ownOtaDeliveryClient.end(true);
    }

    let foreignOtaDeliveryClient;
    try {
      foreignOtaDeliveryClient = await connect(a, state);
      const foreignOtaFilter = `ecotrack/+/${b.deviceId}/ota/desired`;
      const foreignOtaResult = admin
        ? await subscribeAndWait(
          foreignOtaDeliveryClient,
          foreignOtaFilter,
          otaDesiredTopicB,
          () => publishTestMessage(admin, otaDesiredTopicB),
        )
        : { ok: false, kind: 'credentials-missing', detail: 'DYNSEC_ADMIN_USER/PASS no disponibles' };
      const foreignOtaPassed = admin
        ? foreignOtaResult.kind === 'subscribe-denied'
          || foreignOtaResult.kind === 'granted-not-delivered'
        : false;
      results.push({
        name: 'A no recibe desired OTA de B',
        operation: 'subscribe+mensaje',
        target: foreignOtaFilter,
        expectedAllowed: false,
        passed: foreignOtaPassed,
        result: foreignOtaResult.kind,
        detail: foreignOtaResult.detail,
      });
    } finally {
      if (foreignOtaDeliveryClient) foreignOtaDeliveryClient.end(true);
    }

    if (admin) admin.end(true);

    const shadowCases = [
      ['A publica reported propio', a, `ecotrack/${clientIdA}/${a.deviceId}/shadow/reported`, true],
      ['A no publica reported de B', a, `ecotrack/${clientIdB}/${b.deviceId}/shadow/reported`, false],
      ['A no publica desired propio', a, `ecotrack/${clientIdA}/${a.deviceId}/shadow/desired`, false],
    ];
    for (const [name, identity, target, expectedAllowed] of shadowCases) {
      const result = await runCase(identity, state, 'publish', target, expectedAllowed);
      results.push({ name, operation: 'publish', target, expectedAllowed, ...result });
    }

    const otaCases = [
      ['A publica reported OTA propio', a, `ecotrack/${clientIdA}/${a.deviceId}/ota/reported`, true],
      ['A no publica reported OTA de B', a, `ecotrack/${clientIdB}/${b.deviceId}/ota/reported`, false],
      ['A no publica desired OTA propio', a, `ecotrack/${clientIdA}/${a.deviceId}/ota/desired`, false],
      ['A no publica desired OTA de B', a, `ecotrack/${clientIdB}/${b.deviceId}/ota/desired`, false],
      ['B publica reported OTA propio', b, `ecotrack/${clientIdB}/${b.deviceId}/ota/reported`, true],
      ['B no publica desired OTA propio', b, `ecotrack/${clientIdB}/${b.deviceId}/ota/desired`, false],
    ];
    for (const [name, identity, target, expectedAllowed] of otaCases) {
      const result = await runCase(identity, state, 'publish', target, expectedAllowed);
      results.push({ name, operation: 'publish', target, expectedAllowed, ...result });
    }
  }
  const approved = results.every((result) => result.passed);
  const report = [
    '# Dynamic Security Spike Report',
    '',
    `- Resultado: **${approved ? 'Aprobado' : 'Fallido'}**`,
    `- Fecha: ${new Date().toISOString()}`,
    '- ACL estático: activo durante la prueba',
    '',
    '| Caso | Operación | Topic | Esperado | Salida real | Estado |',
    '|---|---|---|---|---|---|',
    ...results.map((result) => `| ${result.name} | ${result.operation} | \`${result.target}\` | ${result.expectedAllowed ? 'permitido' : 'rechazado'} | ${result.result} (${result.detail}) | ${result.passed ? 'PASS' : 'FAIL'} |`),
    '',
    'Las contraseñas de A/B se generaron aleatoriamente y se conservaron únicamente en un archivo temporal fuera del repositorio.',
    '',
    '## Migración mínima si el ACL estático bloquea clientes dinámicos',
    '',
    'No se aplica automáticamente. El paso previsto es mover el usuario backend al plugin dynamic-security, verificar la convivencia y retirar `password_file` y `acl_file` de `mosquitto.conf` solo con aprobación explícita y rollback disponible.',
  ].join('\n');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, report + '\n');
  console.log(report);
  if (!approved) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
