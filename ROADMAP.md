# ROADMAP · Nuvex

Plan de trabajo por prioridad. Mantén las casillas y el estado de las entregas al día.

## Próximas entregas

1. **Transferencias**. Implementada y verificada en escritorio y móvil. El explorador permanece abierto al subir. La cola admite varios lotes con un máximo de tres archivos activos y muestra el progreso y el reintento. La prueba de navegador interrumpe el segundo bloque y verifica que el primero se conserva al reintentar.
2. **Almacenamiento**. Cuota, espacio libre real, tamaño de la papelera y diez archivos activos más grandes implementados. Verificado en escritorio y móvil con una lectura del volumen de SeaweedFS. Queda pendiente una medición agregada fiable del ahorro por JPEG.
3. **Navegación y móvil**. La URL conserva búsqueda, tipo, fecha, tamaño y orden al volver o recargar. Los resultados enlazan a su carpeta y la ruta permite saltar a cualquier antecesor. Ctrl o Cmd + K enfoca la búsqueda. Mayús permite seleccionar un intervalo de la página. El clic derecho y la pulsación prolongada abren las acciones. En móvil los filtros se agrupan en un panel inferior y las acciones de selección permanecen visibles al desplazarse. Se puede deshacer el último envío a la papelera desde la vista actual.
4. **Duplicados exactos**. Implementado el aviso al subir con opción de omitir o conservar ambos. Se verifican los originales y se indexan los anteriores en segundo plano. La fase 5 también incorpora operaciones por lotes de hasta 24 elementos con resultados individuales y métricas del worker en Transferencias.
5. **Enlaces para invitados**. Aclarar el vencimiento y permiso de descarga. Mostrar mensajes específicos para enlaces vencidos, revocados o sin canjes.

Principios para todo el plan (según `AGENTS.md`):
- **Ponytail**: mínimo cambio completo; reutilizar lo existente; no añadir dependencias sin justificar; nunca recortar validación/seguridad.
- **Un cambio lógico por commit**, claro y explicado.
- **Definición de hecho por entrega**: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (+ `pnpm test:e2e` si toca flujos), docs (`backend/docs/api.md`, Swagger), claves i18n es/en y tests de la lógica no trivial.

