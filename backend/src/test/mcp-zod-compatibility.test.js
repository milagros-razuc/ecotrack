const assert = require('node:assert/strict');
const test = require('node:test');
const sharedZod = require('zod');
const isolatedZod = require('zod4');
const { crearMcpCredentialSchema } = require('../schemas');
const { estadoDispositivosSchema } = require('../mcp.schemas');

test('Zod compartido permanece en 3.x y los esquemas MCP usan el alias 4.6.7 aislado', () => {
  assert.equal(require('zod/package.json').version, '3.25.76');
  assert.equal(require('zod4/package.json').version, '4.6.7');
  assert.notEqual(require.resolve('zod'), require.resolve('zod4'));

  assert.equal(crearMcpCredentialSchema instanceof sharedZod.ZodObject, true);
  assert.equal(estadoDispositivosSchema instanceof isolatedZod.ZodObject, true);
  assert.equal(estadoDispositivosSchema instanceof sharedZod.ZodObject, false);
  assert.equal(estadoDispositivosSchema.safeParse({}).success, true);
  assert.equal(estadoDispositivosSchema.safeParse({ cliente_id: 1 }).success, false);
  assert.deepEqual(
    crearMcpCredentialSchema.safeParse({ nombre: 'Claude personal' }).data,
    { nombre: 'Claude personal', dias_vigencia: 90 },
  );
});
