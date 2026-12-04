const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createDynamicSecurityService,
  requestCommand,
  RESPONSE_TOPIC,
  deviceShadowAclDefinitions,
  deviceOtaAclDefinitions,
  findMissingAclDefinitions,
} = require('../services/dynamicSecurity.service');
const {
  listRoles,
  getRoleAcls,
  parseListRolesResponse,
  parseGetRoleAclsResponse,
  applyRealRoleShadowAcls,
  applyRealRoleOtaAcls,
} = require('../../../scripts/provision-mqtt-dynamic');

function createService(request) {
  return createDynamicSecurityService({
    connect: async () => ({
      subscribe(_topic, _options, callback) { callback(); },
      unsubscribe() {},
      end() {},
    }),
    request,
  });
}

const identity = {
  username: 'ecotrack-device-a',
  roleName: 'role-DEVICE-A',
};

test('requestCommand interpreta la respuesta dynsec real con correlationData MQTT', async () => {
  const client = {
    on(_event, listener) {
      this.listener = listener;
    },
    removeListener() {},
    publish(_topic, payload, options, callback) {
      const request = JSON.parse(payload);
      assert.equal(request.commands[0].command, 'deleteClient');
      const correlation = options.properties.correlationData;
      queueMicrotask(() => this.listener(
        RESPONSE_TOPIC,
        Buffer.from(JSON.stringify({
          responses: [{ command: 'deleteClient', success: true }],
        })),
        { properties: { correlationData: correlation } },
      ));
      callback();
    },
  };

  const response = await requestCommand(client, {
    command: 'deleteClient',
    username: identity.username,
  });

  assert.deepEqual(response, { command: 'deleteClient', success: true });
});

test('requestCommand convierte error dynsec real en rechazo sin devolver su detalle', async () => {
  const client = {
    on(_event, listener) {
      this.listener = listener;
    },
    removeListener() {},
    publish(_topic, payload, options, callback) {
      const correlation = options.properties.correlationData;
      queueMicrotask(() => this.listener(
        RESPONSE_TOPIC,
        Buffer.from(JSON.stringify({
          responses: [{
            command: JSON.parse(payload).commands[0].command,
            error: { code: 'AUTH', message: 'password=secret-value' },
          }],
        })),
        { properties: { correlationData: correlation } },
      ));
      callback();
    },
  };

  await assert.rejects(
    requestCommand(client, { command: 'deleteClient', username: identity.username }),
    (error) => {
      assert.equal(error.message, 'dynamic-security command rejected: {"code":"AUTH","message":"password=secret-value"}');
      return true;
    },
  );
});

test('provisionDevice agrega permiso de publicación para lecturas propias', async () => {
  const commands = [];
  const dynamic = createService(async (_client, command) => {
    commands.push(command);
    return {};
  });

  await dynamic.provisionDevice({
    deviceId: 'DEVICE-A',
    password: 'synthetic-password',
  });

  assert.ok(commands.some((command) =>
    command.command === 'addRoleACL'
    && command.acltype === 'publishClientSend'
    && command.topic === 'ecotrack/DEVICE-A/lecturas'
    && command.allow === true
  ));
  assert.equal(commands.some((command) => command.topic === 'ecotrack/DEVICE-A/firmware'), false);
});

