const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mqtt = require('../backend/node_modules/mqtt');
const {
  buildProbeAclDefinitions,
  classifyReceiveResult,
  mqttTopicMatchesFilter,
  safeFailureDetail,
  withTemporaryProbe,
} = require('./dynamic-security-verifier.helpers');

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
      reject(new Error(`MQTT connection failed: ${error.code || 'MQTT error'}`));
    });
  });
}

function publish(client, topic) {
  return new Promise((resolve) => {
    client.publish(topic, JSON.stringify({ test: true }), { qos: 1 }, (error) => {
      resolve(error
        ? { ok: false, detail: 'publish no confirmado' }
        : { ok: true, detail: 'PUBACK' });
    });
  });
}

function subscribe(client, topic) {
  return new Promise((resolve) => {
    client.subscribe(topic, { qos: 1 }, (error, granted) => {
      if (error) resolve({ ok: false, detail: 'suscripción fallida' });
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
  onSubscribed = null,
  timeoutMs = 400,
) {
  return new Promise((resolve) => {
    let delivered = null;
    let subscribed = false;
    let settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.removeListener('message', onMessage);
      client.removeListener('error', onClientError);
      client.removeListener('close', onClientClose);
      if (subscribed) client.unsubscribe(topicFilter);
      resolve(result);
    }
    const timer = setTimeout(() => {
      if (delivered) {
        finish({ ok: true, kind: 'delivered', detail: 'mensaje recibido', payload: delivered });
      } else if (subscribed) {
        finish({ ok: false, kind: 'granted-not-delivered', detail: 'sin entrega durante la ventana' });
      } else {
        finish({ ok: false, kind: 'subscribe-timeout', detail: 'el broker no respondió a SUBSCRIBE' });
      }
    }, timeoutMs);
    function onMessage(receivedTopic, message) {
      if (settled) return;
      if (!mqttTopicMatchesFilter(topicFilter, receivedTopic)) return;
      subscribed = true;
      try {
        delivered = JSON.parse(message.toString());
      } catch {
        delivered = { raw: message.toString() };
      }
      finish({ ok: true, kind: 'delivered', detail: 'mensaje recibido', payload: delivered });
    }
    function onClientError() {
      finish({ ok: false, kind: 'connection-failed', detail: 'error de conexión del suscriptor' });
    }
    function onClientClose() {
      finish({ ok: false, kind: 'connection-failed', detail: 'conexión del suscriptor cerrada' });
    }
    client.on('message', onMessage);
    client.once('error', onClientError);
    client.once('close', onClientClose);
    client.subscribe(topicFilter, { qos: 1 }, (error, granted) => {
      if (settled) return;
      if (error) {
        const errorText = `${error.message || ''} ${error.code || ''} ${error.reasonCode || ''}`;
        const authorizationRejected = error.reasonCode === 135
          || /not authorized|not authorised|authorization denied|authorization failed/i
            .test(errorText);
        finish({
          ok: false,
          kind: 'subscribe-rejected',
          authorizationRejected,
          detail: authorizationRejected
            ? 'rechazo de autorización'
            : 'fallo de suscripción',
        });
      } else if (granted?.some((item) => item.qos === 128)) {
        finish({
          ok: false,
          kind: 'subscribe-denied',
          detail: 'suscripción denegada por el broker',
        });
      } else {
        subscribed = true;
        if (!onSubscribed) return;
        Promise.resolve(onSubscribed()).catch(() => {
          finish({
            ok: false,
            kind: 'probe-publish-failed',
            detail: 'no se pudo publicar el mensaje de prueba',
          });
        });
      }
    });
  });
}

function publishProbeMessage(client, topic, payload, retain) {
  return new Promise((resolve) => {
    client.publish(topic, JSON.stringify(payload), {
      qos: 1,
      retain,
    }, (error) => {
      resolve(error
        ? { ok: false, detail: 'el broker no confirmó el publish' }
        : { ok: true, detail: 'PUBACK' });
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
    const timer = setTimeout(() => reject(new Error('Dynamic Security admin connection timeout')), 10000);
    mqttClient.once('connect', () => {
      clearTimeout(timer);
      resolve(mqttClient);
    });
    mqttClient.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Dynamic Security admin connection failed: ${error.code || 'MQTT error'}`));
    });
  });
}

function requestDynamicSecurity(client, command) {
  const correlationData = crypto.randomUUID();
  const payload = JSON.stringify({ commands: [command], correlationData });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.removeListener('message', onMessage);
      reject(new Error(`Dynamic Security command timed out: ${command.command}`));
    }, 10000);

    function finish(error, response) {
      clearTimeout(timer);
      client.removeListener('message', onMessage);
      if (error) reject(error);
      else resolve(response);
    }

    function onMessage(topic, message, packet) {
      if (topic !== '$CONTROL/dynamic-security/v1/response') return;
      let response;
      try {
        response = JSON.parse(message.toString());
      } catch {
        finish(new Error('Dynamic Security response was malformed'));
        return;
      }
      const commandResponse = response.responses?.find(
        (item) => item.command === command.command,
      );
      const responseCorrelation = packet.properties?.correlationData?.toString()
        || response.correlationData;
      if (responseCorrelation && responseCorrelation !== correlationData) return;
      if (!commandResponse) return;
      if (commandResponse.error) {
        const errorText = typeof commandResponse.error === 'string'
          ? commandResponse.error
          : JSON.stringify(commandResponse.error);
        const error = new Error(`Dynamic Security rejected command: ${command.command}`);
        error.notFound = /does not exist|not found|unknown (?:client|role)/i.test(errorText);
        finish(error);
        return;
      }
      finish(null, commandResponse);
    }

    client.on('message', onMessage);
    client.publish(
      '$CONTROL/dynamic-security/v1',
      payload,
      { qos: 1, properties: { correlationData: Buffer.from(correlationData) } },
      (error) => {
        if (error) finish(new Error(`Dynamic Security publish failed: ${command.command}`));
      },
    );
  });
}

function subscribeToDynamicSecurityResponses(client) {
  return new Promise((resolve, reject) => {
    client.subscribe('$CONTROL/dynamic-security/v1/response', { qos: 1 }, (error) => {
      if (error) reject(new Error('Dynamic Security response subscription failed'));
      else resolve();
    });
  });
}

function createProbeIdentity() {
  const suffix = crypto.randomBytes(10).toString('hex');
  return {
    deviceId: `probe-${suffix}`,
    username: `dynsec-probe-${suffix}`,
    roleName: `role-dynsec-probe-${suffix}`,
    password: crypto.randomBytes(32).toString('base64url'),
  };
}

function makeReceiveResult(name, topicFilter, expectedAllowed, result) {
  const status = classifyReceiveResult(result, expectedAllowed);
  return {
    name,
    operation: 'subscribe+mensaje',
    target: topicFilter,
    expectedAllowed,
    status,
    passed: status === 'PASS',
    result: result?.kind || 'probe-error',
    detail: result?.detail || 'resultado inconcluso',
  };
}

async function runDesiredDeliveryCases(state, a, b, clientIdA, clientIdB) {
  const cases = [
    {
      name: 'A recibe desired propio',
      identity: a,
      filter: `ecotrack/+/${a.deviceId}/shadow/desired`,
      topic: `ecotrack/${clientIdA}/${a.deviceId}/shadow/desired`,
      payload: { key: 'measurement_interval', value: 30, version: 1 },
      expectedAllowed: true,
    },
    {
      name: 'A no recibe desired de B',
      identity: a,
      filter: `ecotrack/+/${b.deviceId}/shadow/desired`,
      topic: `ecotrack/${clientIdB}/${b.deviceId}/shadow/desired`,
      payload: { key: 'measurement_interval', value: 60, version: 1 },
      expectedAllowed: false,
    },
    {
      name: 'A recibe desired OTA propio',
      identity: a,
      filter: `ecotrack/+/${a.deviceId}/ota/desired`,
      topic: `ecotrack/0/${a.deviceId}/ota/desired`,
      payload: { test: true },
      expectedAllowed: true,
    },
    {
      name: 'A no recibe desired OTA de B',
      identity: a,
      filter: `ecotrack/+/${b.deviceId}/ota/desired`,
      topic: `ecotrack/0/${b.deviceId}/ota/desired`,
      payload: { test: true },
      expectedAllowed: false,
    },
  ];
  const results = [];
  if (!Number.isSafeInteger(clientIdA) || clientIdA < 1
      || !Number.isSafeInteger(clientIdB) || clientIdB < 1) {
    return cases.map((testCase) => makeReceiveResult(
      testCase.name,
      testCase.filter,
      testCase.expectedAllowed,
      { kind: 'probe-publish-failed', detail: 'client ids de prueba inválidos' },
    ));
  }

  let admin;
  let setupError = null;
  let cleanupFailed = false;
  const probe = createProbeIdentity();

  try {
    admin = await connectAdmin(state);
    if (!admin) throw new Error('Dynamic Security admin credentials are unavailable');
    await subscribeToDynamicSecurityResponses(admin);
    const aclDefinitions = buildProbeAclDefinitions({
      clientIdA,
      deviceIdA: a.deviceId,
      clientIdB,
      deviceIdB: b.deviceId,
    });

    await withTemporaryProbe({
      request: (command) => requestDynamicSecurity(admin, command),
      identity: probe,
      aclDefinitions,
      run: async (probeIdentity) => {
        const publisher = await connect(probeIdentity, state);
        const topicsToClear = new Set();
        const cleanupErrors = [];
        try {
          for (const testCase of cases) {
            topicsToClear.add(testCase.topic);
            const publishResult = await publishProbeMessage(
              publisher,
              testCase.topic,
              testCase.payload,
              true,
            );
            if (!publishResult.ok) {
              results.push(makeReceiveResult(
                testCase.name,
                testCase.filter,
                testCase.expectedAllowed,
                { kind: 'probe-publish-failed', detail: publishResult.detail },
              ));
              continue;
            }

            let subscriber;
            let receiveResult;
            try {
              subscriber = await connect(testCase.identity, state);
              receiveResult = await subscribeAndWait(subscriber, testCase.filter);
            } catch {
              receiveResult = {
                kind: 'connection-failed',
                detail: 'no se pudo establecer o mantener la conexión del suscriptor',
              };
            } finally {
              if (subscriber) subscriber.end(true);
            }
            results.push(makeReceiveResult(
              testCase.name,
              testCase.filter,
              testCase.expectedAllowed,
              receiveResult,
            ));
          }
        } finally {
          for (const topic of topicsToClear) {
            try {
              const clearResult = await publishProbeMessage(publisher, topic, '', true);
              if (!clearResult.ok) cleanupErrors.push(topic);
            } catch {
              cleanupErrors.push(topic);
            }
          }
          try {
            publisher.end(true);
          } catch {
            cleanupErrors.push('publisher-close');
          }
        }
        if (cleanupErrors.length > 0) {
          const error = new Error('Retained probe messages could not all be cleared');
          error.cleanupFailed = true;
          throw error;
        }
      },
    });
  } catch (error) {
    setupError = safeFailureDetail(error);
    cleanupFailed = error.cleanupFailed === true;
  } finally {
    if (admin) admin.end(true);
  }

  const completedNames = new Set(results.map((result) => result.name));
  for (const testCase of cases) {
    if (completedNames.has(testCase.name)) continue;
    results.push(makeReceiveResult(
      testCase.name,
      testCase.filter,
      testCase.expectedAllowed,
      { kind: 'probe-publish-failed', detail: setupError || 'sonda no ejecutada' },
    ));
  }
  if (setupError) {
    results.push({
      name: cleanupFailed ? 'Limpieza de sonda temporal' : 'Ejecución de sonda temporal',
      operation: 'Dynamic Security',
      target: 'topics sintéticos DYNSEC-A/B',
      expectedAllowed: true,
      status: 'INCONCLUSIVE',
      passed: false,
      result: 'probe-setup-failed',
      detail: setupError,
    });
  }
  return results;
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
    return { passed, result: 'rejected', detail: safeFailureDetail(error) };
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
  results.push(...await runDesiredDeliveryCases(
    state,
    a,
    b,
    clientIdA,
    clientIdB,
  ));
  if (Number.isInteger(clientIdA) && clientIdA > 0
      && Number.isInteger(clientIdB) && clientIdB > 0) {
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
  const statusOf = (result) => result.status || (result.passed ? 'PASS' : 'FAIL');
  const failed = results.some((result) => statusOf(result) === 'FAIL');
  const inconclusive = results.some((result) => statusOf(result) === 'INCONCLUSIVE');
  const report = [
    '# Dynamic Security Spike Report',
    '',
    `- Resultado: **${failed ? 'Fallido' : inconclusive ? 'Inconcluso' : 'Aprobado'}**`,
    `- Fecha: ${new Date().toISOString()}`,
    '- ACL estático: activo durante la prueba',
    '',
    '| Caso | Operación | Topic | Esperado | Salida real | Estado |',
    '|---|---|---|---|---|---|',
    ...results.map((result) => `| ${result.name} | ${result.operation} | \`${result.target}\` | ${result.expectedAllowed ? 'permitido' : 'rechazado'} | ${result.result} (${result.detail}) | ${statusOf(result)} |`),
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
  if (failed) process.exitCode = 1;
  else if (inconclusive) process.exitCode = 2;
}

main().catch((error) => {
  console.error(safeFailureDetail(error));
  process.exitCode = 1;
});
