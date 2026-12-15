# Tasks: Homepage pública de EcoTrack

## Especificación y contenido

- [x] T001 Revisar requisitos del repositorio, specs vigentes y tesis final para determinar audiencia, diferencial y capacidades que pueden comunicarse.
- [x] T002 Definir la ruta raíz pública y las rutas de compatibilidad de la aplicación.
- [ ] T003 Revisar visualmente si el logo del repositorio coincide con la versión adjunta cuando vuelva a estar disponible; actualizar el asset si corresponde.

## Implementación

- [x] T004 Crear `frontend/landing.html` con contenido institucional, navegación accesible, ejemplo ilustrativo y acceso a login.
- [x] T005 Crear estilos responsive sin alterar los estilos compartidos del dashboard.
- [x] T006 Configurar `/` → `/landing.html` en Caddy local, de desarrollo y de producción; conservar las rutas existentes.
- [x] T007 Agregar prueba automatizada de contenido, enlaces, marca de datos ilustrativos y configuración de rutas Caddy.

## Verificación y documentación

- [x] T008 Ejecutar las pruebas enfocadas de la homepage y ruta Caddy; registrar comando, resultado y limitaciones.
- [ ] T009 Ejecutar la suite disponible con `npm test --prefix backend`; intento realizado, bloqueado por requisitos de DB y permiso de bind del entorno.
- [x] T010 Actualizar `docs/trazabilidad-unitarias.md` con el nuevo control estático y evidencia real de ejecución.
- [ ] T011 Revisar visualmente la página en desktop y móvil; verificar las rutas `/`, `/index.html` y `/login.html`.
- [x] T012 Enlazar los accesos a `https://app.ecotrack.ar/` y separar en producción el host público del host de la aplicación.
- [x] T013 Ejecutar los seis casos estáticos y registrar el resultado actualizado.
- [ ] T014 Verificar DNS, HTTPS y respuestas HTTP de ambos hosts después de configurar el sitio público y desplegar.

## Bloqueos registrados — 2026-12-14

- La suite completa exige `TEST_DATABASE_URL` en las pruebas de integración y varios tests no pueden abrir listeners en `0.0.0.0` (`EPERM`) en este entorno. No se obtuvo una ejecución completa aprobada.
- No se pudo iniciar un servidor local en `127.0.0.1` para revisar la página en navegador; el navegador también rechazó el protocolo `file://`. La revisión visual queda pendiente.
- El CLI de Caddy no está instalado en el entorno; la verificación automatizada comprueba que los tres Caddyfiles contienen la reescritura y conservan ambos proxies.
- La transferencia del WebP adjunto falló por DNS. Se mantiene el logo existente del repositorio y T003 queda pendiente.
