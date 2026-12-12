# API and UI Contracts

## Authorization matrix

| Capability | `admin` | `comun` | `platform_admin` |
|---|---|---|---|
| Tenant Monitoreo and Histórico | Yes, own tenant | Yes, own tenant | No tenant-data access |
| Read Auditoría > Alertas | Yes, own tenant | Yes, own tenant | No tenant-data access |
| Read tenant configuration | Yes | Yes | Platform operations only |
| Edit thresholds, interval, or firmware | Yes | No (read-only explanation) | Existing platform-only operations only |
| Edit own Telegram preference | Yes | Yes | Not a tenant preference |
| Create/delete tenant devices | Yes | No | No tenant device administration |
| Alert comments | Yes, own tenant | Yes, own tenant | No tenant alert access |
| Alert state transition/reopen | Yes, own tenant | No (403) | No tenant alert access |
| Users and Public API keys | Yes, own tenant | No (403) | Platform-only capabilities remain separate |
| Activity log | Yes, own tenant | No (403) | No tenant activity access |
| CSV exports | Yes, own tenant | No (403) | No tenant export access |
| Platform password reset / Shadow interval | No tenant elevation | No | Existing platform capability |

The server is authoritative for every row above. Hiding controls in the UI
does not grant or replace backend authorization.

The tenant-role rules apply to `admin` and `comun`. `platform_admin` retains
only existing platform operations such as tenant password reset and Shadow
interval changes; it cannot access tenant data through these routes.
`comun` may edit only their own Telegram preference in Configuración > Mi
cuenta; other operational settings remain read-only with an explanation.

## Alert comments and state

### `POST /api/alertas/:id/comentarios`

- Authenticated tenant `admin` or `comun`.
- Request JSON: `{ "comentario": "..." }`; no state field is accepted.
- The actor and tenant are read from the authenticated request context.
- Persist a separate `agregar_comentario` action in alert history.
- Successful response represents the persisted comment/action.
- Return 404 when the alert is not in the caller's tenant.
- Reject invalid comment length using the existing 3–500 character rule.
- Must not alter `estado`.
- Migration 029 permits the `agregar_comentario` action and adds the nullable
  recovery timestamp without backfill.

### `PATCH /api/alertas/:id`

- Admin only; common receives 403 for attempts to transition or reopen.
- Preserve the existing request and response contract for state transitions.
- Preserve existing admin workflow and history/audit recording.
- Tenant mismatch remains non-disclosing (404).

### `GET /api/alertas`

- Tenant identity is resolved from authentication.
- Optional `variable` filters to one supported sensor variable.
- Optional `busqueda` is trimmed, limited to 100 characters, and performs a
  case-insensitive substring search over device code, name, location, and
  alert variable.
- Search and variable filters apply before both total counting and server
  pagination; device details remain tenant-scoped.
- Recovery time is independent from management state and may be null for
  legacy alerts.

## Historical readings

### `GET /api/lecturas`

- Tenant identity is resolved from authentication.
- Filters: optional device, inclusive civil-date range, one-based page, and
  page limit.
- Apply the configured `HISTORICO_TIME_ZONE` to both date bounds.
- Response contains `{ data, pagina, limite, total }`, with `data` limited by
  the requested page and `total` counting all matching rows.

### `GET /api/lecturas/agregado`

- Uses the same tenant, device, date, and time-zone predicates as the table.
- Supports the existing range/period contract, selecting hourly, daily, or
  weekly server-side buckets based on range.
- Each returned series identifies its device; `Todos` never combines devices.

## Device fleet status

### `GET /api/dispositivos/estado`

- Returns only active devices assigned to the authenticated tenant.
- Each device includes its connection state and `alertas_abiertas`, the
  tenant-scoped count of alerts whose management state is `pendiente`.
- Fleet summary counts online devices, devices without recent data, and
  devices with one or more open alerts; the device table sorts open alerts and
  connection problems before healthy devices.

## CSV exports

All export endpoints are tenant-admin-only and use the authenticated tenant;
tenant identity is never accepted from query parameters. Missing date bounds
or invalid filters return a clear client error before a CSV response starts.
A fixed `CSV_MAX_FILAS` of 200,000 data rows is checked before streaming. A
larger result returns HTTP 422 with the found count, maximum, and a suggestion
to narrow the range or add filters; no partial CSV is sent. The server streams
rows in bounded batches with backpressure, a UTF-8 BOM, and download headers.
Five exports per minute are allowed per user across all three endpoints.

- `GET /api/lecturas/exportar.csv`: reading filters mirror Histórico.
- `GET /api/alertas/exportar.csv`: alert filters mirror Auditoría > Alertas.
- `GET /api/auditoria/exportar.csv`: activity filters mirror Registro de
  actividad.
- Every export requires a valid `fechaDesde` and `fechaHasta`.
- `separador` accepts comma or semicolon; decimal values always use `.`.
- Timestamp cells use ISO 8601 with the explicit offset for the configured
  `HISTORICO_TIME_ZONE` (default `America/Argentina/Buenos_Aires`).
- Cells beginning with `=`, `+`, `-`, or `@` are neutralized as text.
- A successful export records actor user, tenant, category, filters, and row
  count in the activity log; the CSV contents are never stored in that entry.

## Shared selector and accessible presentation

- Search by device code, name, and location; group results by location.
- Persist one tenant-scoped active device choice across tenant screens and
  validate it against current active devices on load.
- `Todos` is offered only for Histórico and Auditoría.
- At 50 devices, the selector supports rendering and search without changing
  the existing visual system.
- Reuse existing CSS variables, typefaces, sidebar, and components. States
  include text labels, interactive targets are at least 44 px, focus is
  visible, and layouts work on mobile.
