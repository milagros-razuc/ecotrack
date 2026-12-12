# Tasks: Monitoreo, Histórico y Auditoría multidispositivo

**Input**: Design documents in
`specs/031-monitoreo-historico-auditoria/`.

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`,
`contracts/api-and-ui.md`, and `quickstart.md`.

**Tests**: Every behavior, API, authorization, persistence, and integration
change has focused test work. Run focused tests before implementation when
practical, then the broader backend suite. Use only the isolated test database
on port 5434; do not use Docker or real databases.

**Organization**: Tasks are grouped by the six user stories in `spec.md`.
Delivery follows the explicitly approved commit order, not parallel story
priority: US1, US2, US3, US4 monitoring, US4 recovery/audit, US5 CSV,
documentation point 7, and finally US6 startup OTA correction. US6 is placed
last despite its P2 priority because D6 requires the startup change to be a
separate final change with a pre-commit approval gate.

## Phase 1: Setup

**Purpose**: No new project structure, dependencies, or tooling are required.
Use the existing Node.js application, static frontend, PostgreSQL, and test
commands described in `plan.md` and `quickstart.md`.

## Phase 2: Foundational

**Purpose**: No shared blocking implementation is needed. The feature extends
existing routes, services, pages, migrations, and test fixtures. Preserve the
test-database-only and protected-firmware-file constraints from
`specs/031-monitoreo-historico-auditoria/plan.md`.

## Phase 3: User Story 1 - Operar con permisos claros (Priority: P1)

**Goal**: Enforce tenant role permissions in backend and UI, separate comments
from state changes, and preserve own-account Telegram preferences.

**Independent Test**: Authenticated admin/common requests prove 403 on
admin-only routes, 404 for another tenant's alert comment, common comment
success without state mutation, and the expected UI visibility.

### Tests for User Story 1

- [x] T001 [P] [US1] Add role and tenant contract cases for admin-only user, API-key, device, audit, and configuration routes in `backend/src/test/tenant-admin-authorization.integration.test.js`.
- [x] T002 [P] [US1] Add integration cases for common comment success, no state mutation, cross-tenant 404, common state-change 403, and preserved admin transitions in `backend/src/test/trazabilidad-alertas.integration.test.js`.
- [x] T003 [P] [US1] Add UI role assertions that common cannot access activity, users, or Public API and can still edit only Telegram preference in `frontend/shared/sidebar-role.test.js` and `frontend/shared/role-routing.test.js`.

### Implementation for User Story 1

- [x] T004 [US1] Restrict tenant administration endpoints to `admin`, preserving only documented `platform_admin` platform operations, in `backend/src/routes/usuarios.js`, `backend/src/routes/apiKeys.routes.js`, `backend/src/routes/auditoria.js`, `backend/src/routes/dispositivos.js`, `backend/src/routes/umbrales.js`, and `backend/src/routes/firmware.js`.
- [x] T005 [US1] Add validated `POST /api/alertas/:id/comentarios` with tenant-scoped lookup, `agregar_comentario` history action, no state input or mutation, and the forward-only 029 schema support required by the existing action constraint in `backend/src/routes/alertas.js`, `backend/src/services/alertas.service.js`, `backend/src/services/alerta-acciones.service.js`, `backend/src/schemas.js`, and `backend/migrations/029_alert_recovered_at.sql`.
- [x] T006 [US1] Restrict `PATCH /api/alertas/:id` state transitions to tenant admin while preserving existing admin response and history behavior in `backend/src/routes/alertas.js`.
- [x] T007 [US1] Hide admin-only navigation/actions from common and leave personal Telegram editable while showing other operational settings as read-only with explanation in `frontend/shared/app.js`, `frontend/configuracion.html`, and `frontend/auditor.html`.
- [x] T008 [US1] Run focused authorization and UI role tests, then commit point 1 with only its explicit paths after verifying tenant isolation in `backend/src/test/trazabilidad-alertas.integration.test.js`.

**Checkpoint**: Common can comment only within its tenant; backend denies all
admin-only operations, and admin state transitions continue to work.

## Phase 4: User Story 2 - Comparar histórico de dispositivos (Priority: P1)

**Goal**: Use consistent civil-date filters, server pagination, device-specific
series, period buckets, and accessible axes.

**Independent Test**: Seed distinguishable devices and readings near local
midnight; verify table/graph filters, series separation, date labels, page
limits, and totals.

### Tests for User Story 2

- [x] T009 [P] [US2] Add Buenos Aires midnight-boundary cases asserting identical date inclusion for list and aggregate routes in `backend/src/test/historico-fechas.integration.test.js`.
- [x] T010 [P] [US2] Add multi-device no-averaging and server page/total assertions in `backend/src/test/historico-fechas.integration.test.js` and `backend/src/test/lecturas.test.js`.

### Implementation for User Story 2

- [x] T011 [US2] Add configured `HISTORICO_TIME_ZONE` with default `America/Argentina/Buenos_Aires` and apply it to inclusive date bounds and aggregation buckets in `backend/src/services/lecturas.service.js`.
- [x] T012 [US2] Make `GET /api/lecturas` return server-paginated metadata when `pagina` is requested, preserving the legacy array response otherwise and using the same filters as aggregation in `backend/src/routes/lecturas.js`, `backend/src/services/lecturas.service.js`, and `backend/src/schemas.js`.
- [x] T013 [US2] Aggregate hourly, daily, or weekly by range and device without cross-device averaging in `backend/src/routes/lecturas.js` and `backend/src/services/lecturas.service.js`.
- [x] T014 [US2] Update Histórico requests and rendering for shared filters, server pages, per-device series, zero-based bounded-variable axes, and labeled temperature range in `frontend/historico.html` and `frontend/shared/historico-dashboard.test.js`.
- [x] T015 [US2] Run focused history integration tests and commit point 2 with explicit paths after confirming midnight and device-isolation cases in `backend/src/test/historico-fechas.integration.test.js`.

**Checkpoint**: A selected date range returns matching graph/table records;
all-device series remain independent and table pages are server-limited.

## Phase 5: User Story 3 - Elegir dispositivos desde el encabezado (Priority: P1)

**Goal**: Replace page-specific selectors with one searchable, location-grouped
header selector and validated tenant-scoped persistence.

**Independent Test**: Render/search 50 simulated devices, navigate between
tenant pages, and verify persisted selection and inactive-device fallback.

### Tests for User Story 3

- [x] T016 [P] [US3] Add shared-selector tests for 50-device rendering, search by code/name/location, location grouping, `Todos` availability, persisted selection, and inactive fallback in `frontend/shared/device-selector.test.js`.

### Implementation for User Story 3

- [x] T017 [US3] Implement the shared accessible device selector and tenant-scoped selection logic in `frontend/shared/device-selector.js`, `frontend/shared/app.js`, and `frontend/shared/common.css`.
- [x] T018 [US3] Replace page-specific device controls in Monitoreo, Histórico, Auditoría, and Configuración while preserving existing DOM IDs and tests in `frontend/index.html`, `frontend/historico.html`, `frontend/auditor.html`, and `frontend/configuracion.html`.
- [x] T019 [US3] Run selector and existing dashboard frontend tests, then commit point 3 with explicit paths after confirming 50-device search and fallback in `frontend/shared/device-selector.test.js`.

**Checkpoint**: The same active device selection is restored across tenant
pages; `Todos` appears only in Histórico and Auditoría.

## Phase 6: User Story 4 - Reconocer el estado de la flota y de las alertas (Priority: P1)

**Goal**: Deliver point 4 fleet monitoring, then point 5 alert recovery and
accessible audit filtering/actions, each as a separate tested commit.

**Independent Test**: Render a mixed fleet and alerts with known and absent
recovery timestamps; verify ordering, text, filters, comments, and unchanged
management state.

### Point 4 tests and implementation: fleet monitoring

- [x] T020 [P] [US4] Add fleet summary, problem-first ordering, missing-label, and single-device-code assertions in `frontend/shared/dashboard-sensors.test.js`, plus tenant-scoped open-alert count assertions in `backend/src/test/dispositivos.test.js`.
- [x] T021 [US4] Return tenant-scoped open-alert counts from device status and add the fleet summary, problem-first table, explicit missing location/name text, and one selected-device code above sensor cards in `backend/src/services/dispositivos.service.js`, `frontend/index.html`, `frontend/shared/dashboard-sensors.js`, and `specs/031-monitoreo-historico-auditoria/contracts/api-and-ui.md`.
- [x] T022 [US4] Run focused dashboard tests and commit point 4 with explicit paths after checking no synthetic readings are rendered in `frontend/shared/dashboard-sensors.test.js`.

### Point 5 tests and implementation: recovery and audit

- [X] T023 [P] [US4] Add migration/service integration cases for nullable recovery, observed recovery timestamp, no backfill, and legacy “Sin dato de recuperación” behavior in `backend/src/test/tenant-admin-authorization.integration.test.js` and `backend/src/test/trazabilidad-alertas.integration.test.js`.
- [X] T024 [P] [US4] Add UI assertions for recovered time/duration, absent recovery text, server-side variable/search parameters, and accessible action controls in `frontend/shared/audit-alerts.test.js`.
- [X] T025 [US4] Verify migration 029 is forward-only and idempotently adds nullable `alertas.recuperada_en` plus the `agregar_comentario` action without backfill in `backend/migrations/029_alert_recovered_at.sql` and `backend/src/test/tenant-admin-authorization.integration.test.js`.
- [X] T026 [US4] Set `recuperada_en` when `evaluarEpisodio` observes recovery without changing episode or notification logic in `backend/src/services/alertas.service.js`.
- [X] T027 [US4] Display recovery time and duration from persisted alert timestamp, or “Sin dato de recuperación”; add native variable/search filters backed by tenant-scoped server filtering before pagination, and accessible actions in `frontend/auditor.html`, `backend/src/routes/alertas.js`, `backend/src/services/alertas.service.js`, and `backend/src/schemas.js`.
- [X] T028 [US4] Run focused recovery, alert-search/isolation, alert-history, and UI tests in `backend/src/test/alertas.test.js`, `backend/src/test/trazabilidad-alertas.integration.test.js`, and `frontend/shared/audit-alerts.test.js`, then commit point 5 with explicit paths; do not apply migration 029 to any real database.

**Checkpoint**: Monitoring shows an accurate fleet summary; Auditoría
distinguishes recovery from management state and preserves tenant comment
permissions.

## Phase 7: User Story 5 - Exportar datos del cliente (Priority: P1)

**Goal**: Provide isolated, admin-only, bounded streaming CSV for historical
readings, alerts, and activity.

**Independent Test**: Verify common 403, required date range, 200,000-row cap,
UTF-8 BOM, CSV formula neutralization, client isolation, and metadata-only
audit record for all three export categories.

### Tests for User Story 5

- [X] T029 [P] [US5] Add export contract/integration cases for role enforcement, required range, hard 200,000-row cap and no partial response, five exports per minute across endpoints, BOM, delimiter, decimal, timestamp, all formula prefixes, client isolation, and successful audit metadata in `backend/src/test/exportaciones-csv.integration.test.js`.
- [X] T030 [P] [US5] Add UI checks that only admin sees export actions, current filters and separator are passed through, and errors are accessible in `frontend/shared/export-controls.test.js`.

### Implementation for User Story 5

- [X] T031 [US5] Implement a streaming CSV formatter with a fixed 200,000-row preflight cap, UTF-8 BOM, ISO timestamps in the configured time zone with offset, decimal point, selectable delimiter, and formula neutralization in `backend/src/services/csv-export.service.js`.
- [X] T032 [US5] Add tenant-scoped, admin-only reading, alert, and activity exports using the corresponding screen filters and required date bounds, with a shared five-per-minute user limit, in `backend/src/routes/lecturas.js`, `backend/src/routes/alertas.js`, `backend/src/routes/auditoria.js`, `backend/src/services/csv-export.service.js`, `backend/src/services/lecturas.service.js`, `backend/src/services/alertas.service.js`, and `backend/src/services/auditoria.service.js`.
- [X] T033 [US5] Record successful export actor, tenant, category, filters, and row count without CSV content in `backend/src/services/auditoria.service.js`.
- [X] T034 [US5] Add admin-only export controls using the active screen filters and accessible error/download behavior in `frontend/historico.html`, `frontend/auditor.html`, and `frontend/shared/app.js`.
- [X] T035 [US5] Run focused export and related regression tests for all three categories, confirming no partial response on cap failure, then commit point 6 with explicit paths in `backend/src/test/exportaciones-csv.integration.test.js`.

**Checkpoint**: All three exports are admin-only, tenant-scoped, filter
consistent, streamed, and auditable without storing exported content.

## Phase 8: Polish & Cross-Cutting Concerns (Point 7 documentation commit)

**Purpose**: Record final approved behavior, role exceptions, CSV contract, and
actual test evidence before the separately gated startup fix.

- [X] T036 [P] Update `specs/031-monitoreo-historico-auditoria/spec.md`, `specs/031-monitoreo-historico-auditoria/contracts/api-and-ui.md`, and affected docs to match implemented R1–R3, D1–D6, final permission matrix, and CSV behavior.
- [X] T037 Update `docs/trazabilidad-unitarias.md` with the actual test date, commands, totals, affected/new test cases by file, and any verification limitations; do not record unrun tests as passing.
- [X] T038 Run focused tests first and `npm.cmd run test:ci` from `backend/`, record actual totals, verify the two protected firmware files remain absent from `git status`, then commit point 7 with only documentation and traceability paths.

## Phase 9: User Story 6 - Iniciar en una base sin migraciones OTA (Priority: P2, final gated change)

**Goal**: Make `npm start` initialize OTA tables and canonical migration record
024 idempotently without duplicating migration-runner work.

**Independent Test**: On a fresh isolated test database, run the initializer,
verify OTA tables and exactly one `024_device_ota` ledger row, then repeat the
initializer and runner and verify there are no duplicates.

### Tests for User Story 6

- [X] T039 [P] [US6] Add a fresh-isolated-test-database startup test for missing OTA tables and migration ledger, repeated initializer, and runner compatibility in `backend/src/test/device-ota.test.js`.

### Implementation for User Story 6

- [X] T040 [US6] Make `backend/src/config/migrate.js` ensure OTA schema and canonical `024_device_ota` registration idempotently while skipping work already completed by the runner.
- [X] T041 [US6] Run the isolated fresh-database test and inspect the complete final OTA diff; show the diff and wait for explicit user approval before staging or committing any path in `backend/src/config/migrate.js` or `backend/src/test/device-ota.test.js`.
- [X] T042 [US6] After approval only, commit the startup OTA correction separately with explicit paths and the passing fresh-database test in `backend/src/test/device-ota.test.js`.

## Phase 10: Keep Configuración connection status current

**Goal**: Show the server-provided device connection state in Configuración
and refresh it without reloading or overwriting unsaved threshold edits.

### Tests

- [X] T043 [US4] Add focused frontend cases for the `/api/dispositivos/estado` source, online/non-online states, independent reading timestamp, selected-device `ecotrack:lectura` refresh, 30-second fallback polling, and polling cleanup in `frontend/shared/config-device-status.test.js`.

### Implementation

- [X] T044 [US4] Load device status from `/api/dispositivos/estado` in Configuración and refresh only connection fields on the selected-device reading event and 30-second fallback, without reloading thresholds; preserve current labels and clear the timer on page exit in `frontend/configuracion.html`.

## Phase 11: Align Auditoría and CSV presentation

**Goal**: Match Auditoría and CSV controls to the shared visual system without
changing existing endpoints, IDs, filter contracts, or table behavior.

### Tests

- [X] T045 [P] Add focused layout and interaction assertions for shared
  underlined tabs, keyboard navigation, two-row filters, table headers, CSV
  range gating/help, compact alert actions, and accessible missing-recovery
  text in `frontend/shared/auditor-layout.test.js`,
  `frontend/shared/export-controls.test.js`, and
  `frontend/shared/audit-alerts.test.js`.

### Implementation

- [X] T046 Extract shared underlined-tab styles and responsive filter/table/CSV
  presentation into `frontend/shared/common.css`; add shared CSV range-control
  gating in `frontend/shared/app.js`; update only `frontend/auditor.html` and
  `frontend/historico.html`, preserving existing IDs, handlers, backend
  contracts, error display, and 422/429 messages.

### Traceability

- [X] T047 Update `docs/trazabilidad-unitarias.md` with the actual focused and
  full-suite commands, results, timeout isolation if needed, and new test cases
  by file; commit only after the evidence is recorded.

## Dependencies & Execution Order

### Required delivery sequence

1. US1 — point 1 permissions.
2. US2 — point 2 history.
3. US3 — point 3 global device selector.
4. US4 fleet subsection — point 4 monitoring.
5. US4 recovery/audit subsection — point 5 audit and migration 029.
6. US5 — point 6 CSV.
7. Polish — point 7 specification and test-traceability documentation.
8. US6 — final startup OTA correction; pause for diff approval before commit.

Each numbered point is a separate commit and includes its focused tests. The
final OTA correction must remain uncommitted until the user approves its full
diff. No branch creation, push, amend, merge, rebase, reset, restore, or stash.

### Dependencies between stories

- US1 precedes US4 recovery UI because common comment permissions and the
  comment-only operation are established in point 1.
- US2 precedes US3 because the global selector replaces the existing history
  selector and must preserve the corrected history query contract.
- US3 precedes US4 because fleet and audit screens consume the shared device
  selection.
- US4 fleet and recovery subsections are sequential because the user's
  delivery order requires separate points 4 and 5.
- US5 follows the screens and filters it exports.
- Documentation point 7 follows all product behavior so it can report actual
  results.
- US6 follows point 7 by explicit D6 decision, despite its P2 priority.

### Parallel opportunities

- Within point 1, backend role tests and frontend visibility tests can be
  authored independently before implementation.
- Within point 2, midnight-boundary and pagination/multi-device tests can be
  authored independently before implementation.
- Within point 3, shared-selector unit tests can be prepared independently of
  replacing each page's selector.
- Within point 5, migration/recovery integration tests and frontend rendering
  tests can be prepared independently.
- Within point 6, CSV contract tests and admin UI tests can be prepared
  independently.
- Do not parallelize across numbered commits; delivery order and explicit
  per-point commit boundaries take precedence.

## Implementation Strategy

Deliver one complete point at a time: write focused tests, implement only that
point, run focused tests, commit explicit paths, then proceed to the next
number. Run the broader CI suite after point 7 and record the real outcome.
After the final OTA change is tested, present its complete diff and stop for
approval before staging or committing it.
