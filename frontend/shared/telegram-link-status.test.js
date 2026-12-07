const assert = require('node:assert/strict');
const test = require('node:test');
const { obtenerEstadoVinculacion } = require('./telegram-link-status');

test('CP-RF09 muestra Esperando /start con la cuenta regresiva del vencimiento', () => {
  const inicial = obtenerEstadoVinculacion({
    vinculado: false,
    vinculacionExpiraEn: '2026-12-07T12:10:00.000Z',
  }, Date.parse('2026-12-07T12:00:00.000Z'));
  assert.equal(inicial.segundosRestantes, 600);
  assert.equal(inicial.cuentaRegresiva, '10:00');

  const estado = obtenerEstadoVinculacion({
    vinculado: false,
    vinculacionExpiraEn: '2026-12-07T12:10:00.000Z',
  }, Date.parse('2026-12-07T12:00:01.000Z'));

  assert.deepEqual(estado, {
    estado: 'Esperando /start',
    segundosRestantes: 599,
    cuentaRegresiva: '09:59',
  });
});

test('CP-RF09 muestra Vinculado aunque exista una expiración pasada', () => {
  const estado = obtenerEstadoVinculacion({
    vinculado: true,
    vinculacionExpiraEn: '2026-12-07T11:59:00.000Z',
  }, Date.parse('2026-12-07T12:00:00.000Z'));

  assert.deepEqual(estado, {
    estado: 'Vinculado',
    segundosRestantes: 0,
    cuentaRegresiva: '',
  });
});

test('CP-RF09 vuelve a Sin vincular cuando el código venció o no existe', () => {
  for (const vinculacionExpiraEn of [null, '2026-12-07T11:59:00.000Z']) {
    assert.deepEqual(obtenerEstadoVinculacion({
      vinculado: false,
      vinculacionExpiraEn,
    }, Date.parse('2026-12-07T12:00:00.000Z')), {
      estado: 'Sin vincular',
      segundosRestantes: 0,
      cuentaRegresiva: '',
    });
  }
});