test('provisionDevice separa shadow desired/reportado sin quitar lecturas', async () => {
  const commands = [];
  const dynamic = createService(async (_client, command) => {
    commands.push(command);
    return {};
  });

  await dynamic.provisionDevice({
    deviceId: 'DEVICE-A',
    password: 'synthetic-password',
  });

  assert.ok(commands.some((command) =>
    command.command === 'addRoleACL'
    && command.acltype === 'subscribePattern'
    && command.topic === 'ecotrack/+/' + 'DEVICE-A/shadow/desired'
    && command.allow === true
    && command.priority === 10
  ));
  assert.ok(commands.some((command) =>
    command.command === 'addRoleACL'
    && command.acltype === 'publishClientSend'
    && command.topic === 'ecotrack/+/' + 'DEVICE-A/shadow/reported'
    && command.allow === true
    && command.priority === 10
  ));
  assert.ok(commands.some((command) =>
    command.command === 'addRoleACL'
    && command.acltype === 'publishClientSend'
    && command.topic === 'ecotrack/+/' + 'DEVICE-A/shadow/desired'
    && command.allow === false
  ));
  assert.ok(commands.some((command) =>
    command.command === 'addRoleACL'
    && command.acltype === 'publishClientSend'
    && command.topic === 'ecotrack/DEVICE-A/lecturas'
    && command.allow === true
  ));
});

test('definición compartida asigna shadow propio con prioridad 10 y no cubre otro dispositivo', () => {
  const acls = deviceShadowAclDefinitions('DEVICE-A');
  assert.deepEqual(acls, [
    {
      acltype: 'publishClientSend',
      topic: 'ecotrack/+/' + 'DEVICE-A/shadow/reported',
      allow: true,
      priority: 10,
    },
    {
      acltype: 'subscribePattern',
      topic: 'ecotrack/+/' + 'DEVICE-A/shadow/desired',
      allow: true,
      priority: 10,
    },
    {
      acltype: 'publishClientSend',
      topic: 'ecotrack/+/' + 'DEVICE-A/shadow/desired',
      allow: false,
      priority: 20,
    },
  ]);
  assert.equal(acls.some((acl) => acl.topic.includes('DEVICE-B')), false);
  assert.equal(acls.some((acl) => acl.topic === 'ecotrack/#'), false);
});

test('ACL OTA define permisos exactos de reported, desired, recepción y deny', () => {
  assert.deepEqual(deviceOtaAclDefinitions('DEVICE-A'), [
    {
      acltype: 'publishClientSend',
      topic: 'ecotrack/+/DEVICE-A/ota/reported',
      allow: true,
      priority: 10,
    },
    {
      acltype: 'subscribePattern',
      topic: 'ecotrack/+/DEVICE-A/ota/desired',
      allow: true,
      priority: 10,
    },
    {
      acltype: 'publishClientReceive',
      topic: 'ecotrack/+/DEVICE-A/ota/desired',
      allow: true,
      priority: 10,
    },
    {
      acltype: 'publishClientSend',
      topic: 'ecotrack/+/DEVICE-A/ota/desired',
      allow: false,
      priority: 20,
    },
  ]);
});

test('ACL OTA rechaza deviceId con comodines o separadores', () => {
  for (const deviceId of ['DEVICE/A', 'DEVICE+', 'DEVICE#', '../DEVICE']) {
    assert.throws(() => deviceOtaAclDefinitions(deviceId), /invalid device id/);
  }
});

test('provisionDevice agrega ACL OTA además de las ACL shadow', async () => {
  const commands = [];
  const dynamic = createService(async (_client, command) => {
    commands.push(command);
    return {};
  });

  await dynamic.provisionDevice({
    deviceId: 'DEVICE-A',
    password: 'synthetic-password',
  });

  const actualOtaAcls = commands
    .filter((command) => command.command === 'addRoleACL'
      && command.topic.includes('/ota/'))
    .map(({ command: _command, rolename: _roleName, ...acl }) => acl);
  assert.deepEqual(actualOtaAcls, deviceOtaAclDefinitions('DEVICE-A'));
});

test('findMissingAclDefinitions aplica dos veces sin duplicar', () => {
  const required = deviceShadowAclDefinitions('DEVICE-A');
  const first = findMissingAclDefinitions([], required);
  assert.equal(first.length, 3);
  const second = findMissingAclDefinitions([
    ...required,
  ], required);
  assert.equal(second.length, 0);
});

