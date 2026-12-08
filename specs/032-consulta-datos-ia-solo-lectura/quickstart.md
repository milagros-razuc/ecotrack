# Quickstart y plan de validación

Este documento define comprobaciones para cuando se apruebe la implementación. **No ejecutar contra producción ni bases reales.** No usar Docker en el Paso 2. Integración PostgreSQL solo contra la base de pruebas aislada del puerto 5434.

## Prerrequisitos de prueba

- Node y dependencias del repositorio instaladas en la fase de implementación aprobada.
- PostgreSQL de pruebas dedicado en `127.0.0.1:5434`; `TEST_DATABASE_URL` debe apuntar a `hardening_*` o `*_test`, y diferir de cualquier URL de desarrollo.
- No imprimir `TEST_DATABASE_URL` ni guardar su usuario/contraseña en documentación, logs o evidencia.
- La base no contiene datos reales. Usar fixtures con clientes A y B y códigos de dispositivo distinguibles.

## Comandos focalizados previstos

Desde `backend/`, definir `TEST_DATABASE_URL` en el entorno local sin imprimirlo y ejecutar:

```powershell
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials-migration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-read-tools.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-alert-thresholds.integration.test.js
```

Cada test limpia sus credenciales, auditoría, alertas, lecturas y dispositivos creados; nombres/valores de fixture son únicos. No compartir estado entre casos.

## Matriz de aceptación en PostgreSQL 5434

1. Aplicar 030 dos veces en una base desechable y comprobar que tabla, hash único e índices siguen válidos. Confirmar que `auditoria.actor_tipo` no tiene CHECK y que la auditoría mantiene el rol tenant.
2. Crear credenciales para dos usuarios; asegurar que se guarda hash y no el secreto, que el valor completo aparece solo en la creación, que el vencimiento es de 90 días, máximo dos activas y revocación inmediata.
3. Autenticar usuario A y pedir estado/resumen/alertas/umbrales de A y B. Respuestas de B deben ser vacías o 404, sin valores o metadatos de B.
4. Probar admin, común y `platform_admin`: admin y común ven solo lo permitido en web para su cliente; común no obtiene auditoría, usuarios, API Pública ni Telegram; `platform_admin` no obtiene herramientas ni datos tenant.
5. Sembrar lecturas con valores conocidos y verificar `AVG/MIN/MAX/COUNT`, lectura final de una sola fila, filtro temporal y campos allowlistados.
6. Verificar semana ISO, últimos siete días, fin inclusivo de fecha civil, `America/Argentina/Buenos_Aires`, `rangoAplicado` y `fechaGeneracion`.
7. Probar alertas agrupadas en estados diferentes, duración de recuperación y alerta no recuperada; respuesta sin filas individuales, comentarios, usuarios o acciones.
8. Verificar exactamente 300 filas permitido y 301 rechazado sin datos parciales; rango de más de 90 días rechazado.
9. Llamar con nombres/ubicaciones adversariales y confirmar tratamiento como datos no confiables. Confirmar que no salen hashes, tokens, valores Telegram o preguntas/resultados en auditoría.
10. Forzar fallo de inserción en auditoría; la invocación no debe entregar datos.
11. Forzar límites por credencial y por IP; comprobar HTTP 429 sin ejecutar SQL de consulta.

## Comprobación real desde Claude — gate previo a otras herramientas

Requiere un endpoint HTTPS de test detrás de Caddy y una credencial personal de usuario de prueba. No copiar el secreto a prompts, archivos, logs o evidencia.

1. Configurar el conector MCP remoto para la URL `/api/mcp` y la credencial en el header acordado.
2. Conectar y comprobar que el cliente descubre solo `estado_dispositivos`.
3. Consultar dispositivos del tenant de prueba; confirmar respuesta con metadata, zona horaria y fecha de generación.
4. Revisar auditoría con el usuario de prueba: herramienta y parámetros permitidos presentes; resultado y secreto ausentes.
5. Revocar esa credencial desde Mi cuenta y verificar que la siguiente llamada queda rechazada.
6. Documentar cliente/versión, fecha, resultado y cualquier limitación sin secretos.

**Gate**: si Claude exige OAuth y no acepta una credencial personal en header, detenerse aquí. No implementar las herramientas de lecturas, alertas o umbrales hasta recibir una nueva decisión de producto.

## Regresión y dependencias

Después de incorporar SDK en una fase aprobada, comprobar publicación de cada versión exacta con al menos 14 días de antigüedad, revisar `backend/package-lock.json`, ejecutar `npm audit`, verificar que Zod compartido sigue en 3.x y el alias `zod4` resuelve la versión fijada. Ejecutar los tests de esquema existentes, luego todos los tests focalizados MCP, después la suite backend. Registrar comandos y resultados reales en `docs/trazabilidad-unitarias.md` únicamente si cambia cobertura, mapeo o estado.
