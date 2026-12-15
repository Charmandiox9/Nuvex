# API de Nuvex

## Búsqueda asistida

`POST /api/v1/imports/deepseek/filters` utiliza la clave de DeepSeek del propietario. Requiere su cookie verificada, el encabezado `X-Nuvex-Request: 1` y un cuerpo JSON como `{"prompt":"Videos de la última semana","confirmed":true}`. La consulta debe contener entre 1 y 300 caracteres, con al menos uno distinto de espacio. La web permite revisarla antes del envío y solicita confirmación por separado para aplicar el resultado.

La respuesta 200 tiene la forma `{"q":"","type":"video","date":"week","size":"","sort":"recent"}`. El nombre parcial admite hasta 200 caracteres. Tipo, fecha y tamaño admiten una cadena vacía para quitar la restricción. Los valores disponibles son los del explorador. El orden admite `name`, `recent` o `size`. La propuesta no ejecuta búsquedas ni operaciones sobre archivos. Al aplicarla se reemplazan los filtros y la web consulta el listado habitual con la sesión actual.

Se devuelve 400 por consulta o confirmación inválida o clave ausente, 401 sin sesión, 429 al superar el límite compartido de DeepSeek y 502 ante un error de conexión o de formato del proveedor.

Swagger UI está en `/api/docs`. El documento generado está en `/api/docs-json` y se puede exportar con `pnpm openapi`. Mantén ambos en la red privada. REST vive en `/api/v1`. Los errores HTTP incluyen `statusCode`, `message` y, en los casos clave, un `code` estable traducible. Un conflicto por nombre puede incluir `suggestedName`.

## Cuenta, transferencias y enlaces

### Sesiones y acciones sensibles

La cookie de propietario verificada permite consultar `GET /auth/sessions`. Cada elemento devuelve un UUID público `id`, `current`, `createdAt`, `expiresAt`, `lastSeenAt`, `device` y `browser`. Los tres últimos pueden ser nulos. El dispositivo y navegador son estimaciones obtenidas al verificar la sesión. No sirven para decidir permisos. Se registra actividad de solicitudes autenticadas, incluso actualizaciones automáticas, como máximo cada cinco minutos. `GET /auth/me` no cuenta como actividad. `DELETE /auth/sessions/{id}` usa el UUID público y conserva la sesión actual (204). Actualiza la lista si conservabas identificadores anteriores a la migración.

El borrado definitivo (`POST /entries/{id}/purge`), el cierre de otras sesiones (`POST /auth/sessions/revoke-all`) y la revocación de enlaces en lote (`POST /shares/revoke-all`) requieren una verificación en los últimos diez minutos. Con una sesión más antigua se recibe 403 con `auth.confirmRequired`. Envía `POST /auth/reauth` con `{ "currentPassword": "…" }` y el encabezado de escritura. Un 204 permite repetir la acción en esa misma sesión sin ampliar su vencimiento. Los errores incluyen 400 por datos inválidos, 401 por sesión ausente o contraseña incorrecta y 429 por exceso de intentos.

`POST /shares/revoke-all` devuelve `{ "revoked": 3 }` (200). Abarca todos los enlaces vigentes del propietario, incluidos los que agotaron sus canjes. Los invitados pierden acceso en su próxima solicitud. Repetir la operación sin enlaces nuevos devuelve cero.

La auditoría incluye confirmaciones de identidad, cierres remotos, permisos de descarga al crear enlaces, revocaciones, envíos a la papelera, restauraciones y solicitudes de borrado definitivo. El evento `file.purge.requested` registra la solicitud. El worker registra `file.purged` cuando termina de eliminar el árbol, también al aplicar la retención automática. `target` identifica el elemento, enlace o sesión pública, o indica la cantidad de enlaces revocados en lote.

Para desactivar el segundo factor se requiere un código TOTP nuevo. Si acabas de activar el autenticador o de iniciar sesión con él, espera al código siguiente. El código de configuración y los de acceso solo se pueden consumir una vez.

### Referencia de operaciones

