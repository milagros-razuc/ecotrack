# Contrato de la homepage pública

## Enrutamiento

| Solicitud | Respuesta esperada |
|---|---|
| `GET /` en `SITE_PUBLIC_HOST` | Página pública `landing.html`, sin token y sin inicializar `shared/app.js`. |
| `GET /` en `WEB_PUBLIC_HOST` de producción | Redirección a `/login.html`. |
| `GET /landing.html` | La misma página pública. |
| `GET /index.html` | Dashboard actual, con sus protecciones y dependencias sin cambios. |
| `GET /login.html` | Pantalla actual de inicio de sesión sin cambios. |

La reescritura pública se aplica únicamente a la ruta exacta `/`. El host de la aplicación conserva las rutas `/api/*`, `/socket.io/*`, `/health` y los archivos HTML de la aplicación.

## Navegación

- Los enlaces a secciones usan fragmentos cuyo `id` existe en la misma página.
- Los enlaces de acceso a la aplicación apuntan a `https://app.ecotrack.ar/`.
- La navegación móvil puede colapsarse, pero todas las secciones deben seguir disponibles mediante enlaces accesibles.

## Datos mostrados

- Cualquier número o gráfico dentro del mockup debe estar acompañado por “Vista ilustrativa · datos de ejemplo”.
- El mockup no debe conectarse a API ni presentar los valores como lecturas reales.
- La página comunica solamente las variables y capacidades respaldadas por la tesis final y el repositorio.
