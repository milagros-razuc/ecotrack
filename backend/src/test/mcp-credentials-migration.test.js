const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { withMcpTestDatabase, createUser } = require('./mcp-test-support');

test('la migración MCP es repetible y conserva el actor tenant de auditoría', async () => {
  await withMcpTestDatabase(async ({ pool }) => {
    const { rows: applied } = await pool.query(
      `SELECT 1 FROM schema_migrations WHERE version = '030_mcp_credentials'`,
    );
    assert.equal(applied.length, 1, 'run-migrations debe descubrir y registrar la versión 030');

    const migrationPath = path.resolve(__dirname, '../../migrations/030_mcp_credentials.sql');
    const migration = fs.readFileSync(migrationPath, 'utf8');

    await pool.query(migration);
    await pool.query(migration);

    const { rows: table } = await pool.query(
      `SELECT to_regclass('public.mcp_credentials') AS relation`,
    );
    assert.equal(table[0].relation, 'mcp_credentials');

    const { rows: columns } = await pool.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'mcp_credentials'`,
    );
    const columnNames = columns.map((row) => row.column_name);
    for (const column of [
      'id',
      'usuario_id',
      'cliente_id',
      'nombre',
      'secreto_hash',
      'prefijo',
      'creado_en',
      'vence_en',
      'revocada_en',
      'ultimo_uso',
    ]) {
      assert.ok(columnNames.includes(column), `Falta columna ${column}`);
    }

    const { rows: indexes } = await pool.query(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'mcp_credentials'`,
    );
    const indexNames = indexes.map((row) => row.indexname);
    assert.ok(indexNames.some((name) => name.includes('secreto_hash')));
    assert.ok(indexNames.some((name) => name.includes('usuario')));

    const { rows: foreignKeys } = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM pg_constraint
       WHERE conrelid = 'public.mcp_credentials'::regclass AND contype = 'f'`,
    );
    assert.equal(foreignKeys[0].count, 2);

    const { rows: actorChecks } = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM pg_constraint
       WHERE conrelid = 'public.auditoria'::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) ILIKE '%actor_tipo%'`,
    );
    assert.equal(actorChecks[0].count, 0);

    const user = await createUser(pool, 'admin');
    await pool.query(
      `INSERT INTO auditoria (cliente_id, usuario_id, actor_tipo, accion, entidad)
       VALUES ($1, $2, 'tenant', 'consulta_mcp', 'herramienta')`,
      [user.cliente_id, user.id],
    );
    const { rows: audit } = await pool.query(
      `SELECT actor_tipo
       FROM auditoria
       WHERE usuario_id = $1 AND accion = 'consulta_mcp'`,
      [user.id],
    );
    assert.equal(audit[0].actor_tipo, 'tenant');
  });
});
