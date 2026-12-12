const assert = require('node:assert/strict');
const test = require('node:test');
const { destinoPorRol, decidirAcceso } = require('./role-routing');

test('destinoPorRol resuelve el destino seguro según rol', () => {
  assert.equal(destinoPorRol('platform_admin'), 'plataforma.html');
  assert.equal(destinoPorRol('admin'), 'index.html');
  assert.equal(destinoPorRol('comun'), 'index.html');
  assert.equal(destinoPorRol(), 'index.html');
  assert.equal(destinoPorRol('desconocido'), 'index.html');
});

for (const rol of ['platform_admin', 'admin', 'comun']) {
  for (const pagina of ['plataforma', 'clientes', 'cliente']) {
    test(`decidirAcceso ${rol} en ${pagina} con sesión`, () => {
      const resultado = decidirAcceso({ rol, pagina, haySesion: true });
      const permitido = ['plataforma', 'clientes'].includes(pagina)
        ? rol === 'platform_admin'
        : rol !== 'platform_admin';

      assert.deepEqual(resultado, permitido
        ? { permitido: true }
        : { permitido: false, destino: destinoPorRol(rol) });
    });

    test(`decidirAcceso ${rol} en ${pagina} sin sesión`, () => {
      assert.deepEqual(
        decidirAcceso({ rol, pagina, haySesion: false }),
        { permitido: false, destino: 'login.html' },
      );
    });
  }
}

test('decidirAcceso no concede privilegios a un rol desconocido', () => {
  assert.deepEqual(
    decidirAcceso({ rol: 'desconocido', pagina: 'plataforma', haySesion: true }),
    { permitido: false, destino: 'index.html' },
  );
});

test('decidirAcceso reserva Usuarios y API Pública para admin', () => {
  for (const pagina of ['usuarios', 'api-keys']) {
    assert.deepEqual(decidirAcceso({ rol: 'admin', pagina, haySesion: true }), { permitido: true });
    assert.deepEqual(decidirAcceso({ rol: 'comun', pagina, haySesion: true }), {
      permitido: false,
      destino: 'index.html',
    });
    assert.deepEqual(decidirAcceso({ rol: 'platform_admin', pagina, haySesion: true }), {
      permitido: false,
      destino: 'plataforma.html',
    });
  }
});