test('listRoles lee data.roles y distingue respuesta desconocida', async () => {
  const fakeClient = {};
  const roles = await listRoles(fakeClient, async () => ({
    data: {
      roles: [
        { rolename: 'role-ET-974XQNAHDYVX' },
        { rolename: 'role-ET-5DBCSUFEVT2E' },
      ],
      totalCount: 2,
    },
  }));
  assert.deepEqual(roles, [
    'role-ET-974XQNAHDYVX',
    'role-ET-5DBCSUFEVT2E',
  ]);
  assert.deepEqual(parseListRolesResponse({ data: { roles: [] } }), []);
  await assert.rejects(
    listRoles(fakeClient, async () => ({ unexpected: { values: [] } })),
    /Unrecognized listRoles response; command=listRoles/,
  );
});

test('getRoleAcls lee data.role.acls y distingue respuesta desconocida', async () => {
  const fakeClient = {};
  const acls = await getRoleAcls(fakeClient, 'role-ET-974XQNAHDYVX', async () => ({
    data: {
      role: {
        rolename: 'role-ET-974XQNAHDYVX',
        acls: [
          {
            acltype: 'subscribePattern',
            topic: 'ecotrack/+/' + '974XQNAHDYVX' + '/shadow/desired',
            allow: true,
            priority: 10,
          },
        ],
      },
    },
  }));
  assert.deepEqual(acls, [
    {
      acltype: 'subscribePattern',
      topic: 'ecotrack/+/' + '974XQNAHDYVX' + '/shadow/desired',
      allow: true,
      priority: 10,
    },
  ]);
  assert.deepEqual(parseGetRoleAclsResponse({ data: { role: { acls: [] } } }), []);
  await assert.rejects(
    getRoleAcls(fakeClient, 'role-ET-974XQNAHDYVX', async () => ({
      unexpected: { role: 'shape' },
    })),
    /Unrecognized getRole response; command=getRole/,
  );
});

test('dry-run no agrega ACL ya presentes', () => {
  const required = deviceShadowAclDefinitions('ET-974XQNAHDYVX');
  const existing = [...required];
  assert.deepEqual(
    findMissingAclDefinitions(existing, required),
    [],
  );
});

test('applyRealRoleShadowAcls dry-run reporta sin cambios y rechaza respuesta desconocida', async () => {
  const required = deviceShadowAclDefinitions('ET-974XQNAHDYVX');
  const result = await applyRealRoleShadowAcls(
    {},
    'role-ET-974XQNAHDYVX',
    'ET-974XQNAHDYVX',
    {
      dryRun: true,
      requester: async () => ({
        data: {
          role: {
            rolename: 'role-ET-974XQNAHDYVX',
            acls: required,
          },
        },
      }),
    },
  );
  assert.equal(result.missing.length, 0);

  await assert.rejects(
    applyRealRoleShadowAcls(
      {},
      'role-ET-974XQNAHDYVX',
      'ET-974XQNAHDYVX',
      {
        dryRun: true,
        requester: async () => ({ unexpected: true }),
      },
    ),
    /Unrecognized getRole response; command=getRole/,
  );
});

