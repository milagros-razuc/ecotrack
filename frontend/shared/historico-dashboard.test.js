const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('CP-RF07 mantiene ejes desde cero y dibuja una serie independiente por dispositivo', () => {
  const htmlPath = path.resolve(__dirname, '../historico.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1]);
  const charts = [];

  class FakeChart {
    constructor(context, config) {
      this.config = config;
      this.data = config.data;
      this.options = config.options;
      charts.push(this);
    }

    update() {}
  }

  const context = {
    Chart: FakeChart,
    document: {
      getElementById: () => ({ getContext: () => ({}) }),
    },
    window: { addEventListener() {} },
    initShell: () => new Promise(() => {}),
    coloresTema: () => ({
      primary: '#111111',
      primaryFill: '#11111133',
      secondary: '#222222',
      tertiary: '#333333',
      tertiaryFill: '#33333333',
      surface: '#ffffff',
      text: '#000000',
      border: '#cccccc',
      grid: '#eeeeee',
      mutedText: '#666666',
    }),
  };

  assert.ok(inlineScripts.length > 0);
  inlineScripts.forEach((script) => new vm.Script(script).runInNewContext(context));
  context.initCharts();

  assert.equal(charts[0].options.scales.y.min, undefined);
  assert.equal(charts[1].options.scales.y.min, 0);
  assert.equal(charts[2].options.scales.y.min, 0);

  context.actualizarGrafico(charts[0], [
    { periodo: '2026-12-01 12:00:00', dispositivo_codigo: 'ET-A', temperatura_avg: '20' },
    { periodo: '2026-12-01 12:00:00', dispositivo_codigo: 'ET-B', temperatura_avg: '30' },
    { periodo: '2026-12-01 13:00:00', dispositivo_codigo: 'ET-A', temperatura_avg: '22' },
  ], 'temperatura_avg', 'hour');

  assert.deepEqual(Array.from(charts[0].data.labels), ['12:00 01/12', '13:00 01/12']);
  assert.equal(charts[0].data.datasets.length, 2);
  assert.deepEqual(Array.from(charts[0].data.datasets[0].data), [20, 22]);
  assert.deepEqual(Array.from(charts[0].data.datasets[1].data), [30, null]);
});
