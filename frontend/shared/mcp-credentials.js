(function (root) {
  const estadoLabels = {
    activa: 'Activa',
    vencida: 'Vencida',
    revocada: 'Revocada',
  };

  function derivarEstado(credential, now = new Date()) {
    if (credential.revocada_en !== null && credential.revocada_en !== undefined) {
      return 'revocada';
    }

    const expiresAt = new Date(credential.vence_en).getTime();
    if (!Number.isFinite(expiresAt)) {
      throw new TypeError('vence_en debe ser una fecha válida');
    }

    return expiresAt < now.getTime() ? 'vencida' : 'activa';
  }

  function crearPayloadCredencial(nombre, diasVigencia) {
    const days = Number(diasVigencia);
    if (![30, 90, 180].includes(days)) {
      throw new RangeError('La vigencia debe ser 30, 90 o 180 días');
    }
    return { nombre: nombre.trim(), dias_vigencia: days };
  }

  function formatearFecha(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('es-AR');
  }

  function crearCelda(documentObject, row, value, className = '') {
    const cell = documentObject.createElement('td');
    cell.className = `px-4 py-4 ${className}`.trim();
    cell.textContent = String(value ?? '—');
    row.appendChild(cell);
    return cell;
  }

  function renderizarTabla(tbody, credentials, onRevoke, now = new Date(), documentObject = document) {
    tbody.replaceChildren();

    if (credentials.length === 0) {
      const row = documentObject.createElement('tr');
      const cell = documentObject.createElement('td');
      cell.colSpan = 8;
      cell.className = 'px-4 py-4 text-center text-on-surface-variant';
      cell.textContent = 'Todavía no creaste credenciales MCP';
      row.appendChild(cell);
      tbody.appendChild(row);
      return;
    }

    for (const credential of credentials) {
      const state = derivarEstado(credential, now);
      const row = documentObject.createElement('tr');
      row.className = 'bg-white border-b border-outline-variant hover:bg-primary-container/10 transition-colors';

      crearCelda(documentObject, row, credential.nombre, 'font-bold text-on-surface');
      crearCelda(documentObject, row, credential.cliente);
      crearCelda(documentObject, row, `${credential.prefijo}…`, 'font-data-mono text-on-surface-variant');
      crearCelda(documentObject, row, formatearFecha(credential.creado_en));
      crearCelda(documentObject, row, formatearFecha(credential.vence_en));
      crearCelda(documentObject, row, formatearFecha(credential.ultimo_uso));

      const stateCell = documentObject.createElement('td');
      stateCell.className = 'px-4 py-4';
      const badge = documentObject.createElement('span');
      badge.className = state === 'activa'
        ? 'px-2 py-1 rounded-full bg-primary-container text-on-primary-container text-[11px] font-bold uppercase'
        : 'px-2 py-1 rounded-full bg-error-container text-on-error-container text-[11px] font-bold uppercase';
      badge.textContent = estadoLabels[state];
      stateCell.appendChild(badge);
      row.appendChild(stateCell);

      const actionCell = documentObject.createElement('td');
      actionCell.className = 'px-4 py-4 text-center';
      if (state === 'activa') {
        const button = documentObject.createElement('button');
        button.type = 'button';
        button.className = 'text-error hover:underline font-label-bold uppercase text-[12px] min-h-11';
        button.textContent = 'Revocar';
        button.setAttribute('aria-label', `Revocar ${credential.nombre}`);
        button.addEventListener('click', () => onRevoke(credential));
        actionCell.appendChild(button);
      } else {
        const unavailable = documentObject.createElement('span');
        unavailable.className = 'text-on-surface-variant text-[12px]';
        unavailable.textContent = '—';
        unavailable.setAttribute('aria-hidden', 'true');
        actionCell.appendChild(unavailable);
        const description = documentObject.createElement('span');
        description.className = 'sr-only';
        description.textContent = `No hay acciones disponibles para la credencial ${estadoLabels[state].toLowerCase()}`;
        actionCell.appendChild(description);
      }
      row.appendChild(actionCell);
      tbody.appendChild(row);
    }
  }

  const api = { derivarEstado, crearPayloadCredencial, renderizarTabla };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.mcpCredentialsUI = api;
}(typeof window !== 'undefined' ? window : globalThis));
