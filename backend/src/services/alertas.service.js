const pool = require('../config/db');
const alertaAccionesService = require('./alerta-acciones.service');
const { getActiveRegistry } = require('../realtime/socketRegistry');

function emitirAccion(accion) {
  try {
    getActiveRegistry()?.emitToClient(accion.cliente_id, 'alerta-accion', accion);
  } catch (err) {
    console.error('No se pudo emitir la acción de alerta en tiempo real:', err.message);
  }
}

// Generada por el motor de alertas al procesar un mensaje MQTT: no depende
// de un usuario logueado.
// cliente_id se toma del dueño del dispositivo en este instante (RNF18), de
// modo que el dato histórico no cambia de dueño si el dispositivo se
// transfiere. Si el dispositivo no tiene dueño, no se inserta nada.
async function registrar({ dispositivoCodigo, variable, valor, umbralMin, umbralMax }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const alertaResult = await client.query(
      `INSERT INTO alertas
        (dispositivo_codigo, variable, valor, umbral_min, umbral_max, estado, cliente_id)
       SELECT d.codigo, $2::varchar, $3::numeric, $4::numeric, $5::numeric, 'pendiente', d.cliente_id
       FROM dispositivos d
       WHERE d.codigo = $1 AND d.cliente_id IS NOT NULL
       RETURNING *`,
      [dispositivoCodigo, variable, valor, umbralMin, umbralMax]
    );

    if (alertaResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const alerta = alertaResult.rows[0];
    const accion = await alertaAccionesService.insertar(client, {
      alertaId: alerta.id,
      clienteId: alerta.cliente_id,
      usuarioUsername: 'sistema',
      accion: 'generar_alerta',
      detalle: `Alerta generada por ${alerta.variable} fuera de umbral`,
      timestamp: alerta.timestamp,
    });
    await client.query('COMMIT');
    emitirAccion(accion);
    return { alerta, accion };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Una alerta por episodio fuera de rango, rearme al volver al rango.
// La transición se bloquea por dispositivo/variable para evitar duplicados
// por reentregas MQTT QoS 1 o procesamiento concurrente.
async function evaluarEpisodio({
  dispositivoCodigo, variable, valor, umbralMin, umbralMax,
  clienteId, fueraDeRango, notificacionesActivas = true,
}) {
  const client = await pool.connect();
  let accionEmitir = null;
  try {
    await client.query('BEGIN');
    if (fueraDeRango) {
      await client.query(
        `INSERT INTO alertas_episodios (dispositivo_codigo, variable, cliente_id)
         VALUES ($1, $2, $3) ON CONFLICT (dispositivo_codigo, variable) DO NOTHING`,
        [dispositivoCodigo, variable, clienteId],
      );
    }
    const result = await client.query(
      `SELECT fuera_de_rango, alerta_id, cliente_id FROM alertas_episodios
       WHERE dispositivo_codigo = $1 AND variable = $2 FOR UPDATE`,
      [dispositivoCodigo, variable],
    );
    if (!result.rowCount) {
      await client.query('COMMIT');
      return { nuevoEpisodio: false, recuperado: false, alerta: null };
    }
    const episodio = result.rows[0];
    if (episodio.fuera_de_rango && Number(episodio.cliente_id) !== Number(clienteId)) {
      await client.query(
        `UPDATE alertas_episodios SET fuera_de_rango = FALSE, alerta_id = NULL,
          cliente_id = $3, actualizado_en = NOW()
         WHERE dispositivo_codigo = $1 AND variable = $2`,
        [dispositivoCodigo, variable, clienteId],
      );
      if (!fueraDeRango) {
        await client.query('COMMIT');
        return { nuevoEpisodio: false, recuperado: false, alerta: null };
      }
      episodio.fuera_de_rango = false;
      episodio.alerta_id = null;
    }
    if (fueraDeRango && episodio.fuera_de_rango) {
      await client.query(
        `UPDATE alertas_episodios SET ultimo_valor = $3, actualizado_en = NOW()
         WHERE dispositivo_codigo = $1 AND variable = $2`,
        [dispositivoCodigo, variable, valor],
      );
      await client.query('COMMIT');
      return { nuevoEpisodio: false, recuperado: false, alerta: null };
    }
    if (!fueraDeRango && !episodio.fuera_de_rango) {
      await client.query('COMMIT');
      return { nuevoEpisodio: false, recuperado: false, alerta: null };
    }

    if (fueraDeRango) {
      let alerta = null;
      if (notificacionesActivas) {
        const alertaResult = await client.query(
          `INSERT INTO alertas
            (dispositivo_codigo, variable, valor, umbral_min, umbral_max, estado, cliente_id)
           SELECT d.codigo, $2::varchar, $3::numeric, $4::numeric, $5::numeric, 'pendiente', d.cliente_id
           FROM dispositivos d
           WHERE d.codigo = $1 AND d.cliente_id = $6
           RETURNING *`,
          [dispositivoCodigo, variable, valor, umbralMin, umbralMax, clienteId],
        );
        alerta = alertaResult.rows[0] || null;
        if (alerta) {
          accionEmitir = await alertaAccionesService.insertar(client, {
            alertaId: alerta.id,
            clienteId: alerta.cliente_id,
            usuarioUsername: 'sistema',
            accion: 'generar_alerta',
            detalle: `Alerta generada por ${alerta.variable} fuera de umbral`,
            timestamp: alerta.timestamp,
          });
        }
      }
      await client.query(
        `UPDATE alertas_episodios SET fuera_de_rango = TRUE, cliente_id = $5,
          alerta_id = $3, ultimo_valor = $4, actualizado_en = NOW()
         WHERE dispositivo_codigo = $1 AND variable = $2`,
        [dispositivoCodigo, variable, alerta?.id || null, valor, clienteId],
      );
      await client.query('COMMIT');
      if (accionEmitir && notificacionesActivas) emitirAccion(accionEmitir);
      return { nuevoEpisodio: true, recuperado: false, alerta };
    }

    await client.query(
      `UPDATE alertas_episodios SET fuera_de_rango = FALSE, ultimo_valor = $3,
        actualizado_en = NOW() WHERE dispositivo_codigo = $1 AND variable = $2`,
      [dispositivoCodigo, variable, valor],
    );
    if (episodio.alerta_id) {
      await client.query(
        `UPDATE alertas SET recuperada_en = NOW()
         WHERE id = $1 AND cliente_id = $2 AND recuperada_en IS NULL`,
        [episodio.alerta_id, episodio.cliente_id],
      );
    }
    await client.query('COMMIT');
    return {
      nuevoEpisodio: false,
      recuperado: true,
      alerta: episodio.alerta_id ? { id: episodio.alerta_id } : null,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function construirFiltrosListado({
  dispositivo, estado, variable, clienteId, fechaDesde, fechaHasta, busqueda,
} = {}) {
  const busquedaNormalizada = typeof busqueda === 'string' ? busqueda.trim() : '';
  const condiciones = ['a.cliente_id = $1'];
  const params = [clienteId];

  if (dispositivo) {
    params.push(dispositivo);
    condiciones.push(`a.dispositivo_codigo = $${params.length}`);
  }
  if (estado) {
    params.push(estado);
    condiciones.push(`a.estado = $${params.length}`);
  }
  if (variable) {
    params.push(variable);
    condiciones.push(`a.variable = $${params.length}`);
  }
  // Filtro por rango de fechas para la página de Auditoría. fechaDesde /
  // fechaHasta llegan como 'YYYY-MM-DD'; fechaHasta se toma inclusive
  // (hasta el final de ese día).
  if (fechaDesde) {
    params.push(fechaDesde);
    condiciones.push(`a.timestamp >= $${params.length}::date`);
  }
  if (fechaHasta) {
    params.push(fechaHasta);
    condiciones.push(`a.timestamp < ($${params.length}::date + INTERVAL '1 day')`);
  }
  if (busquedaNormalizada) {
    const termino = busquedaNormalizada.replace(/[\\%_]/g, '\\$&');
    params.push(`%${termino}%`);
    const parametroBusqueda = `$${params.length}`;
    condiciones.push(`(
      a.dispositivo_codigo ILIKE ${parametroBusqueda}
      OR COALESCE(d.nombre, '') ILIKE ${parametroBusqueda}
      OR COALESCE(d.ubicacion, '') ILIKE ${parametroBusqueda}
      OR a.variable ILIKE ${parametroBusqueda}
    )`);
  }

  const where = `WHERE ${condiciones.join(' AND ')}`;
  const joinDispositivo = `LEFT JOIN dispositivos d
    ON d.codigo = a.dispositivo_codigo AND d.cliente_id = a.cliente_id`;
  return { where, params, joinDispositivo, busquedaNormalizada };
}

async function contarParaExportacion(client, filtros) {
  const { where, params, joinDispositivo, busquedaNormalizada } = construirFiltrosListado(filtros);
  const result = await client.query(
    `SELECT COUNT(*) FROM alertas a
     ${busquedaNormalizada ? joinDispositivo : ''}
     ${where}`,
    params,
  );
  return Number(result.rows[0].count);
}

async function listarParaExportacion(client, filtros, limite, offset) {
  const { where, params, joinDispositivo } = construirFiltrosListado(filtros);
  const dataParams = [...params, limite, offset];
  const result = await client.query(
    `SELECT a.*, d.nombre, d.ubicacion,
            ultima.usuario_username AS ultima_accion_usuario,
            ultima.timestamp AS ultima_accion_fecha
     FROM alertas a
     ${joinDispositivo}
     LEFT JOIN LATERAL (
       SELECT aa.usuario_username, aa.timestamp
       FROM alerta_acciones aa
       WHERE aa.alerta_id = a.id AND aa.cliente_id = a.cliente_id
       ORDER BY aa.timestamp DESC, aa.id DESC
       LIMIT 1
     ) ultima ON true
     ${where}
     ORDER BY a.timestamp DESC, a.id DESC
     LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
    dataParams,
  );
  return result.rows;
}

async function listar({
  dispositivo, estado, variable, pagina, limite, clienteId, fechaDesde, fechaHasta, busqueda,
} = {}) {
  const limiteSeguro = Math.min(Math.max(parseInt(limite, 10) || 20, 1), 200);
  const paginaSegura = Math.max(parseInt(pagina, 10) || 1, 1);
  const offset = (paginaSegura - 1) * limiteSeguro;
  const { where, params, joinDispositivo, busquedaNormalizada } = construirFiltrosListado({
    dispositivo, estado, variable, clienteId, fechaDesde, fechaHasta, busqueda,
  });

  const totalResult = await pool.query(
    `SELECT COUNT(*) FROM alertas a
     ${busquedaNormalizada ? joinDispositivo : ''}
     ${where}`,
    params
  );
  const total = parseInt(totalResult.rows[0].count, 10);

  const dataParams = [...params, limiteSeguro, offset];
  const dataResult = await pool.query(
    `SELECT a.*, d.nombre, d.ubicacion
            , ultima.usuario_username AS ultima_accion_usuario
            , ultima.timestamp AS ultima_accion_fecha
     FROM alertas a
    ${joinDispositivo}
     LEFT JOIN LATERAL (
       SELECT aa.usuario_username, aa.timestamp
       FROM alerta_acciones aa
       WHERE aa.alerta_id = a.id AND aa.cliente_id = a.cliente_id
       ORDER BY aa.timestamp DESC, aa.id DESC
       LIMIT 1
     ) ultima ON true
     ${where}
     ORDER BY a.timestamp DESC
     LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
    dataParams
  );

  return {
    data: dataResult.rows,
    total,
    pagina: paginaSegura,
    limite: limiteSeguro,
    totalPaginas: Math.ceil(total / limiteSeguro) || 1,
  };
}

async function obtenerPorId(id, clienteId) {
  const result = await pool.query(
    `SELECT * FROM alertas
     WHERE id = $1 AND cliente_id = $2`,
    [id, clienteId]
  );
  return result.rows[0] || null;
}

async function agregarComentario({ id, clienteId, comentario, usuarioId, usuarioUsername }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id, cliente_id FROM alertas
       WHERE id = $1 AND cliente_id = $2
       FOR UPDATE`,
      [id, clienteId],
    );
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const accion = await alertaAccionesService.insertar(client, {
      alertaId: result.rows[0].id,
      clienteId: result.rows[0].cliente_id,
      usuarioId,
      usuarioUsername,
      accion: 'agregar_comentario',
      detalle: comentario,
    });
    await client.query('COMMIT');
    emitirAccion(accion);
    return accion;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Solo actualiza si la alerta pertenece al cliente logueado
async function actualizarEstado({ id, estado, clienteId, comentario, usuarioId, usuarioUsername }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const actualResult = await client.query(
      `SELECT * FROM alertas
       WHERE id = $1 AND cliente_id = $2
       FOR UPDATE`,
      [id, clienteId]
    );
    if (actualResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const estadoAnterior = actualResult.rows[0].estado;
    if (estadoAnterior === estado) {
      await client.query('ROLLBACK');
      return {
        alerta: actualResult.rows[0],
        auditoria: null,
      };
    }

    const params = [estado, id, clienteId];
    let setComentario = '';
    if (comentario !== undefined) {
      params.push(comentario);
      setComentario = `, comentario = $${params.length}`;
    }
    const result = await client.query(
      `UPDATE alertas SET estado = $1${setComentario}
       WHERE id = $2 AND cliente_id = $3
       RETURNING *`,
      params
    );
    const alerta = result.rows[0];
    const accion = await alertaAccionesService.insertar(client, {
      alertaId: alerta.id,
      clienteId: alerta.cliente_id,
      usuarioId,
      usuarioUsername,
      accion: estado === 'atendida' ? 'marcar_atendida' : 'reabrir_alerta',
      detalle: comentario,
    });
    await client.query('COMMIT');
    emitirAccion(accion);
    return {
      alerta,
      auditoria: {
        estadoAnterior,
        estadoNuevo: estado,
        comentario: comentario ?? null,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function distribucionPorVariable({ dispositivo, clienteId } = {}) {
  const params = [clienteId];
  let where = 'WHERE a.cliente_id = $1';
  if (dispositivo) {
    params.push(dispositivo);
    where += ` AND a.dispositivo_codigo = $${params.length}`;
  }
  const result = await pool.query(
    `SELECT a.variable, COUNT(*) as cantidad
     FROM alertas a
     ${where}
     GROUP BY a.variable
     ORDER BY cantidad DESC`,
    params
  );
  return result.rows;
}

module.exports = {
  registrar,
  evaluarEpisodio,
  listar,
  contarParaExportacion,
  listarParaExportacion,
  obtenerPorId,
  agregarComentario,
  actualizarEstado,
  distribucionPorVariable,
};
