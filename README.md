# SillyTavern (SillyTavernPlus Fork)

LLM Frontend for Power Users — Fork con integración de cuentas externas (**Chub.ai** y **BotBooru**) e importación avanzada de tarjetas, lorebooks y chats (individuales y grupales).

---

## Novedades agregadas en este fork

### 1. Vinculación de cuentas externas (Chub.ai y BotBooru)
- Nueva sección **External Accounts** dentro de **User Settings → Account** ([EXTERNAL_ACCOUNTS.md](./EXTERNAL_ACCOUNTS.md)).
- Dos métodos de conexión:
  - **Login (Usuario / Email y Contraseña):** inicio de sesión directo con opción para guardar credenciales en el servidor y permitir renovación en **1 clic** (`Renew Token`).
  - **Direct Token:** recomendado para cuentas de Chub.ai con OAuth (**Google, GitHub o Apple**) o como respaldo con JWT en BotBooru. Incluye un **bookmarklet de 1 clic**, comando para la consola de DevTools e instrucciones manuales (`URQL_TOKEN` / `samwise` en Chub.ai; `access_token` / `token` en BotBooru).
- Gestión completa desde la interfaz: estado en vivo (`Connected`, `Session expired`, `Not linked`), **Verify**, **Renew Token**, **Edit** y **Unlink**.
- Rutas backend dedicadas bajo `/api/accounts/external/*` (`/status`, `/:provider/link`, `/:provider/verify`, `/:provider/refresh`, `/:provider/unlink`, `/:provider/favorites`, `/:provider/chats`, `/:provider/chats/:chatId/export`, `/:provider/thumbnail`).
- Uso automático del token guardado al importar URLs/UUIDs de Chub.ai o BotBooru desde el gestor de contenido de SillyTavern.

### 2. Exploración e importación de favoritos y lorebooks
- Paneles **Chub.ai Favorites** y **BotBooru Favorites** en el modal de cuenta con miniaturas cacheadas mediante proxy seguro en el servidor (solo HTTPS y dominios permitidos), filtro por texto y paginación (**Load more**).
- Importación en **1 clic** de tarjetas de personajes directamente a tu librería local.
- **Auto-importación de Lorebooks (World Info):** al importar tarjetas desde favoritos o chats de Chub/BotBooru, si contienen `character_book` embebido o `related_lorebooks` en Chub, se importan automáticamente a World Info y quedan vinculados al personaje.

### 3. Importación de chats de Chub.ai (individuales y grupales)
- Panel **Chub.ai Chats** con listado paginado por cursor, filtro por título o por el nombre de cualquiera de los personajes participantes, conteo de mensajes e indicadores de coincidencia con tu librería local.
- Conversión de chats v2 de Chub.ai al formato `.jsonl` de SillyTavern preservando **swipes** (regeneraciones alternativas), fechas y metadatos (`chub_chat_id`, `chub_character_id`, `chub_full_path`).
- **Emparejamiento inteligente y descarga automática:** busca personajes locales por `chub.id`, `full_path` y coincidencia por nombre (evitando falsos positivos entre tarjetas distintas de Chub), o descarga automáticamente la tarjeta faltante antes de guardar el chat. Al descargar tarjetas de Chub también se preservan `extensions.chub.id` y `extensions.chub.full_path`.
- **Soporte completo para chats grupales (multi-personaje):**
  - Detecta chats con múltiples personajes (activos, eliminados o detectados vía `speaker_id`).
  - Resuelve e importa a **todos** los personajes participantes del chat.
  - Crea automáticamente un **chat grupal** en SillyTavern (`/api/groups/create`) incluyendo a todos los personajes resueltos en `members` y guarda el historial (`/api/chats/group/save`).
  - Asigna cada mensaje al personaje correspondiente (`name`, `original_avatar`, `force_avatar` y `extra.gen_id`) para que la visualización, avatares y regeneración en grupo funcionen correctamente.
- Creación automática de la carpeta de chats del personaje en `/api/chats/import` cuando aún no existe al importar archivos `.jsonl`.

---

## Configuración y aspectos a tener en cuenta

### Habilitar multiusuario y vinculación de cuentas (`config.yaml`)
- **Funciona en ambos modos:** la sección **User Settings → Account → External Accounts** está disponible tanto en modo de un solo usuario (`enableUserAccounts: false`, usando `default-user`) como en modo multiusuario (`enableUserAccounts: true`).
- **Si quieres cuentas independientes por usuario** (cada usuario con sus propias vinculaciones, tokens y chats aislados) y habilitar el cambio de contraseña/perfil completo, edita tu archivo `config.yaml` en la raíz del proyecto:
  ```yaml
  enableUserAccounts: true
  ```
  Luego **reinicia el servidor** de SillyTavern para que el cambio surta efecto.
- Si mantienes `enableUserAccounts: false`, verás el aviso de cuentas multiusuario deshabilitadas en el perfil, pero **igualmente podrás vincular e importar** tus cuentas de Chub.ai y BotBooru para el usuario por defecto (`default-user`).

### Consideraciones importantes y tareas pendientes / mantenimiento
- **Cuentas con Google / GitHub / Apple en Chub.ai:** usa siempre la pestaña **Direct Token** (bookmarklet, comando de consola o copia de `URQL_TOKEN` desde DevTools), ya que OAuth no permite inicio de sesión por contraseña desde el servidor.
- **Almacenamiento seguro de credenciales:**
  - Los tokens y credenciales (`chub_token`, `chub_credentials`, `botbooru_token`, `botbooru_credentials`) se almacenan únicamente en el `secrets.json` del usuario en el servidor (p. ej. `data/default-user/` o `data/<handle>/`). No se devuelven en respuestas HTTP ni forman parte de las claves exportables.
  - Los metadatos no sensibles (estado, `@usuario`, modo de autenticación y fecha de verificación) se guardan en `external-accounts.json` junto a `secrets.json`.
- **Expiración de tokens:** si vinculaste por **Direct Token** o sin marcar *"Save credentials on the server"*, cuando la sesión expire deberás ingresar un token nuevo desde **Renew Token**.
- **Personajes eliminados o privados en Chub.ai:** si un personaje de un chat ya no está disponible en Chub (`removed_characters` o `404`), se intentará emparejar con una tarjeta local existente; en chats grupales parciales, los personajes disponibles se agregan al grupo y los mensajes del personaje ausente conservan su nombre original con avatar por defecto.
- **Dependencias para pruebas unitarias:** las pruebas del módulo están en `tests/external-accounts.test.js`. Si vas a ejecutar la suite con Jest (`npm --prefix tests run test:unit`), instala antes las dependencias de pruebas con `npm --prefix tests install`.

---

## Resources

- Guía detallada de vinculación (Chub.ai y BotBooru): [EXTERNAL_ACCOUNTS.md](./EXTERNAL_ACCOUNTS.md)
- GitHub (upstream): <https://github.com/SillyTavern/SillyTavern>
- Docs: <https://docs.sillytavern.app/>
- Discord: <https://discord.gg/sillytavern>
- Reddit: <https://reddit.com/r/SillyTavernAI>

## License

AGPL-3.0
