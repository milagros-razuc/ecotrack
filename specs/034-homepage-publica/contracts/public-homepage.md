# Contrato de la homepage pública

## Enrutamiento

| Solicitud | Respuesta esperada |
|---|---|
| `GET /` | Página pública `landing.html`, sin token y sin inicializar `shared/app.js`. |
| `GET /landing.html` | La misma página pública. |
| `GET /index.html` | Dashboard actual, con sus protecciones y dependencias sin cambios. |
| `GET /login.html` | Pantalla actual de inicio de sesión sin cambios. |

La reescritura de `/` se aplica únicamente a la ruta exacta `/`. No debe transformar solicitudes a `/api/*`, `/socket.io/*`, `/health`, ni a archivos HTML de la aplicación.

## Navegación

- Los enlaces a secciones usan fragmentos cuyo `id` existe en la misma página.
- El enlace de acceso a la aplicación apunta a `/login.html`.
- La navegación móvil puede colapsarse, pero todas las secciones deben seguir disponibles mediante enlaces accesibles.

## Datos mostrados

- Cualquier número o gráfico dentro del mockup debe estar acompañado por “Vista ilustrativa · datos de ejemplo”.
- El mockup no debe conectarse a API ni presentar los valores como lecturas reales.
- La página comunica solamente las variables y capacidades respaldadas por la tesis final y el repositorio.
