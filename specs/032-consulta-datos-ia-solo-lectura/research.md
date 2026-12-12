# Investigación: Consulta de datos por IA (solo lectura)

**Fecha de referencia**: 2026-12-08

## Decisión: capa MCP separada de API Pública

La API actual usa clave SHA-256 de alta entropía, pero su clave representa al cliente, no a una persona o rol. No tiene vencimiento ni permisos por clave; su rate limit de segunda capa se aplica por cliente. Además, `/api/public/lecturas` expone filas crudas, sin rango obligatorio. Por ello, reutilizar directamente sus rutas/middleware no satisface credenciales personales, R1, límites MCP o la regla de agregados.

**Elección**: credenciales MCP separadas y asociadas a usuario, con autenticación propia; reutilizar los servicios de lectura donde correspondan, nunca el serializer de API Pública. Este diseño preserva el aislamiento y facilita auditoría por persona.

**Alternativas consideradas**:

- Ampliar `api_keys`: descartado porque la tabla está diseñada como credencial cliente-wide y autoriza el mismo conjunto de rutas.
- Reutilizar login JWT: descartado porque las credenciales de sesión son para dashboard, pueden incluir otros scopes y no son una clave externa revocable de forma independiente.
- Una clave compartida por servicio: descartada por decisión de producto, dificulta atribución y revocación individual.

## Decisión: auditoría existente

`auditoria` dispone de `cliente_id`, `usuario_id`, `usuario_username`, `actor_tipo`, `accion`, `entidad`, `entidad_id`, `detalle` y timestamp. La migración 018 define `actor_tipo VARCHAR(30) NOT NULL DEFAULT 'tenant'`, sin CHECK. Usar `actor_tipo='tenant'` para el actor de tenant; identificar el canal mediante la acción y entidad MCP. Guardar parámetros normalizados en `detalle`, sin resultado.

**Alternativa considerada**: inventar `actor_tipo='mcp'` y añadir restricción. No es necesaria: el actor sigue siendo el usuario tenant y no existe restricción CHECK que ampliar. La migración 030 no cambia `actor_tipo`; el test debe confirmar este hecho.

## Decisión: autenticación MCP y compuerta con Claude

El MCP TypeScript SDK oficial v2 documenta Streamable HTTP con factory/handler stateless y adaptadores Express/Node. El contrato propone credencial personal en header. Claude documenta credenciales estáticas para conectores personalizados y headers `authorization`, `x-api-key` y `x-auth-token`.

La autorización MCP es opcional; para transporte HTTP, cuando se implementa autorización estándar, la especificación recomienda conformidad OAuth. El cliente concreto puede exigir OAuth. Por eso el MVP con una herramienta se prueba desde Claude antes de desarrollar las restantes; si el cliente exige OAuth y no acepta clave en header, se detiene y se devuelve a decisión de producto. OAuth no se asume ni se implementa en esta spec.

## Versiones SDK y antigüedad

Paquetes examinados y fechas de publicación:

| Paquete | Versión | Publicado | Antigüedad a 2026-12-08 |
|---|---:|---|---:|
| `@modelcontextprotocol/server` | `2.4.0` | 2026-10-23 | 46 días |
| `@modelcontextprotocol/express` | `2.0.2` | 2026-10-02 | 67 días |
| `@modelcontextprotocol/node` | `2.1.2` | 2026-10-23 | 46 días |

Los paquetes superan 14 días al corte de investigación. Revalidar publish dates antes de adoptar. Fijar versiones exactas, guardar lockfile y hacer `npm audit`; no se instalan dependencias en este paso.

Fuentes:

- [SDK TypeScript — servir con Express](https://ts.sdk.modelcontextprotocol.io/v2/serving/express.md)
- [SDK TypeScript — Streamable HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.md)
- [Autorización MCP](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [Autenticación para conectores Claude](https://claude.com/docs/connectors/building/authentication)
- [Paquete MCP server](https://www.npmjs.com/package/@modelcontextprotocol/server)
- [Paquete MCP express](https://www.npmjs.com/package/@modelcontextprotocol/express)
- [Paquete MCP node](https://www.npmjs.com/package/@modelcontextprotocol/node)

## Decisión: alias de Zod sin cambiar la versión común

El backend fija Zod compartido en `^3.23.8`; el paquete `@modelcontextprotocol/server@2.4.0` declara dependencia de Zod `^4.2.0` y la guía de herramientas usa `zod/v4`.

**Elección**: dependencia npm alias `zod4: npm:zod@4.2.0` para definiciones MCP y mantener `zod` compartido 3.x. La prueba de compatibilidad verifica ambas versiones y ejecuta los tests existentes de esquemas. El lockfile confirma resolución exacta.

**Alternativa considerada**: actualizar Zod globalmente a 4.x. Descartada por el riesgo de regresión en validadores compartidos fuera del alcance.

## Topes y tiempo

Se adopta un rango máximo de 90 días y 300 filas por invocación, devuelto completo o rechazado, nunca truncado. Los agregados de lecturas/alertas y la última lectura requieren rangos. Estado y umbrales son instantáneas sin rango. La semana actual es semana ISO local; últimos 7 días son siete fechas civiles incluyendo hoy. Cada respuesta declara rango/instante, zona y fecha de generación.
