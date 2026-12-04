# Guía de Vinculación de Cuentas Externas (Chub.ai y BotBooru)

Esta guía explica paso a paso cómo vincular, verificar, renovar y desvincular cuentas de **Chub.ai** y **BotBooru** desde SillyTavern.

> **Nota:** Esta función funciona tanto con multiusuario activado (`enableUserAccounts: true`) como en modo de un solo usuario (`default-user`).

---

## 1. Dónde encontrar la opción en SillyTavern

1. Abre **SillyTavern** en tu navegador.
2. En la barra superior, haz clic en el icono de **User Settings** (configuración de usuario).
3. Haz clic en el botón **Account** para abrir la ventana de perfil.
4. Desplázate hasta la sección **External Accounts**, donde verás las tarjetas de **Chub.ai** y **BotBooru**.

---

## 2. Método 1: Iniciar sesión con Usuario / Email y Contraseña

Usa este método si tu cuenta tiene contraseña directa en el sitio (cuentas tradicionales de Chub.ai o cuentas de BotBooru).

> **Importante para Chub.ai:** Si iniciaste sesión en Chub.ai con **Google, GitHub o Apple**, tu cuenta usa OAuth y no tiene contraseña tradicional. En ese caso, pasa directamente al [Método 2: Token directo](#3-método-2-token-directo-recomendado-para-googleoauth-en-chubai).

### Pasos

1. En la tarjeta de **Chub.ai** o **BotBooru**, haz clic en **Link** (o **Edit** si ya había una cuenta vinculada).
2. Asegúrate de estar en la pestaña **Login (Username / Email)**.
3. Escribe tu **Username or Email** y tu **Password**.
4. *(Opcional)* Marca la casilla **Save credentials on the server to renew token automatically / with 1 click**:
   - **Si la marcas:** SillyTavern guardará tus credenciales en `secrets.json` (en el servidor) para poder renovar el token con **1 clic** desde el botón **Renew Token** cuando expire.
   - **Si no la marcas:** Solo se guardará el token de sesión obtenido. Cuando expire, SillyTavern te pedirá nuevamente la contraseña o un token nuevo al pulsar **Renew Token**.
5. Haz clic en **Connect**.
6. Si los datos son correctos, el modal se cerrará y la tarjeta mostrará el estado **Connected** junto a tu `@usuario`.

---

## 3. Método 2: Token directo (recomendado para Google/OAuth en Chub.ai)

Por restricciones de seguridad de Google OAuth (`redirect_uri` bloqueado al dominio `chub.ai`), SillyTavern no puede abrir la ventana de inicio de sesión de Google directamente. Para vincular estas cuentas de forma rápida, se utiliza el token de sesión del navegador.

También puedes usar este método como respaldo en **BotBooru** pegando un token `access_token` (Bearer JWT).

En la tarjeta del servicio, haz clic en **Link** y selecciona la pestaña **Direct Token**. Tienes tres formas de obtener el token:

### Opción A: Bookmarklet de 1 clic (la más rápida)

1. En la pestaña **Direct Token**, ubica el recuadro **Quick 1-Click Token Helper**.
2. **Arrastra** el botón **Copy Chub Token** (o **Copy BotBooru Token**) hacia la **barra de marcadores/favoritos** de tu navegador. *(Solo necesitas hacerlo la primera vez; asegúrate de tener visible la barra de marcadores con `Ctrl + Shift + B` en Chrome/Edge).*
3. Abre [chub.ai](https://chub.ai) (o [botbooru.com](https://botbooru.com)) en otra pestaña e inicia sesión normalmente (por ejemplo, con Google/GitHub).
4. Estando dentro del sitio con la sesión iniciada, **haz clic en el marcador** que acabas de guardar.
5. Verás una alerta indicando que el token se copió al portapapeles (si el navegador bloquea el portapapeles, aparecerá un cuadro con el token listo para copiar con `Ctrl + C`).
6. Vuelve a SillyTavern, pega el token en el campo **URQL_TOKEN / samwise** (o **Access Token (Bearer JWT)**) y haz clic en **Connect**.

### Opción B: Comando rápido en la consola del navegador

Si prefieres no agregar un marcador:

1. En la pestaña **Direct Token** de SillyTavern, haz clic en **Copy Console Command**.
2. Ve a la pestaña de [chub.ai](https://chub.ai) o [botbooru.com](https://botbooru.com) con tu sesión ya iniciada.
3. Abre las herramientas de desarrollador (**DevTools**) presionando `F12` (o `Ctrl + Shift + I`) y entra en la pestaña **Console**.
4. Pega el comando (`Ctrl + V`) y presiona `Enter`.
   - *Nota de seguridad de Chrome/Edge:* si es la primera vez que pegas en la consola y el navegador muestra una advertencia de pegado, escribe `allow pasting`, presiona `Enter` y vuelve a pegar el comando.
5. El comando copiará el token automáticamente al portapapeles (o lo imprimirá en la consola para que lo copies).
6. Pega el token en SillyTavern y haz clic en **Connect**.

### Opción C: Obtener el token manualmente desde DevTools

1. Abre [chub.ai](https://chub.ai) o [botbooru.com](https://botbooru.com) con tu sesión iniciada y presiona `F12`.
2. Ve a la pestaña **Application** (en Chrome/Edge) o **Storage** (en Firefox).
3. Busca el token según el sitio:
   - **En Chub.ai:** entra en **Local Storage → `https://chub.ai`** y copia el valor de **`URQL_TOKEN`** (o `samwise`, sin comillas externas).
   - **En BotBooru:** entra en **Local Storage** / **Session Storage** / **Cookies** de `https://botbooru.com` y copia el valor de **`access_token`** o **`token`**.
4. Pega el token en SillyTavern y haz clic en **Connect**.

---

## 4. Verificar, Renovar y Desvincular cuentas

Una vez vinculada una cuenta, su tarjeta en **External Accounts** mostrará los siguientes botones:

- **Edit:** Permite cambiar de cuenta, alternar entre método de Login y Token directo, o activar/desactivar el guardado de credenciales.
- **Verify:** Comprueba contra la API del servicio si el token guardado sigue activo y actualiza el estado (**Connected** / **Session expired**) y la fecha de verificación.
- **Renew Token:**
  - Si guardaste credenciales en el servidor, renueva el token automáticamente en **1 clic**.
  - Si no las guardaste (o usaste token directo), abre el modal para ingresar tu contraseña o pegar un token nuevo.
- **Unlink:** Elimina el token, borra cualquier credencial guardada en el servidor y limpia el estado de vinculación tras confirmar.

---

## 5. Almacenamiento y seguridad

- **Tokens y credenciales:** Se guardan únicamente en el archivo `secrets.json` del usuario en el servidor (claves `chub_token`, `chub_credentials`, `botbooru_token` y `botbooru_credentials`). No están en la lista de claves exportables y las rutas `/api/accounts/external/*` nunca devuelven tokens ni contraseñas en sus respuestas HTTP.
- **Metadatos no sensibles:** El estado de conexión, el nombre de usuario (`username`), el método utilizado (`credentials` o `token`) y la última fecha de verificación se guardan en `external-accounts.json` dentro de la carpeta del usuario (junto a `secrets.json`, por ejemplo `data/default-user/`).
- **Importación por URL/UUID en Chub.ai:** Si tienes una cuenta de Chub.ai vinculada, las importaciones de personajes y lorebooks de Chub en SillyTavern utilizan automáticamente tu token guardado (`samwise` / `CH-API-KEY`).

---

## 6. Solución de problemas frecuentes

- **Error al iniciar sesión con usuario/contraseña en Chub.ai:** Verifica que tu cuenta no haya sido creada mediante Google, GitHub o Apple. Si usas alguno de esos proveedores, utiliza la pestaña **Direct Token**.
- **La tarjeta aparece como `Session expired`:** Haz clic en **Renew Token** para generar un nuevo token (en 1 clic si guardaste credenciales) o pega un nuevo token desde **Direct Token**.
- **El bookmarklet no copia al portapapeles:** Algunos navegadores restringen el acceso al portapapeles en páginas concretas; en ese caso el propio bookmarklet abrirá una ventana emergente (`prompt`) con el token seleccionado para que lo copies manualmente.