- **Cuenta.** `POST /auth/login` recibe usuario y contraseña. Si devuelve `enroll`, usa el QR o la clave manual. `POST /auth/totp` y `POST /auth/recovery` reciben `{ "code": "…" }` y rotan la cookie. `GET /auth/me` exige una sesión verificada.
- **Gestión de cuenta.** Con sesión verificada y la contraseña actual: `POST /auth/password` `{ currentPassword, newPassword }` rota la contraseña y revoca las demás sesiones; `POST /auth/recovery/regenerate` `{ currentPassword }` emite códigos nuevos; `POST /auth/totp/enroll` `{ currentPassword }` devuelve `qr` y `setupKey`, y `POST /auth/totp/confirm` `{ code }` activa el nuevo autenticador y devuelve códigos; `POST /auth/2fa/disable` `{ currentPassword, code }` desactiva la verificación en dos pasos; `POST /auth/sessions/revoke-all` cierra todas las sesiones salvo la actual. La contraseña nueva debe tener 8–256 caracteres.
- **Auditoría.** `GET /audit?cursor=…&limit=…` devuelve la actividad del propietario, más reciente primero y paginada por cursor. `limit` acepta de 1 a 50 y vale 50 por defecto.
- **Estado.** `GET /health` comprueba base de datos, Redis y almacenamiento y devuelve `{ status, checks }`.
- **Almacenamiento.** `GET /storage/overview` exige la cookie verificada del propietario. Devuelve `used`, `quota` y `trashBytes` en bytes como cadenas decimales. `trashBytes` incluye el tamaño original del contenido de carpetas enviadas a la papelera. `largestFiles` devuelve hasta diez archivos activos, del mayor al menor, con `id`, `name` y `size`. `volume` contiene `availableBytes`, `totalBytes` y `measuredAt`, o `null` cuando falta una medición reciente. `GET /quota` conserva el contrato `{ used, quota }`.
- **Protección de escrituras.** Las peticiones distintas de GET, HEAD y OPTIONS usan `X-Nuvex-Request: 1`. La API verifica `Origin` cuando está presente. Mantén la integración web en el mismo origen. Las cookies son HttpOnly y Secure en HTTPS.
- **Subidas.** Crea una sesión con `POST /uploads` incluyendo nombre, tamaño, MIME, huella y carpeta opcional. Consulta `GET /uploads/{id}` para descubrir bloques guardados. Envía cada parte con `PUT /uploads/{id}/parts/{number}`, `Content-Type: application/octet-stream` y su longitud. Finaliza con `POST /uploads/{id}/complete` y `{}`. `DELETE /uploads/{id}` cancela. El servidor acepta archivos de hasta 4 GiB y una cuota inicial de 100 GiB.
- **Duplicados.** En el inicio y la finalización de una subida envía `duplicates: "ask"` para comprobar coincidencias. El inicio compara la huella declarada y el tamaño con archivos activos del propietario. La finalización vuelve a comprobar el contenido almacenado. Un 409 con `code: "files.duplicate"` incluye `duplicateName`. Para omitir, cancela la sesión si ya existe. Para conservar ambos, repite la operación con `duplicates: "keep"` y usa esa opción al finalizar. El servidor añade un sufijo si el nombre está ocupado e ignora `overwrite`. Si el conflicto aparece al finalizar, reutiliza la misma sesión sin reenviar las partes. Por compatibilidad, omitir el campo equivale a `"allow"`.
- **Operaciones en lote.** `POST /entries/batch` acepta de 1 a 24 UUID distintos en `ids` y una `action` entre `move`, `copy`, `restore`, `trash` y `purge`. Incluye `parentId` para mover o copiar (cadena vacía para la raíz) y opcionalmente para restaurar. La purga requiere `confirmed: true` y verificación reciente. Un lote inválido devuelve 400 antes de operar. Un 200 contiene `items` con `id` y `status` por elemento en orden. Los éxitos son 200 o 202 para purga en cola. Los demás códigos indican fallos individuales, incluido 409 por conflicto de nombre. Los éxitos se conservan. Reintenta solo los fallidos.
- **Procesamiento.** `GET /worker/metrics` requiere sesión verificada (401 en su ausencia). Devuelve 200 con los contadores de la instalación `workers`, `waiting`, `active`, `longestActiveSeconds`, `completed` y `failed`. El tiempo se mide entre los diez trabajos activos más antiguos. El total de completados se acumula en Redis desde la activación de métricas. Los fallos corresponden a los trabajos fallidos que conserva la cola, hasta 50 con la configuración habitual.
- **Contenido.** `GET /entries/{id}/content?mode=download` devuelve el archivo original como adjunto, también si se almacena con compresión reversible. El modo `preview` sirve un formato apto para reproducción. Para audio, `preview` sirve el archivo original en línea. Una petición `Range: bytes=0-1023` devuelve 206 con `Content-Range` sobre los bytes del archivo servido. Un rango inválido devuelve 416.
- **Carpetas.** `GET /entries/{id}/archive` descarga una carpeta completa como ZIP en streaming (excluye la papelera; solo el propietario). Un archivo devuelve 400. `POST /entries/{id}/icon` (cuerpo binario de imagen) fija el icono de una carpeta, `DELETE /entries/{id}/icon` lo quita y `content?mode=icon` lo sirve.
- **Gestión de enlaces.** Con la cookie del propietario, `GET /shares/page?limit=6&status=active&cursor=…` devuelve `{ items, nextCursor? }` por fecha e identificador descendentes. Omite el cursor inicial. El límite es de 1 a 100 (20 por defecto). Sin filtro incluye todos los estados. Prevalece `revoked`, seguido de `expired`, `exhausted` (sin nuevos canjes, puede haber sesiones vigentes) y `active`. Parámetros inválidos devuelven 400 y falta de sesión, 401. `GET /shares` conserva la lista de los 100 más recientes. `DELETE /shares/{id}` revoca el acceso de forma idempotente (204).
- **Enlaces.** `POST /shares` recibe `entryId`, `hours`, `uses` y `allowDownload`. El código en claro y un QR (data URL) se devuelven al crear el enlace. `POST /shares/{id}/send` `{ to, code }` envía el enlace y el código por email con Resend; devuelve 503 si no está configurado. `POST /shares` acepta `maxDownloads` opcional; al superarse, la descarga del invitado devuelve 403. `POST /guest/{shareId}/redeem` crea la sesión de invitado. `GET /guest/{shareId}?entry=…&cursor=…&limit=…` lista el elemento y los hijos autorizados con paginación por cursor. Solicita la preparación con `POST /guest/{shareId}/preview/{id}` y lee el resultado desde `GET /guest/{shareId}/content/{id}`.

