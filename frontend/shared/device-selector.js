(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackDeviceSelectorCore = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const TODOS = '__all__';

  function dispositivosActivos(dispositivos) {
    return Array.isArray(dispositivos)
      ? dispositivos.filter(dispositivo => dispositivo
        && dispositivo.codigo
        && dispositivo.activo !== false)
      : [];
  }

  function normalizarBusqueda(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase();
  }

  function filtrarDispositivos(dispositivos, query) {
    const termino = normalizarBusqueda(query).trim();
    const activos = dispositivosActivos(dispositivos);
    if (!termino) return activos;

    return activos.filter(dispositivo => [
      dispositivo.codigo,
      dispositivo.nombre,
      dispositivo.ubicacion,
    ].some(value => normalizarBusqueda(value).includes(termino)));
  }

  function agruparPorUbicacion(dispositivos, query) {
    const grupos = new Map();
    filtrarDispositivos(dispositivos, query).forEach(dispositivo => {
      const ubicacion = String(dispositivo.ubicacion || '').trim() || 'Sin ubicación';
      if (!grupos.has(ubicacion)) grupos.set(ubicacion, []);
      grupos.get(ubicacion).push(dispositivo);
    });

    return [...grupos.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
      .map(([ubicacion, items]) => ({
        ubicacion,
        dispositivos: items.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es')),
      }));
  }

  function construirOpciones(dispositivos, query, permitirTodos) {
    const termino = normalizarBusqueda(query).trim();
    const resultado = [];
    if (permitirTodos && (!termino || normalizarBusqueda('Todos los dispositivos').includes(termino))) {
      resultado.push({ tipo: 'todos', codigo: TODOS, titulo: 'Todos los dispositivos' });
    }

    agruparPorUbicacion(dispositivos, query).forEach(grupo => {
      resultado.push({ tipo: 'grupo', ubicacion: grupo.ubicacion });
      grupo.dispositivos.forEach(dispositivo => {
        resultado.push({
          tipo: 'dispositivo',
          codigo: dispositivo.codigo,
          titulo: dispositivo.codigo,
          detalle: dispositivo.nombre || '',
        });
      });
    });
    return resultado;
  }

  function resolverSeleccion(dispositivos, guardado, permitirTodos, fallback) {
    const activos = dispositivosActivos(dispositivos);
    const existe = codigo => activos.some(dispositivo => dispositivo.codigo === codigo);

    if (permitirTodos && guardado === TODOS) return TODOS;
    if (existe(guardado)) return guardado;
    if (permitirTodos && fallback === TODOS) return TODOS;
    if (existe(fallback)) return fallback;
    return permitirTodos ? TODOS : activos[0]?.codigo || '';
  }

  function clavePreferencia(clienteId) {
    return clienteId ? `ecotrack.dispositivo.seleccion.${clienteId}` : null;
  }

  function leerPreferencia(storage, clienteId) {
    const clave = clavePreferencia(clienteId);
    return clave ? storage.getItem(clave) : null;
  }

  function guardarPreferencia(storage, clienteId, codigo) {
    const clave = clavePreferencia(clienteId);
    if (!clave || !codigo) return false;
    storage.setItem(clave, codigo);
    return true;
  }

  return {
    TODOS,
    dispositivosActivos,
    filtrarDispositivos,
    agruparPorUbicacion,
    construirOpciones,
    resolverSeleccion,
    clavePreferencia,
    leerPreferencia,
    guardarPreferencia,
  };
});
