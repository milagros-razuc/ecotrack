# Specification Quality Checklist: Consulta de datos por IA (solo lectura)

**Purpose**: Validar que la especificación sea completa y verificable antes de planificar implementación.
**Created**: 2026-12-08
**Feature**: [spec.md](../spec.md)

## Calidad del contenido

- [x] La spec describe necesidades de usuario y límites, sin exponer cuerpos de implementación.
- [x] El alcance explica que el chat dentro de EcoTrack y las escrituras están fuera.
- [x] Los roles y datos permitidos están descritos para personas no técnicas.
- [x] Las secciones obligatorias de escenarios, requisitos, éxito, entidades y límites están completas.

## Completitud de requisitos

- [x] No quedan marcadores `[NEEDS CLARIFICATION]`.
- [x] Roles, aislamiento, tools, límites, fechas y campos de salida son verificables.
- [x] Los criterios de éxito son medibles.
- [x] Los criterios de éxito describen resultados y protección de datos, no dependencias.
- [x] Cada historia tiene escenarios de aceptación.
- [x] Los casos límite cubren expiración, concurrencia, datos ajenos, topes, fallos y datos adversariales.
- [x] El alcance y las exclusiones son explícitos.
- [x] Dependencias y supuestos identifican el gate de conexión con Claude y el entorno de pruebas.

## Preparación de la feature

- [x] Los requisitos funcionales cubren autenticación, revocación, privacidad, auditoría y lecturas acotadas.
- [x] Las historias cubren gestión de credenciales, conexión MVP, agregados y alertas/umbrales.
- [x] Los criterios pueden verificarse mediante tests focalizados, integración y un smoke test manual claramente identificado.
- [x] No se promete implementar OAuth; el caso se detiene y vuelve a decisión de producto.

## Notas

- La conexión real desde Claude requiere validación manual por dependencia de un proveedor externo; el procedimiento y el gate están descritos en [quickstart.md](../quickstart.md).
- El `actor_tipo` de auditoría fue inspeccionado: actualmente no tiene CHECK; conservar el rol tenant y verificarlo mediante la prueba de migración.
