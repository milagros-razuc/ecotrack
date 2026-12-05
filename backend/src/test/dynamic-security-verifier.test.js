const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildProbeAclDefinitions,
  classifyReceiveResult,
  mqttTopicMatchesFilter,
  safeFailureDetail,
  withTemporaryProbe,
} = require('../../../scripts/dynamic-security-verifier.helpers');

test('la sonda solo puede publicar en los cuatro desired sintéticos de A y B', () => {
  assert.deepEqual(
    buildProbeAclDefinitions({
      clientIdA: 7,
      deviceIdA: 'DYNSEC-A',
      clientIdB: 8,
      deviceIdB: 'DYNSEC-B',
    }),
    [
      {
        acltype: 'publishClientSend',
        topic: 'ecotrack/7/DYNSEC-A/shadow/desired',
        allow: true,
        priority: 10,
      },
      {
        acltype: 'publishClientSend',
        topic: 'ecotrack/8/DYNSEC-B/shadow/desired',
        allow: true,
        priority: 10,
      },
      {
        acltype: 'publishClientSend',
        topic: 'ecotrack/0/DYNSEC-A/ota/desired',
        allow: true,
        priority: 10,
      },
      {
        acltype: 'publishClientSend',
        topic: 'ecotrack/0/DYNSEC-B/ota/desired',
        allow: true,
        priority: 10,
      },
    ],
  );
});

test('la sonda rechaza ids no sintéticos o client ids inválidos', () => {
  assert.throws(() => buildProbeAclDefinitions({
    clientIdA: 7,
    deviceIdA: 'ET-REAL-DEVICE',
    clientIdB: 8,
    deviceIdB: 'DYNSEC-B',
  }));
  assert.throws(() => buildProbeAclDefinitions({
    clientIdA: 0,
    deviceIdA: 'DYNSEC-A',
    clientIdB: 8,
    deviceIdB: 'DYNSEC-B',
  }));
});

test('matching MQTT aplica + al topic concreto, no igualdad literal', () => {
  assert.equal(
    mqttTopicMatchesFilter(
      'ecotrack/+/DYNSEC-A/ota/desired',
      'ecotrack/0/DYNSEC-A/ota/desired',
    ),
    true,
  );
  assert.equal(
    mqttTopicMatchesFilter(
      'ecotrack/+/DYNSEC-A/ota/desired',
      'ecotrack/0/DYNSEC-B/ota/desired',
    ),
    false,
  );
});

test('el rechazo de autorización en SUBSCRIBE cuenta como PASS para B ajeno', () => {
  assert.equal(
    classifyReceiveResult({
      kind: 'subscribe-rejected',
      authorizationRejected: true,
    }, false),
    'PASS',
  );
});

test('solo el rechazo de autorización cuenta como aislamiento; falta de entrega y otros errores son inconclusos', () => {
  assert.equal(
    classifyReceiveResult({ kind: 'subscribe-denied' }, false),
    'INCONCLUSIVE',
  );
  assert.equal(
    classifyReceiveResult({ kind: 'granted-not-delivered' }, false),
    'INCONCLUSIVE',
  );
  assert.equal(
    classifyReceiveResult({
      kind: 'subscribe-rejected',
      authorizationRejected: false,
    }, false),
    'INCONCLUSIVE',
  );
  assert.equal(
    classifyReceiveResult({ kind: 'connection-failed' }, false),
    'INCONCLUSIVE',
  );
  assert.equal(
    classifyReceiveResult({ kind: 'subscribe-timeout' }, false),
    'INCONCLUSIVE',
  );
});

test('un fallo del publish es inconcluso, nunca resultado de aislamiento', () => {
  assert.equal(
    classifyReceiveResult({ kind: 'probe-publish-failed' }, false),
    'INCONCLUSIVE',
  );
  assert.equal(
    classifyReceiveResult({ kind: 'probe-publish-failed' }, true),
    'INCONCLUSIVE',
  );
});

test('el detalle de error del verificador nunca expone credenciales o tokens', () => {
  const detail = safeFailureDetail(new Error(
    'password=secret token=download-token sha256=private-hash',
  ));
  assert.equal(detail, 'falló una operación del verificador');
  assert.doesNotMatch(detail, /secret|download-token|private-hash/);
});

test('la sonda elimina cliente y rol aunque falle la verificación', async () => {
  const commands = [];
  const identity = {
    username: 'probe-user',
    password: 'probe-password',
    roleName: 'probe-role',
  };

  await assert.rejects(
    withTemporaryProbe({
      request: async (command) => {
        commands.push(command.command);
        return {};
      },
      identity,
      aclDefinitions: [],
      run: async () => {
        throw new Error('probe test failure');
      },
    }),
    /probe test failure/,
  );

  assert.deepEqual(commands, [
    'createRole',
    'createClient',
    'deleteClient',
    'deleteRole',
  ]);
});
