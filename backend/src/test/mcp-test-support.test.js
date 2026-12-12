const assert = require('node:assert/strict');
const test = require('node:test');
const { assertTestDatabasePort } = require('./mcp-test-support');

const originalMcpTestDatabasePort = process.env.MCP_TEST_DATABASE_PORT;

test.after(() => {
  if (originalMcpTestDatabasePort === undefined) {
    delete process.env.MCP_TEST_DATABASE_PORT;
  } else {
    process.env.MCP_TEST_DATABASE_PORT = originalMcpTestDatabasePort;
  }
});

test('MCP test database guard accepts the configured CI port 5433 only when it matches', () => {
  process.env.MCP_TEST_DATABASE_PORT = '5433';
  assert.doesNotThrow(() => assertTestDatabasePort('postgres://127.0.0.1:5433/ecotrack_test'));
  assert.throws(
    () => assertTestDatabasePort('postgres://127.0.0.1:5434/ecotrack_test'),
    /puerto 5433/,
  );
});

test('MCP test database guard defaults to local port 5434 and rejects 5432', () => {
  delete process.env.MCP_TEST_DATABASE_PORT;
  assert.doesNotThrow(() => assertTestDatabasePort('postgres://127.0.0.1:5434/ecotrack_test'));
  assert.throws(
    () => assertTestDatabasePort('postgres://127.0.0.1:5432/ecotrack_test'),
    /puerto 5434/,
  );
});

test('MCP test database guard rejects 5432 as its configured expected port', () => {
  process.env.MCP_TEST_DATABASE_PORT = '5432';
  assert.throws(
    () => assertTestDatabasePort('postgres://127.0.0.1:5432/ecotrack_test'),
    /5432 no está permitido/,
  );
});