## Fase 0 · Preparación
- [x] Verificar línea base: `pnpm dev:infra`, `pnpm migrate`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`.
- [x] Establecer commits base por área (`chore`, `feat(backend)`, `feat(web)`, `docs`). A partir de aquí, un commit por feature.
- [x] Crear rama por entrega (`feat/...`) al iniciar la Fase 1.

## Fase 1 · Prioridad alta

### 1. Gestión de cuenta del propietario — seguridad
**Objetivo:** cambiar contraseña, re‑enrolar/reiniciar TOTP, regenerar códigos de recuperación y desactivar 2FA, con re‑autenticación.
- [x] Backend: `POST /auth/password` (rota hash, revoca otras sesiones, audita).
- [x] Backend: `POST /auth/totp/enroll` + `POST /auth/totp/confirm` (nuevo secreto + códigos).
- [x] Backend: `POST /auth/recovery/regenerate`.
- [x] Backend: `POST /auth/2fa/disable` (contraseña + código) y `POST /auth/sessions/revoke-all`.
- [x] Frontend: panel «Seguridad» en Ajustes (cambio de contraseña, re‑enrolar TOTP, regenerar códigos, desactivar 2FA).
- [x] Tests: integración de endpoints y e2e de navegador del cambio de contraseña. Sin migración.

### 2. Visor de medios tipo lightbox — impacto visual
- [x] Frontend: `components/media-viewer.tsx` (lista + índice; ←/→, `Esc`, swipe, zoom).
- [x] Integrar en galería y en el explorador (navegación dentro de los medios cargados).
- [x] Paginar el visor cerca del final.
- [x] Tests: e2e del visor (se siembran dos medios listos; escritorio y móvil). Sin cambios de backend.

### 3. Descarga de carpeta (ZIP)
- [x] Backend: `GET /entries/:id/archive` (streaming, exclusión de papelera, límite de entradas, solo `ownerId`).
- [x] Frontend: acción «Descargar carpeta».
- [x] Tests: integración (contenido ZIP y rechazo de archivos). Sin migración. (e2e pendiente.)

### 4. Subidas concurrentes
- [x] Frontend: pool de 3 subidas en `hooks/use-transfers.ts`, partes secuenciales por archivo, reanudación preservada y deduplicación de carpetas.
- [x] Verificado con e2e de subida (escritorio y móvil). Unitario del planificador pendiente (se cubre en la Fase 3.10).

## Fase 2 · Prioridad media

### 5. Filtros y búsqueda avanzada
- [x] GraphQL `entries`: `kind`, `mimePrefix`, `minSize`, `maxSize`, `from`, `to` (validados).
- [x] UI: filtros de tipo, fecha y tamaño; al filtrar o buscar, se consulta toda la unidad.
- [x] Tests de integración de filtros. Sin migración.

### 6. Soporte de audio
- [x] Backend: `audio/*` se sirve inline en `mode=preview` (propietario e invitado).
- [x] Frontend: reproductor `<audio>` en el visor e icono de audio.
- [x] Tests de integración (propietario e invitado). Sin migración.

### 7. Enlaces compartidos
- [x] QR del enlace en la creación (`qr` data URL).
- [x] `POST /shares/:id/send` `{ to, code }` con Resend (valida el código; 503 si no está configurado).
- [x] Tests de integración. Sin migración. (Envío real no probado: requiere Resend configurado.)
- [x] Tope de descargas por enlace: `maxDownloads` con contador y 403 al agotarse (migración incluida).

### 8. Errores del backend en inglés
- [x] `code` estable en errores clave (auth, archivos, enlaces) vía `AppException`.
- [x] Frontend localiza por `code` (es/en) con fallback al `message`.
- [x] Test de integración de códigos. (Algunos errores aún sin `code`; el fallback los cubre.)

### 9. PWA + arrastrar carpetas del sistema
- [x] PWA: manifest, iconos (192/512 + SVG) y service worker mínimo (cachea solo estáticos; registro en producción).
- [x] Drop de carpetas del sistema con `webkitGetAsEntry` recursivo, con límites de 5000 archivos y profundidad 32.
- [x] e2e de escritorio y móvil verde.

## Fase 3 · Calidad e infraestructura

### 10. Pruebas unitarias
- [x] Backend (Jest): `common/security`, `imports/import-urls`, `files/file-entry`.
- [x] Frontend (Vitest): `lib/format`, i18n (`interpolate`) y `lib/pool`. El script raíz `test` ejecuta ambos y el CI lo usa.

### 11. Vista de auditoría
- [x] Sesiones con identificador público, dispositivo, navegador y actividad aproximada. Confirmación reciente para borrado definitivo, revocación masiva de enlaces y cierre de otras sesiones.
- [x] Auditoría de permisos al compartir, revocaciones, papelera, restauración y borrado definitivo. Limpieza de datos en memoria al detectar la pérdida de acceso.
- [x] `GET /audit` paginado por cursor (solo owner).
- [x] Panel «Actividad reciente» en Ajustes con acciones traducidas.
- [x] Test de integración de auditoría.

### 12. Observabilidad
- [x] Logs: legibles por defecto; JSON estructurado con redacción de secretos y `X-Request-Id` si `NUVEX_LOG_JSON=1`.
- [x] `/health` profundo: comprueba base de datos, Redis y S3 (con timeout) y reporta `status`/`checks`.

## Orden recomendado
1. Fase 0.
2. Cuenta → Lightbox → ZIP → Subidas concurrentes.
3. Fase 2: 5 → 6 → 7 → 8 → 9.
4. Fase 3: 10 (junto a cada feature) → 11 → 12.
