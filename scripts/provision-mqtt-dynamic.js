const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mqtt = require('../backend/node_modules/mqtt');
const {
  deviceShadowAclDefinitions,
  deviceOtaAclDefinitions,
  findMissingAclDefinitions,
} = require('../backend/src/services/dynamicSecurity.service');

const repoRoot = path.resolve(__dirname, '..');
const envPath = process.env.DYNSEC_ENV_FILE || path.join(repoRoot, '.env');
const statePath = process.env.DYNSEC_STATE_FILE
  || path.join(os.tmpdir(), 'ecotrack-dynsec-test-clients.json');
const brokerUrl = process.env.DYNSEC_BROKER_URL || 'mqtts://localhost:8883';
const caPath = process.env.DYNSEC_CA_PATH
  || path.join(repoRoot, 'mosquitto', 'config', 'certs', 'ecotrack-ca.crt');
const clientNames = [
  { label: 'A', deviceId: process.env.DYNSEC_DEVICE_A || 'DYNSEC-A' },
  { label: 'B', deviceId: process.env.DYNSEC_DEVICE_B || 'DYNSEC-B' },
];
function readArgument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] || null : null;
}

const clientId = process.env.SHADOW_TEST_CLIENT_ID
  || readArgument('client-id')
  || null;
const aclOnly = process.argv.includes('--acl-only');
const dryRun = process.argv.includes('--dry-run');
const realDevices = (() => {
  const fromArg = process.argv
    .map((value, index) => process.argv[index - 1] === '--real-device' ? value : null)
    .filter(Boolean);
  const fromEnv = process.env.DYNSEC_REAL_DEVICES
    ? process.env.DYNSEC_REAL_DEVICES.split(',').map((value) => value.trim()).filter(Boolean)
    : [];
  return [...new Set([...fromArg, ...fromEnv])];
})();

if (process.argv.includes('--client-id') && !readArgument('client-id')) {
  throw new Error('Falta el valor de --client-id');
}

