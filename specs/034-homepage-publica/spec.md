# Spec 034: Homepage pública de EcoTrack

**Estado:** Implementado localmente · verificación visual y suite completa pendientes  
**Fecha:** 2026-12-14  
**Fuentes de producto:** `docs/requisitos.md` y la versión final de Proyecto Final de Sistemas EcoTrack, sección 1.11.4 y capítulos 4–7.

## Objetivo

Publicar una página institucional para explicar EcoTrack a potenciales usuarios y darles acceso a la plataforma. La página debe presentar la solución integrada de nodo IoT y software, con foco principal en viveros y cultivos bajo cubierta, y como segmentos secundarios en laboratorios y PyMEs.

## Alcance

- Incorporar una homepage estática, pública y adaptable a escritorio, tablet y móvil.
- Servir la homepage en la raíz del sitio público y conservar una vista local de la portada.
- Mantener `frontend/index.html` como dashboard y conservar disponibles las rutas actuales, incluida `login.html`.
- Usar el logotipo EcoTrack ya incluido en el repositorio, sujeto a sustituirlo por el archivo adjunto si la transferencia del original vuelve a estar disponible.
- Presentar la plataforma con un panel ilustrativo claramente rotulado como demostración y con datos de ejemplo.
- No crear formulario ni promesa de solicitud comercial hasta contar con un canal de contacto aprobado.

## Requisitos de la página

- **WEB-001:** La ruta `/` debe servir la homepage sin exigir autenticación.
- **WEB-002:** La página debe comunicar que EcoTrack captura temperatura, humedad y luminosidad y permite consultar lecturas, históricos y alertas desde una interfaz web.
- **WEB-003:** El mensaje principal debe priorizar viveros y cultivos bajo cubierta; laboratorios y PyMEs se presentan como contextos adicionales.
- **WEB-004:** La página debe explicar el recorrido sensor → plataforma → información para actuar, sin requerir conocimiento de programación para entenderlo.
- **WEB-005:** Los enlaces de acceso deben dirigir a `https://app.ecotrack.ar/` y conservar navegación funcional a las secciones de la portada.
- **WEB-006:** La demostración visual no debe confundirse con información en vivo. Debe indicar de forma visible que los valores son ilustrativos.
- **WEB-007:** La homepage no debe presentar como confirmados precios comerciales, usuarios/clientes, certificaciones, testimonios, métricas de operación o funcionalidades fuera del alcance de la versión final.
- **WEB-008:** Las rutas `/index.html`, `/login.html` y las demás páginas existentes deben seguir siendo accesibles y conservar su comportamiento.
- **WEB-009:** El contenido debe usar HTML semántico, textos alternativos para imágenes, navegación por teclado, foco visible y contraste legible.
- **WEB-010:** La interfaz debe funcionar en pantallas estrechas sin desbordamiento horizontal; la navegación móvil debe seguir permitiendo llegar a las secciones.

## Criterios de aceptación

1. Una solicitud a `/` del sitio público llega a la homepage sin ejecutar el guard del dashboard.
2. `/index.html` continúa mostrando el dashboard y `/login.html` continúa mostrando el inicio de sesión.
3. La portada explica variables medidas, usos principales, alertas/históricos y funcionamiento general usando el alcance descrito en la tesis final.
4. El panel visual incluye una leyenda explícita de datos de ejemplo.
5. Todos los enlaces internos apuntan a secciones existentes y los accesos a la plataforma apuntan a `https://app.ecotrack.ar/`.
6. La vista se adapta a móvil, tablet y escritorio; los controles interactivos tienen nombre accesible y foco visible.
7. No hay precios, formulario falso, integración externa de contacto ni afirmaciones sin evidencia.
8. Las pruebas de página estática y de ruta Caddy pasan; se ejecutan primero las pruebas enfocadas y luego la suite `npm test` disponible.

## Contratos y compatibilidad

- **Ruta pública:** `/` del host `SITE_PUBLIC_HOST` → `frontend/landing.html` por reescritura en Caddy. El valor previsto es `ecotrack.ar`, sujeto a DNS y HTTPS.
- **Ruta de plataforma:** `/` del host web de la aplicación redirige a `/login.html`. La portada sigue disponible en `/landing.html`.
- **Aplicación existente:** `/index.html` sigue apuntando al dashboard protegido por `shared/app.js`; `/login.html` sigue siendo la entrada de autenticación.
- **Dependencias:** página sin llamadas a API ni scripts de sesión; estilos propios sin nuevas dependencias en tiempo de ejecución.
- **Contenido:** sitio informativo estático; no recoge ni transmite datos personales.
- **Requisitos normativos relacionados:** el sitio resume el producto de RF01, RF06–RF13, RF18–RF19 y los requisitos de interfaz RI01–RI09 de `docs/requisitos.md`; no cambia sus contratos.

## Decisiones

- Se adopta el diferencial documentado en la tesis: una solución integrada y acotada al monitoreo de temperatura, humedad y luminosidad, lista para usar por organizaciones sin que deban programar dispositivos ni construir sus propios paneles.
- El sitio público y la aplicación usan hosts distintos para evitar que el acceso vuelva a la portada. El host público se configura mediante `SITE_PUBLIC_HOST` en producción.
- No se publica una tabla de precios: los valores académicos de factibilidad no se tratan como una tarifa comercial vigente.
- La página no ofrecerá una captura de demo ni contacto comercial hasta confirmar URL, correo o teléfono de atención.

## Riesgos y límites

- La imagen WebP adjunta no pudo copiarse al repositorio por una falla DNS del servicio de transferencia. Se usará temporalmente `frontend/ecotrack-logo.png`, existente en el repositorio.
- El despliegue público depende del flujo actual de Caddy y del servicio estático nginx; la validación de la ruta se incluye en pruebas.
