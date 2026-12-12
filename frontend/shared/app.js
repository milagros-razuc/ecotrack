// ─── Config y sesión (comunes a todas las páginas) ───────────────────────
const API = '';

function leerDatoLocalStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.warn(`No se pudo leer ${key} del almacenamiento local:`, error);
    return null;
  }
}

function borrarDatoLocalStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    console.warn(`No se pudo borrar ${key} del almacenamiento local:`, error);
  }
}

const token = leerDatoLocalStorage('ecotrack_token');
const nombre = leerDatoLocalStorage('ecotrack_nombre') || 'Usuario';
const username = leerDatoLocalStorage('ecotrack_username') || '';
const rol = leerDatoLocalStorage('ecotrack_rol') || 'comun';
const esAdmin = rol === 'admin';
const esPlatformAdmin = rol === 'platform_admin';
const iniciales = nombre.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
const paginaGuard = document.body.dataset.page;
const accesoGuard = token && paginaGuard
  ? window.ecotrackRoleRouting.decidirAcceso({ rol, pagina: paginaGuard, haySesion: true })
  : null;
window.ecotrackAccesoDenegado = !token || Boolean(accesoGuard && !accesoGuard.permitido);
if (!token) {
  window.location.href = 'login.html';
} else if (window.ecotrackAccesoDenegado) {
  window.location.replace(accesoGuard.destino);
}

function limpiarSesionLocal() {
  socket?.disconnect();
  borrarDatoLocalStorage('ecotrack_token');
  borrarDatoLocalStorage('ecotrack_nombre');
  borrarDatoLocalStorage('ecotrack_username');
  borrarDatoLocalStorage('ecotrack_rol');
  window.location.replace('login.html');
}