test('--acl-only agrega ACL OTA faltantes, es idempotente y no modifica shadow', async () => {
  const shadowAcls = deviceShadowAclDefinitions('ET-974XQNAHDYVX');
  const otaAcls = deviceOtaAclDefinitions('ET-974XQNAHDYVX');
  const existing = [shadowAcls[0], shadowAcls[2], otaAcls[0]];
  const existingShadow = existing.filter((acl) => acl.topic.includes('/shadow/'));
  const addedCommands = [];
  const logs = [];
  const previousLog = console.log;
  console.log = (...values) => logs.push(values.join(' '));
  const requester = async (_client, command) => {
    if (command.command === 'getRole') {
      return { data: { role: { acls: [...existing] } } };
    }
    addedCommands.push(command);
    existing.push({
      acltype: command.acltype,
      topic: command.topic,
      allow: command.allow,
      priority: command.priority,
    });
    return {};
  };
  try {
    const first = await applyRealRoleOtaAcls(
      {},
      'role-ET-974XQNAHDYVX',
      'ET-974XQNAHDYVX',
      { requester },
    );
    const second = await applyRealRoleOtaAcls(
      {},
      'role-ET-974XQNAHDYVX',
      'ET-974XQNAHDYVX',
      { requester },
    );

    assert.equal(first.missing.length, 3);
    assert.equal(second.missing.length, 0);
    assert.deepEqual(
      addedCommands.map(({ command: _command, rolename: _roleName, ...acl }) => acl),
      otaAcls.slice(1),
    );
    assert.deepEqual(
      existing.filter((acl) => acl.topic.includes('/shadow/')),
      existingShadow,
    );
    assert.equal(addedCommands.some((command) =>
      ['createRole', 'createClient', 'setClientPassword', 'addClientRole']
        .includes(command.command)), false);
    assert.equal(logs.join('\n').includes('synthetic-password'), false);
  } finally {
    console.log = previousLog;
  }
});

test('--acl-only omite roles inexistentes sin crear roles ni credenciales', async () => {
  const commands = [];
  const result = await applyRealRoleOtaAcls(
    {},
    'role-ET-974XQNAHDYVX',
    'ET-974XQNAHDYVX',
    {
      requester: async (_client, command) => {
        commands.push(command.command);
        throw new Error('role does not exist');
      },
      log() {},
    },
  );

  assert.deepEqual(commands, ['getRole']);
  assert.deepEqual(result.missing, []);
});

test('--acl-only no incluye credenciales, secretos ni hashes en comandos o salida', async () => {
  const output = [];
  const previousLog = console.log;
  console.log = (...values) => output.push(values.join(' '));
  const commands = [];
  try {
    await applyRealRoleOtaAcls(
      {},
      'role-ET-974XQNAHDYVX',
      'ET-974XQNAHDYVX',
      {
        requester: async (_client, command) => {
          commands.push(command);
          if (command.command === 'getRole') {
            return { data: { role: { acls: [] } } };
          }
          return {};
        },
      },
    );
  } finally {
    console.log = previousLog;
  }

  const rendered = JSON.stringify({ output, commands });
  for (const sensitiveValue of [
    'synthetic-password',
    'synthetic-device-secret',
    'synthetic-sha256-hash',
  ]) {
    assert.equal(rendered.includes(sensitiveValue), false);
  }
  assert.equal(commands.some((command) =>
    Object.keys(command).some((key) => /password|secret|hash|token/i.test(key))), false);
});

test('removeDevice borra el rol si el cliente ya no existe', async () => {
  const commands = [];
  const dynamic = createService(async (_client, command) => {
    commands.push(command.command);
    if (command.command === 'deleteClient') throw new Error('client does not exist');
    return {};
  });

  await dynamic.removeDevice(identity);

  assert.deepEqual(commands, ['deleteClient', 'deleteRole']);
});

test('removeDevice tolera cliente y rol inexistentes', async () => {
  const commands = [];
  const dynamic = createService(async (_client, command) => {
    commands.push(command.command);
    throw new Error(`${command.command === 'deleteClient' ? 'client' : 'role'} does not exist`);
  });

  await dynamic.removeDevice(identity);

  assert.deepEqual(commands, ['deleteClient', 'deleteRole']);
});

test('removeDevice propaga un error real de dynamic-security', async () => {
  const commands = [];
  const dynamic = createService(async (_client, command) => {
    commands.push(command.command);
    if (command.command === 'deleteClient') throw new Error('authorization denied');
    return {};
  });

  await assert.rejects(
    dynamic.removeDevice(identity),
    { message: 'authorization denied' },
  );
  assert.deepEqual(commands, ['deleteClient', 'deleteRole']);
});
