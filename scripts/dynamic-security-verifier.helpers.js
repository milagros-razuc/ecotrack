function buildProbeAclDefinitions({ clientIdA, deviceIdA, clientIdB, deviceIdB }) {
  if (!Number.isSafeInteger(clientIdA) || clientIdA < 1
      || !Number.isSafeInteger(clientIdB) || clientIdB < 1
      || deviceIdA !== 'DYNSEC-A' || deviceIdB !== 'DYNSEC-B') {
    throw new Error('Probe topics must use synthetic DYNSEC-A/B identities');
  }

  return [
    `ecotrack/${clientIdA}/${deviceIdA}/shadow/desired`,
    `ecotrack/${clientIdB}/${deviceIdB}/shadow/desired`,
    `ecotrack/0/${deviceIdA}/ota/desired`,
    `ecotrack/0/${deviceIdB}/ota/desired`,
  ].map((topic) => ({
    acltype: 'publishClientSend',
    topic,
    allow: true,
    priority: 10,
  }));
}

function mqttTopicMatchesFilter(filter, topic) {
  const filterLevels = filter.split('/');
  const topicLevels = topic.split('/');

  if (topicLevels[0].startsWith('$')
      && (filterLevels[0] === '+' || filterLevels[0] === '#')) {
    return false;
  }

  for (let index = 0; index < filterLevels.length; index += 1) {
    const filterLevel = filterLevels[index];
    if (filterLevel === '#') {
      return index === filterLevels.length - 1;
    }
    if (filterLevel.includes('#') || filterLevel.includes('+') && filterLevel !== '+') {
      return false;
    }
    if (index >= topicLevels.length) return false;
    if (filterLevel !== '+' && filterLevel !== topicLevels[index]) return false;
  }

  return filterLevels.length === topicLevels.length;
}

function classifyReceiveResult(result, expectedAllowed) {
  if (!result || result.kind === 'probe-publish-failed') return 'INCONCLUSIVE';

  const authRejected = (result.kind === 'subscribe-rejected'
    || result.kind === 'subscribe-denied')
    && result.authorizationRejected === true;

  if (expectedAllowed) {
    if (result.kind === 'delivered') return 'PASS';
    if (authRejected) return 'FAIL';
    return 'INCONCLUSIVE';
  }

  if (result.kind === 'delivered') return 'FAIL';
  if (authRejected) return 'PASS';
  return 'INCONCLUSIVE';
}

function safeFailureDetail(error) {
  return error && error.cleanupFailed === true
    ? 'falló la limpieza de la sonda temporal'
    : 'falló una operación del verificador';
}

async function withTemporaryProbe({ request, identity, aclDefinitions, run }) {
  let roleMayExist = false;
  let clientMayExist = false;
  let result;
  let operationError;
  const cleanupErrors = [];

  try {
    roleMayExist = true;
    await request({ command: 'createRole', rolename: identity.roleName });
    for (const acl of aclDefinitions) {
      await request({
        command: 'addRoleACL',
        rolename: identity.roleName,
        ...acl,
      });
    }
    clientMayExist = true;
    await request({
      command: 'createClient',
      username: identity.username,
      password: identity.password,
      roles: [{ rolename: identity.roleName, priority: 1 }],
    });
    result = await run(identity);
  } catch (error) {
    operationError = error;
  }

  if (clientMayExist) {
    try {
      await request({ command: 'deleteClient', username: identity.username });
    } catch (error) {
      if (error.notFound !== true) cleanupErrors.push(error);
    }
  }
  if (roleMayExist) {
    try {
      await request({ command: 'deleteRole', rolename: identity.roleName });
    } catch (error) {
      if (error.notFound !== true) cleanupErrors.push(error);
    }
  }

  if (cleanupErrors.length > 0) {
    const errors = operationError ? [operationError, ...cleanupErrors] : cleanupErrors;
    const error = new AggregateError(errors, 'Temporary probe cleanup failed');
    error.cleanupFailed = true;
    throw error;
  }
  if (operationError) throw operationError;
  return result;
}

module.exports = {
  buildProbeAclDefinitions,
  classifyReceiveResult,
  mqttTopicMatchesFilter,
  safeFailureDetail,
  withTemporaryProbe,
};