function readEnv(name) {
  const line = fs.readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .find((entry) => new RegExp(`^${name}=`).test(entry));
  if (!line) throw new Error(`Missing ${name} in ${envPath}`);
  return line.slice(name.length + 1).replace(/^(['"])(.*)\1$/, '$2');
}

function validateDeviceId(deviceId) {
  if (!/^[A-Za-z0-9_-]+$/.test(deviceId)) {
    throw new Error(`Invalid device id: ${deviceId}`);
  }
}

function randomPassword() {
  return crypto.randomBytes(32).toString('base64url');
}

function connect(options) {
  const client = mqtt.connect(brokerUrl, {
    ...options,
    ca: fs.readFileSync(caPath),
    rejectUnauthorized: true,
    protocolVersion: 5,
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MQTT connection timeout')), 10000);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`MQTT connection failed: ${error.message}`));
    });
  });
}

function request(client, command) {
  const correlationData = crypto.randomUUID();
  const payload = JSON.stringify({
    commands: [{ ...command }],
    correlationData,
  });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.removeListener('message', onMessage);
      reject(new Error(`Dynamic Security timeout: ${command.command}`));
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
        finish(new Error('Malformed dynamic-security response'));
        return;
      }
      const commandResponse = Array.isArray(response.responses)
        ? response.responses.find((item) => item.command === command.command)
        : null;
      const responseCorrelation = packet.properties?.correlationData?.toString()
        || response.correlationData;
      if (responseCorrelation && responseCorrelation !== correlationData) return;
      if (!commandResponse) return;
      if (commandResponse.error) {
        finish(new Error(`Dynamic Security rejected: ${command.command}`));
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

async function ensureRole(client, roleName, topic) {
  try {
    await request(client, { command: 'createRole', rolename: roleName });
  } catch (error) {
    if (!error.message.includes('rejected')) throw error;
  }
  try {
    await request(client, {
      command: 'addRoleACL',
      rolename: roleName,
      acltype: 'publishClientSend',
      topic,
      allow: true,
    });
  } catch (error) {
    if (!error.message.includes('rejected')) throw error;
  }
  for (const acl of [
    { topic: 'ecotrack/#', allow: false, priority: 0 },
    { topic, allow: true, priority: 10 },
  ]) {
    try {
      await request(client, {
        command: 'addRoleACL',
        rolename: roleName,
        acltype: 'subscribePattern',
        ...acl,
      });
    } catch (error) {
      if (!error.message.includes('rejected')) throw error;
    }
  }

}

async function ensureShadowRole(client, roleName, clientId, deviceId) {
  if (!Number.isInteger(Number(clientId)) || Number(clientId) < 1) {
    throw new Error('SHADOW_TEST_CLIENT_ID o --client-id debe ser un entero positivo');
  }

  try {
    await request(client, { command: 'createRole', rolename: roleName });
  } catch (error) {
    if (!error.message.includes('rejected')) throw error;
  }

  for (const acl of [
    ...deviceShadowAclDefinitions(deviceId),
    ...deviceOtaAclDefinitions(deviceId),
  ]) {
    await request(client, {
      command: 'addRoleACL',
      rolename: roleName,
      ...acl,
    });
  }
}

async function ensureClient(client, entry) {
  const username = `ecotrack-${entry.deviceId.toLowerCase()}`;
  const roleName = `role-${entry.deviceId}`;
  const password = randomPassword();
  const topic = `ecotrack/${entry.deviceId}/#`;
  validateDeviceId(entry.deviceId);
  await ensureRole(client, roleName, topic);
  await ensureShadowRole(client, roleName, clientId, entry.deviceId);
  try {
    await request(client, {
      command: 'createClient',
      username,
      password,
      roles: [{ rolename: roleName, priority: 1 }],
    });
  } catch (error) {
    if (!error.message.includes('rejected')) throw error;
    await request(client, { command: 'setClientPassword', username, password });
    try {
      await request(client, { command: 'addClientRole', username, rolename: roleName, priority: 1 });
    } catch (roleError) {
      if (!roleError.message.includes('rejected')) throw roleError;
    }
  }
  return {
    label: entry.label,
    deviceId: entry.deviceId,
    clientId: Number(clientId),
    username,
    password,
    topic,
  };
}

async function listRoles(client, requester = request) {
  const response = await requester(client, { command: 'listRoles' });
  return parseListRolesResponse(response);
}

async function getRoleAcls(client, roleName, requester = request) {
  const response = await requester(client, { command: 'getRole', rolename: roleName });
  return parseGetRoleAclsResponse(response);
}

function parseListRolesResponse(response) {
  if (Array.isArray(response?.data?.roles)) {
    return response.data.roles
      .map((role) => typeof role === 'string' ? role : role?.rolename)
      .filter(Boolean);
  }
  if (Array.isArray(response?.roles)) {
    return response.roles
      .map((role) => typeof role === 'string' ? role : role?.rolename)
      .filter(Boolean);
  }
  if (Array.isArray(response?.data)) {
    return response.data
      .map((role) => typeof role === 'string' ? role : role?.rolename)
      .filter(Boolean);
  }
  const keys = Object.keys(response || {}).sort().join(',');
  throw new Error(`Unrecognized listRoles response; command=listRoles; keys=${keys || 'none'}`);
}

function parseGetRoleAclsResponse(response) {
  if (Array.isArray(response?.data?.role?.acls)) return response.data.role.acls;
  if (Array.isArray(response?.role?.acls)) return response.role.acls;
  if (Array.isArray(response?.data?.acls)) return response.data.acls;
  if (Array.isArray(response?.acls)) return response.acls;
  const keys = Object.keys(response || {}).sort().join(',');
  throw new Error(`Unrecognized getRole response; command=getRole; keys=${keys || 'none'}`);
}

async function applyRealRoleAclDefinitions(
  client,
  roleName,
  deviceId,
  requiredAcls,
  options = {},
) {
  const log = options.log || console.log;
  const requester = options.requester || request;
  let existing;
  try {
    existing = await getRoleAcls(client, roleName, requester);
  } catch (error) {
    if (/Unrecognized getRole response/i.test(error.message)) throw error;
    log(`${roleName}: rol no encontrado, no se crea ni se modifican credenciales`);
    return { roleName, missing: [] };
  }
  const missing = findMissingAclDefinitions(existing, requiredAcls(deviceId));
  if (options.dryRun) {
    log(`${roleName}: ${missing.length === 0 ? 'sin cambios' : `agregaría ${missing.length} ACL`}`);
    for (const acl of missing) {
      log(`  ${acl.acltype} ${acl.allow ? 'allow' : 'deny'} ${acl.topic} priority=${acl.priority}`);
    }
    return { roleName, missing };
  }
  for (const acl of missing) {
    await requester(client, {
      command: 'addRoleACL',
      rolename: roleName,
      ...acl,
    });
  }
  log(`${roleName}: ${missing.length === 0 ? 'ya estaba actualizado' : `agregadas ${missing.length} ACL`}`);
  return { roleName, missing };
}

function applyRealRoleShadowAcls(client, roleName, deviceId, options = {}) {
  return applyRealRoleAclDefinitions(
    client,
    roleName,
    deviceId,
    deviceShadowAclDefinitions,
    options,
  );
}

function applyRealRoleOtaAcls(client, roleName, deviceId, options = {}) {
  return applyRealRoleAclDefinitions(
    client,
    roleName,
    deviceId,
    deviceOtaAclDefinitions,
    options,
  );
}

// Rollback: quitar solo las tres ACL de shadow con removeRoleACL usando el
// mismo rolename, acltype, topic, allow y priority. No ejecutar removeRoleACL
// sobre ecotrack/<dev>/lecturas ni sobre ecotrack/<dev>/#.
//
// Camino real: los roles role-ET-* los crea enrolamiento.service mediante
// dynamicSecurity.provisionDevice durante el enrolamiento inicial. Reclamar()
// asigna el dueño y crea el shadow, pero no crea ni reinicia credenciales MQTT;
// por eso un dispositivo reclamado y activo puede no tener rol/cliente si antes
// nunca fue enrolado. Este modo acl-only no crea esos roles ni clientes faltantes.
async function main() {
  const adminUser = readEnv('DYNSEC_ADMIN_USER');
  const adminPass = readEnv('DYNSEC_ADMIN_PASS');
  const admin = await connect({ username: adminUser, password: adminPass });
  try {
    await new Promise((resolve, reject) => {
      admin.subscribe('$CONTROL/dynamic-security/v1/response', { qos: 1 }, (error) => {
        if (error) reject(new Error('Could not subscribe to dynamic-security responses'));
        else resolve();
      });
    });
    if (aclOnly || dryRun) {
      let devices = realDevices;
      if (devices.length === 0) {
        const roleNames = await listRoles(admin);
        devices = roleNames
          .filter((roleName) => /^role-ET-.+/i.test(roleName))
          .map((roleName) => roleName.replace(/^role-/i, ''));
      }
      if (devices.length === 0) {
        console.log('No se encontraron roles reales role-ET-*.');
        return;
      }
      for (const deviceId of devices) {
        validateDeviceId(deviceId);
        await applyRealRoleOtaAcls(admin, `role-${deviceId}`, deviceId, { dryRun });
      }
      return;
    }
    const clients = [];
    for (const entry of clientNames) {
      clients.push(await ensureClient(admin, entry));
    }
    fs.writeFileSync(statePath, JSON.stringify({
      brokerUrl,
      caPath,
      clientId: clientId ? Number(clientId) : null,
      clients,
    }), { mode: 0o600 });
    console.log(`Provisioned dynamic-security clients A/B; credentials stored outside repo at ${statePath}`);
  } finally {
    admin.end(true);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  listRoles,
  getRoleAcls,
  parseListRolesResponse,
  parseGetRoleAclsResponse,
  applyRealRoleShadowAcls,
  applyRealRoleOtaAcls,
};