async function cerrarSesion() {
  if (!token) return limpiarSesionLocal();
  try {
    const response = await fetch(`${API}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: token },
    });
    // 401 means the token was already invalidated or expired; there is no
    // remaining server-side session to revoke.
    if (!response.ok && response.status !== 401) {
      throw new Error(`HTTP ${response.status}`);
    }
    limpiarSesionLocal();
  } catch (error) {
    console.error('No se pudo revocar la sesión en el servidor:', error);
    window.alert('No se pudo confirmar el cierre de sesión. Verificá tu conexión e intentá nuevamente.');
  }
}

// Sesión expirada / inválida.
function manejarNoAutorizado() {
  limpiarSesionLocal();
}

async function descargarCsvAutorizado(endpoint, parametros, nombreArchivo, mensajeId) {
  const mensaje = document.getElementById(mensajeId);
  if (mensaje) {
    mensaje.textContent = '';
    mensaje.classList.add('hidden');
  }

  try {
    const query = new URLSearchParams(parametros);
    const response = await fetch(`${API}${endpoint}?${query}`, {
      headers: { Authorization: token },
    });
    if (response.status === 401) return manejarNoAutorizado();
    if (!response.ok) {
      const resultado = await response.json().catch(() => ({}));
      throw new Error(resultado.error || `No se pudo exportar el CSV (HTTP ${response.status})`);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombreArchivo;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    console.error('Error exportando CSV:', error);
    if (!mensaje) throw error;
    mensaje.textContent = error instanceof Error ? error.message : 'No se pudo exportar el CSV.';
    mensaje.classList.remove('hidden');
  }
}

window.descargarCsvAutorizado = descargarCsvAutorizado;

function configurarControlExportacionCsv(configuracion) {
  const { boton, fechaDesde, fechaHasta, ayuda } = configuracion;
  if (!boton || !fechaDesde || !fechaHasta || !ayuda) {
    throw new Error('Faltan elementos para configurar el control de exportación CSV.');
  }

  const tieneRango = () => Boolean(fechaDesde.value && fechaHasta.value);

  function actualizarEstado() {
    const habilitado = tieneRango();
    boton.setAttribute('aria-disabled', String(!habilitado));
    ayuda.textContent = habilitado
      ? 'Rango de fechas completo. Podés exportar el CSV.'
      : 'Completá las fechas Desde y Hasta para habilitar la exportación.';
  }

  function bloquearActivacionPorTeclado(event) {
    if (!tieneRango() && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
    }
  }

  for (const input of [fechaDesde, fechaHasta]) {
    input.addEventListener('input', actualizarEstado);
    input.addEventListener('change', actualizarEstado);
  }
  boton.addEventListener('keydown', bloquearActivacionPorTeclado);
  actualizarEstado();

  return { tieneRango, actualizarEstado };
}

window.ecotrackConfigurarControlExportacionCsv = configurarControlExportacionCsv;

// ─── Conexión Socket.IO (tiempo real) ──────────────────────────────────
// Requiere que la página cargue el cliente de Socket.IO ANTES de este
// script, por ejemplo:
//   <script src="https://cdn.socket.io/4.7.2/socket.io.min.js"></script>
//   <script src="shared/app.js"></script>

let socket = null;
if (!window.ecotrackAccesoDenegado && typeof io !== 'undefined') {
  socket = io(API, { auth: { token } });

  socket.on('connect_error', (err) => {
    console.warn('Socket.IO: no se pudo conectar en tiempo real —', err.message);
    if (window.ecotrackSocketAuth?.isPasswordChangeRequired(err)) {
      socket.io.opts.reconnection = false;
      return;
    }
    if (window.ecotrackSocketAuth?.shouldEndSession(err)) {
      socket.io.opts.reconnection = false;
      cerrarSesion();
    }
  });

  socket.on('disconnect', (reason) => {
    if (window.ecotrackSocketAuth?.shouldEndSession(null, reason)) {
      socket.io.opts.reconnection = false;
      cerrarSesion();
    }
  });

  socket.on('lectura', (datos) => {
    window.dispatchEvent(new CustomEvent('ecotrack:lectura', { detail: datos }));
  });

  // Alerta en tiempo real
  socket.on('alerta', (alerta) => {
    window.dispatchEvent(new CustomEvent('ecotrack:alerta', { detail: alerta }));
  });

  socket.on('alerta-accion', (accion) => {
    window.dispatchEvent(new CustomEvent('ecotrack:alerta-accion', { detail: accion }));
  });

  socket.on('shadow', (shadow) => {
    window.dispatchEvent(new CustomEvent('ecotrack:shadow', { detail: shadow }));
  });
}

// ─── Theme ─────────────────────────────────────────────────────────────
const THEME_STORAGE_KEY = 'ecotrack_dark';

function leerPreferenciaTema() {
  const stored = leerDatoLocalStorage(THEME_STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : null;
}

function guardarPreferenciaTema(theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (error) {
    console.warn('No se pudo guardar la preferencia de tema:', error);
  }
}

function borrarPreferenciaTema() {
  borrarDatoLocalStorage(THEME_STORAGE_KEY);
}

function aplicarTema(theme) {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.classList.toggle('light', !isDark);
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  sincronizarControlesTema();
  window.dispatchEvent(new CustomEvent('ecotrack:theme-change', {
    detail: { theme: isDark ? 'dark' : 'light' },
  }));
}

function temaActual() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function sincronizarControlesTema() {
  const isDark = temaActual() === 'dark';
  document.querySelectorAll('#btn-dark').forEach(btn => {
    const icon = btn.querySelector('.material-symbols-outlined, span');
    if (icon) icon.textContent = isDark ? 'light_mode' : 'dark_mode';
    const action = isDark ? 'Activar tema claro' : 'Activar tema oscuro';
    btn.title = action;
    btn.setAttribute('aria-label', action);
    btn.setAttribute('aria-pressed', String(isDark));
  });
}

const savedTheme = leerPreferenciaTema();
aplicarTema(savedTheme || 'light');

function toggleDark() {
  const nextTheme = temaActual() === 'dark' ? 'light' : 'dark';
  guardarPreferenciaTema(nextTheme);
  aplicarTema(nextTheme);
}

function obtenerColorTema(name, fallback) {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

function coloresTema() {
  return {
    primary: obtenerColorTema('--color-primary', '#006d36'),
    secondary: obtenerColorTema('--color-secondary', '#4b53bc'),
    tertiary: obtenerColorTema('--color-tertiary', '#5d5f5f'),
    text: obtenerColorTema('--color-text', '#1c1b1b'),
    mutedText: obtenerColorTema('--color-muted-text', '#3e4a3f'),
    border: obtenerColorTema('--color-border', '#bdcabc'),
    surface: obtenerColorTema('--color-surface', '#ffffff'),
    grid: obtenerColorTema('--color-chart-grid', 'rgba(0,0,0,.08)'),
    primaryFill: obtenerColorTema('--color-primary-fill', 'rgba(0,109,54,.08)'),
    tertiaryFill: obtenerColorTema('--color-tertiary-fill', 'rgba(93,95,95,.06)'),
  };
}

document.addEventListener('DOMContentLoaded', sincronizarControlesTema);

// ─── Dropdown de perfil ────────────────────────────────────────────────
function toggleProfile() {
  document.getElementById('profile-menu')?.classList.toggle('open');
}
document.addEventListener('click', e => {
  if (!e.target.closest('#profile-menu') && !e.target.closest('button[onclick="toggleProfile()"]')) {
    document.getElementById('profile-menu')?.classList.remove('open');
  }
});

// ─── Carga del sidebar compartido ──────────────────────────────────────
async function initShell() {
  if (window.ecotrackAccesoDenegado) return;
  const res = await fetch('shared/sidebar.html');
  const placeholder = document.getElementById('sidebar-placeholder');
  placeholder.outerHTML = await res.text();

  // Resaltar el link activo
  const page = document.body.dataset.page;
  document.querySelectorAll('aside nav a[data-page]').forEach(a => {
    if (a.dataset.page === page) {
      a.classList.add('bg-primary-container', 'text-on-primary-container');
      a.querySelector('.material-symbols-outlined')?.setAttribute('style', "font-variation-settings:'FILL' 1;");
    } else {
      a.classList.add('text-on-surface-variant', 'hover:bg-surface-container-highest', 'transition-colors');
    }
  });

  document.querySelectorAll('#mobile-navigation a[data-page]').forEach(a => {
    if (a.dataset.page === page) {
      a.classList.add('active');
      a.querySelector('.material-symbols-outlined')?.setAttribute('style', "font-variation-settings:'FILL' 1;");
    }
    a.addEventListener('click', cerrarMobileMenu);
  });

  // Datos del usuario en el sidebar
  document.getElementById('nombre-sidebar').textContent = nombre;
  document.getElementById('nombre-menu').textContent = nombre;
  document.getElementById('user-menu').textContent = username;
  document.getElementById('avatar-sidebar').textContent = iniciales;
  document.getElementById('rol-sidebar').textContent = window.ecotrackSidebarRole.etiquetaRolSidebar(rol);

  // Oculta cualquier elemento marcado data-admin-only si el usuario no es admin.
  if (!esAdmin) {
    document.querySelectorAll('[data-admin-only]').forEach(el => el.classList.add('hidden'));
  }
  if (!esPlatformAdmin) {
    document.querySelectorAll('[data-platform-only]').forEach(el => el.classList.add('hidden'));
  }
  if (esPlatformAdmin) {
    document.querySelectorAll('[data-tenant-only]').forEach(el => el.classList.add('hidden'));
  }

  montarSelectorGlobalDispositivo();
}

function obtenerClienteIdSesion() {
  try {
    const segmento = token?.split('.')[1];
    if (!segmento) return null;
    const base64 = segmento.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(
      atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')),
      character => character.charCodeAt(0),
    );
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload.clienteId ?? null;
  } catch (error) {
    console.warn('No se pudo determinar el cliente para guardar el dispositivo seleccionado:', error);
    return null;
  }
}

function montarSelectorGlobalDispositivo() {
  const core = window.ecotrackDeviceSelectorCore;
  const paginas = new Set(['index', 'historico', 'auditor', 'configuracion']);
  const paginaSelector = document.body.dataset.page;
  if (!core || !paginas.has(paginaSelector) || esPlatformAdmin) return;

  const header = document.querySelector('header');
  if (!header) return;

  const controlesAnteriores = {
    index: ['dashboard-device-select'],
    historico: ['select-dispositivo'],
    auditor: ['filtro-dispositivo'],
    configuracion: ['select-dispositivo', 'select-dispositivo-mobile'],
  }[paginaSelector];
  controlesAnteriores.forEach(id => {
    const control = document.getElementById(id);
    if (!control) return;
    const contenedor = paginaSelector === 'index'
      ? control.closest('label')
      : paginaSelector === 'configuracion'
        ? (id.endsWith('-mobile') ? control.closest('label') : control.parentElement)
        : control;
    if (contenedor) {
      contenedor.hidden = true;
      contenedor.setAttribute('aria-hidden', 'true');
    }
  });

  const inputAnterior = paginaSelector === 'index'
    ? document.getElementById('buscar-dispositivo')
    : null;
  const contenedorAnterior = inputAnterior?.parentElement;
  const contenedor = document.createElement('div');
  contenedor.id = 'selector-dispositivo-global';
  contenedor.className = 'global-device-selector';

  const label = document.createElement('label');
  label.className = 'text-label-sm text-on-surface-variant';
  label.textContent = 'Dispositivo';

  const input = inputAnterior || document.createElement('input');
  input.id = inputAnterior ? inputAnterior.id : 'selector-dispositivo-global-input';
  label.htmlFor = input.id;
  input.type = 'text';
  input.className = 'global-device-input';
  input.placeholder = 'Buscar código, nombre o ubicación';
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', 'Buscar dispositivo por código, nombre o ubicación');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-haspopup', 'listbox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'selector-dispositivo-global-opciones');

  const opciones = document.createElement('div');
  opciones.id = 'selector-dispositivo-global-opciones';
  opciones.className = 'global-device-options hidden';
  opciones.setAttribute('role', 'listbox');
  opciones.setAttribute('aria-label', 'Dispositivos disponibles');

  const estado = document.createElement('span');
  estado.className = 'sr-only';
  estado.setAttribute('role', 'status');
  estado.setAttribute('aria-live', 'polite');

  contenedor.append(label, input, opciones, estado);
  header.prepend(contenedor);
  contenedorAnterior?.remove();

  const clienteId = obtenerClienteIdSesion();
  const clave = core.clavePreferencia(clienteId);
  if (!clave) {
    console.warn('La selección de dispositivo no se persistirá porque la sesión no incluye cliente.');
  }
  function leerSeleccionGuardada() {
    if (!clave) return null;
    try {
      return core.leerPreferencia(window.localStorage, clienteId);
    } catch (error) {
      console.warn('No se pudo leer el dispositivo seleccionado:', error);
      return null;
    }
  }

  function guardarSeleccion(codigo) {
    if (!clave || !codigo) return;
    try {
      core.guardarPreferencia(window.localStorage, clienteId, codigo);
    } catch (error) {
      console.warn('No se pudo guardar el dispositivo seleccionado:', error);
    }
  }

  let dispositivos = [];
  let seleccionado = '';
  let permitirTodos = false;
  let alCambiar = null;
  let indiceActivo = -1;
  let estaAbierto = false;
  let seleccionEnCurso = false;

  function etiquetaSeleccionada() {
    return seleccionado === core.TODOS ? 'Todos los dispositivos' : seleccionado;
  }

  function actualizarValorInput() {
    if (!estaAbierto) input.value = etiquetaSeleccionada();
  }

  function cerrarOpciones(restaurar = true) {
    estaAbierto = false;
    indiceActivo = -1;
    opciones.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    if (restaurar) actualizarValorInput();
  }

  function actualizarOpcionActiva() {
    const items = [...opciones.querySelectorAll('[role="option"]')];
    items.forEach((item, index) => {
      item.classList.toggle('is-active', index === indiceActivo);
    });
    const activo = items[indiceActivo];
    if (activo) input.setAttribute('aria-activedescendant', activo.id);
    else input.removeAttribute('aria-activedescendant');
  }

  function agregarOpcion({ codigo, titulo, detalle }, destino = opciones) {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'global-device-option';
    boton.id = `selector-dispositivo-opcion-${opciones.querySelectorAll('[role="option"]').length}`;
    boton.setAttribute('role', 'option');
    boton.setAttribute('aria-selected', String(codigo === seleccionado));
    boton.dataset.codigo = codigo;
    const texto = document.createElement('span');
    texto.className = 'global-device-option-title';
    texto.textContent = titulo;
    boton.appendChild(texto);
    if (detalle) {
      const subtitulo = document.createElement('span');
      subtitulo.className = 'global-device-option-detail';
      subtitulo.textContent = detalle;
      boton.appendChild(subtitulo);
    }
    boton.addEventListener('mousedown', event => event.preventDefault());
    boton.addEventListener('click', () => elegirDispositivo(codigo));
    destino.appendChild(boton);
  }

  function renderizarOpciones(query = '') {
    opciones.replaceChildren();
    indiceActivo = -1;
    let grupoActual = opciones;
    core.construirOpciones(dispositivos, query, permitirTodos).forEach(opcion => {
      if (opcion.tipo === 'grupo') {
        grupoActual = document.createElement('div');
        grupoActual.setAttribute('role', 'group');
        grupoActual.setAttribute('aria-label', opcion.ubicacion);
        const encabezado = document.createElement('span');
        encabezado.className = 'global-device-group';
        encabezado.setAttribute('aria-hidden', 'true');
        encabezado.textContent = opcion.ubicacion;
        grupoActual.appendChild(encabezado);
        opciones.appendChild(grupoActual);
        return;
      }
      agregarOpcion(opcion, grupoActual);
    });
    const total = opciones.querySelectorAll('[role="option"]').length;
    estado.textContent = total
      ? `${total} ${total === 1 ? 'dispositivo disponible' : 'dispositivos disponibles'}`
      : 'No se encontraron dispositivos';
    opciones.classList.toggle('hidden', !estaAbierto);
    input.setAttribute('aria-expanded', String(estaAbierto));
  }

  function elegirDispositivo(codigo) {
    const esValido = codigo === core.TODOS
      ? permitirTodos
      : core.dispositivosActivos(dispositivos).some(dispositivo => dispositivo.codigo === codigo);
    if (!esValido) return;

    const seleccionAnterior = seleccionado;
    seleccionado = codigo;
    input.value = '';
    seleccionEnCurso = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    seleccionEnCurso = false;
    cerrarOpciones(false);
    const aceptado = alCambiar?.(seleccionado);
    if (aceptado === false) seleccionado = seleccionAnterior;
    actualizarValorInput();
    renderizarOpciones();
    if (aceptado !== false) guardarSeleccion(seleccionado);
  }

  input.addEventListener('focus', () => {
    estaAbierto = true;
    input.value = '';
    renderizarOpciones('');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  input.addEventListener('input', () => {
    if (!seleccionEnCurso) renderizarOpciones(input.value);
  });
  input.addEventListener('keydown', event => {
    const items = [...opciones.querySelectorAll('[role="option"]')];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!estaAbierto) {
        estaAbierto = true;
        renderizarOpciones(input.value);
      }
      if (items.length) {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        indiceActivo = indiceActivo < 0
          ? (delta > 0 ? 0 : items.length - 1)
          : (indiceActivo + delta + items.length) % items.length;
        actualizarOpcionActiva();
      }
    } else if (event.key === 'Enter' && estaAbierto) {
      event.preventDefault();
      const opcion = opciones.querySelectorAll('[role="option"]')[indiceActivo];
      if (opcion) elegirDispositivo(opcion.dataset.codigo);
    } else if (event.key === 'Escape') {
      cerrarOpciones();
    }
  });
  document.addEventListener('click', event => {
    if (!contenedor.contains(event.target) && estaAbierto) cerrarOpciones();
  });

  window.ecotrackDeviceSelector = {
    setDevices(lista, config = {}) {
      dispositivos = core.dispositivosActivos(lista);
      permitirTodos = config.allowAll === true;
      alCambiar = typeof config.onChange === 'function' ? config.onChange : null;
      const guardado = leerSeleccionGuardada();
      seleccionado = core.resolverSeleccion(
        dispositivos,
        guardado,
        permitirTodos,
        config.fallback || '',
      );
      if (clave && seleccionado && seleccionado !== guardado) {
        guardarSeleccion(seleccionado);
      }
      if (estaAbierto) renderizarOpciones(input.value);
      else {
        actualizarValorInput();
        renderizarOpciones();
      }
      return seleccionado;
    },
    getSelected() {
      return seleccionado;
    },
  };
}

function toggleMobileMenu() {
  const menu = document.getElementById('mobile-navigation');
  const backdrop = document.getElementById('mobile-navigation-backdrop');
  const button = document.querySelector('.mobile-menu-toggle');
  if (!menu || !backdrop || !button) return;

  const open = !menu.classList.contains('open');
  menu.classList.toggle('open', open);
  backdrop.classList.toggle('open', open);
  document.body.classList.toggle('mobile-menu-open', open);
  menu.setAttribute('aria-hidden', String(!open));
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('aria-label', open ? 'Cerrar menú de navegación' : 'Abrir menú de navegación');
}

function cerrarMobileMenu() {
  const menu = document.getElementById('mobile-navigation');
  const backdrop = document.getElementById('mobile-navigation-backdrop');
  const button = document.querySelector('.mobile-menu-toggle');
  if (!menu || !backdrop || !button) return;

  menu.classList.remove('open');
  backdrop.classList.remove('open');
  document.body.classList.remove('mobile-menu-open');
  menu.setAttribute('aria-hidden', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-label', 'Abrir menú de navegación');
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') cerrarMobileMenu();
});

function mostrarMensajeModal(elId, texto, esError) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = texto;
  el.classList.remove('hidden', 'text-error', 'text-primary');
  el.classList.add(esError ? 'text-error' : 'text-primary');
}

function mensajeReclamoRechazado() {
  return 'No se pudo reclamar el dispositivo';
}

// ─── Modal "Mi perfil" ───────────────────────────────────────────
async function abrirPerfil() {
  document.getElementById('profile-menu')?.classList.remove('open');
  document.getElementById('modal-perfil').classList.remove('hidden');

  const contenido = document.getElementById('perfil-contenido');
  contenido.innerHTML = '<p class="text-on-surface-variant">Cargando...</p>';

  const res = await fetch(`${API}/api/auth/me`, { headers: { Authorization: token } });
  if (res.status === 401) return manejarNoAutorizado();
  const usuario = await res.json();

  const escapeHtml = window.ecotrackHtmlEscape.escapeHtml;
  contenido.innerHTML = `
    <div class="flex flex-col gap-1">
      <label class="text-label-bold text-on-surface-variant uppercase">Usuario</label>
      <p class="font-bold text-on-surface">${escapeHtml(usuario.username)}</p>
    </div>
    <div class="flex flex-col gap-1">
      <label class="text-label-bold text-on-surface-variant uppercase">Rol</label>
      <p class="text-on-surface">${window.ecotrackSidebarRole.etiquetaRolPerfil(usuario.rol)}</p>
    </div>
    <div class="flex flex-col gap-1">
      <label class="text-label-bold text-on-surface-variant uppercase">Nombre</label>
      <input id="perfil-nombre" class="px-3 py-2 border border-outline-variant rounded-lg text-body-sm outline-none focus:border-primary" value="${escapeHtml(usuario.nombre || '')}"/>
    </div>
    <p id="perfil-error" class="hidden text-error text-body-sm"></p>
  `;
}

function cerrarPerfil() {
  document.getElementById('modal-perfil').classList.add('hidden');
}

async function guardarPerfil() {
  const nuevoNombre = document.getElementById('perfil-nombre').value.trim();

  if (!nuevoNombre) {
    mostrarMensajeModal('perfil-error', 'El nombre no puede estar vacío', true);
    return;
  }

  const res = await fetch(`${API}/api/auth/me`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: JSON.stringify({ nombre: nuevoNombre }),
  });
  if (res.status === 401) return manejarNoAutorizado();
  const data = await res.json();
  if (!res.ok) {
    mostrarMensajeModal('perfil-error', data.error || 'No se pudo guardar el nombre', true);
    return;
  }

  // El nombre mostrado en sidebar/menú viene de localStorage, así que
  // lo actualizamos ahí también, sin forzar un logout.
  localStorage.setItem('ecotrack_nombre', data.nombre);
  document.getElementById('nombre-sidebar').textContent = data.nombre;
  document.getElementById('nombre-menu').textContent = data.nombre;

  mostrarMensajeModal('perfil-error', 'Nombre actualizado correctamente', false);
  setTimeout(cerrarPerfil, 1000);
}

// ─── Modal "Cambiar contraseña" ────────────────────────────────────────
function abrirCambiarPassword() {
  document.getElementById('profile-menu')?.classList.remove('open');
  document.getElementById('modal-password').classList.remove('hidden');
  document.getElementById('password-actual').value = '';
  document.getElementById('password-nueva').value = '';
  document.getElementById('password-error').classList.add('hidden');
}

function cerrarCambiarPassword() {
  document.getElementById('modal-password').classList.add('hidden');
}

async function enviarCambiarPassword() {
  const passwordActual = document.getElementById('password-actual').value;
  const passwordNueva = document.getElementById('password-nueva').value;

  const res = await fetch(`${API}/api/auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: JSON.stringify({ passwordActual, passwordNueva }),
  });
  if (res.status === 401) return manejarNoAutorizado();
  const data = await res.json();
  if (!res.ok) {
    mostrarMensajeModal('password-error', data.error || 'No se pudo cambiar la contraseña', true);
    return;
  }

  // El backend invalida todas las sesiones, incluida la actual. El token nuevo
  // se descarta deliberadamente y la sesión local se cierra sin depender del
  // evento de desconexión del socket.
  cerrarSesion();
}