## GraphQL privado

En `POST /graphql`, incluye la cookie verificada, el encabezado de seguridad y un cuerpo JSON con `query` y `variables`. El esquema se genera desde los resolvers de NestJS. La raíz de carpetas usa una cadena vacía como `parentId`. El cursor devuelto por la API se pasa a la siguiente consulta. `size` es una cadena decimal.

```graphql
query Files($parent: String!, $cursor: String, $limit: Int) {
  entries(view: "files", parentId: $parent, cursor: $cursor, limit: $limit, sort: "name") {
    items { id name kind mime size updatedAt mediaStatus }
    nextCursor
  }
}
```

Usa `view: "gallery"` para medios y `view: "trash"` para la papelera. El argumento opcional `search` busca por nombre. `limit` acota el tamaño de página entre 1 y 100 (100 por defecto); la web usa páginas de 24. Filtros opcionales: `kind` (`file` o `folder`), `mimePrefix`, `minSize`/`maxSize` (bytes como cadena decimal) y `from`/`to` (ISO sobre `updatedAt`). Con `search` o cualquier filtro, la consulta se hace sobre toda la unidad.

La consulta privada `folderPath(id: String!)` devuelve las carpetas desde la raíz hasta la indicada en orden. Rechaza rutas incompletas o en la papelera. Búsqueda, filtros y galería excluyen descendientes de la papelera antes de paginar.

En resultados globales y galería, `items.location` indica la ruta de la carpeta contenedora con separador ` / `. La raíz se representa con una cadena vacía. En el listado local y la papelera el campo es nulo. Para navegar utiliza `parentId`.
