<a name="readme-top"></a>

![][cover]

<div align="center">

[English](readme.md) | Español | [German](readme-de_de.md) | [中文](readme-zh_cn.md) | [繁體中文](readme-zh_tw.md) | [日本語](readme-ja_jp.md) | [Русский](readme-ru_ru.md) | [한국어](readme-ko_kr.md)

[![GitHub Stars](https://img.shields.io/github/stars/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/forks)
[![GitHub Issues](https://img.shields.io/github/issues/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/issues)
[![GitHub Pull Requests](https://img.shields.io/github/issues-pr/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/pulls)

</div>

---

SillyTavern ofrece una interfaz unificada para múltiples APIs de LLM (KoboldAI/CPP, Horde, NovelAI, Ooba, Tabby, OpenAI, OpenRouter, Claude, Mistral y más), un diseño adaptable a móviles, modo Novela Visual, integración con generación de imágenes vía Automatic1111 y ComfyUI, TTS, WorldInfo (lorebooks), interfaz personalizable, traducción automática, muchísimas opciones de prompts y un crecimiento ilimitado mediante extensiones de terceros.

Contamos con un [sitio web de documentación](https://docs.sillytavern.app/) para responder la mayoría de tus preguntas y ayudarte a comenzar.

## Novedades agregadas en este fork (SillyTavernPlus)

Este fork añade un módulo completo de **cuentas externas e importación avanzada** para **Chub.ai** y **BotBooru**:

### 1. Vinculación de cuentas externas (Chub.ai y BotBooru)
* Sección **External Accounts** en **User Settings → Account** (guía detallada en [EXTERNAL_ACCOUNTS.md](../EXTERNAL_ACCOUNTS.md)).
* **Dos modos de autenticación:**
  * **Login (Usuario / Email y Contraseña):** inicio de sesión directo con opción para guardar credenciales en el servidor y renovar el token en **1 clic** (`Renew Token`).
  * **Direct Token:** recomendado para cuentas de Chub.ai con OAuth (**Google, GitHub o Apple**) o como respaldo con Bearer JWT en BotBooru. Incluye **bookmarklet de 1 clic**, comando para la consola de DevTools e instrucciones manuales (`URQL_TOKEN` / `samwise` en Chub.ai; `access_token` / `token` en BotBooru).
* **Gestión de sesión:** estado en vivo (`Connected`, `Session expired`, `Not linked`), **Verify**, **Renew Token**, **Edit** y **Unlink**.
* **Rutas API `/api/accounts/external/*`** y uso automático del token guardado al importar URLs o UUIDs de Chub.ai y BotBooru.

### 2. Favoritos y auto-importación de Lorebooks
* Paneles **Chub.ai Favorites** y **BotBooru Favorites** con miniaturas proxificadas de forma segura en el servidor (solo HTTPS y dominios permitidos), filtro por texto, paginación (**Load more**) e importación de tarjetas en **1 clic**.
* Importación por URL de **BotBooru** (`botbooru.com/character/...`, `download/png/...`).
* **Auto-importación de Lorebooks (World Info):** al importar tarjetas desde favoritos o chats, los `character_book` embebidos o `related_lorebooks` de Chub se importan automáticamente a World Info y quedan vinculados al personaje.

### 3. Importación de chats de Chub.ai (individuales y grupales)
* Panel **Chub.ai Chats** con paginación por cursor, filtro por título o nombre de cualquiera de los personajes participantes, conteo de mensajes e indicadores de coincidencia en tu librería local.
* Conversión de chats v2 de Chub al formato `.jsonl` de SillyTavern preservando **swipes** (regeneraciones), fechas y metadatos (`chub_chat_id`, `chub_character_id`, `chub_full_path`).
* **Resolución inteligente de personajes:** empareja por `chub.id`, `full_path` o coincidencia por nombre (sin falsos positivos entre tarjetas distintas) o descarga automáticamente las tarjetas faltantes conservando `extensions.chub.id` y `extensions.chub.full_path`.
* **Chats grupales (multi-personaje):** detecta automáticamente chats de Chub con varios personajes, importa a **todos** los participantes, crea el grupo en SillyTavern (`/api/groups/create`) con todos en `members`, guarda el historial (`/api/chats/group/save`) y asigna cada mensaje del bot a su personaje correspondiente (`name`, `original_avatar`, `force_avatar` y `gen_id`).
* Creación automática de la carpeta de chats del personaje en `/api/chats/import` cuando aún no existe al importar archivos `.jsonl`.

### Configuración y aspectos a tener en cuenta
* **Multiusuario (`config.yaml`):** la vinculación funciona tanto en modo de un solo usuario (`enableUserAccounts: false`, bajo `default-user`) como en modo multiusuario (`enableUserAccounts: true`, con tokens y chats aislados por cuenta). Si deseas habilitar cuentas independientes y gestión completa de perfil/contraseña, configura en `config.yaml` y reinicia el servidor:
  ```yaml
  enableUserAccounts: true
  ```
* **Cuentas OAuth en Chub.ai:** si inicias sesión con Google, GitHub o Apple, utiliza la pestaña **Direct Token** (bookmarklet o consola), ya que OAuth no admite inicio de sesión por contraseña desde el servidor.
* **Seguridad:** los tokens y credenciales (`chub_token`, `chub_credentials`, `botbooru_token`, `botbooru_credentials`) se guardan únicamente en el `secrets.json` del usuario en el servidor (nunca se devuelven por HTTP ni son exportables); el estado no sensible se guarda en `external-accounts.json`.
* **Personajes eliminados en Chub.ai:** si un personaje ya no está disponible en Chub (`removed_characters` o `404`), se intenta emparejar con una copia local; en chats grupales parciales, los personajes disponibles se agregan al grupo y los mensajes del personaje ausente conservan su nombre con avatar por defecto.
* **Pruebas unitarias:** ubicadas en [tests/external-accounts.test.js](../tests/external-accounts.test.js) (instala dependencias de pruebas con `npm --prefix tests install` antes de ejecutar Jest).

## ¿Qué es SillyTavern?

SillyTavern (o ST para abreviar) es una interfaz de usuario instalada localmente que te permite interactuar con modelos LLM de generación de texto, motores de generación de imágenes y modelos de voz TTS.

Iniciado en febrero de 2023 como un fork de TavernAI 1.2.8, SillyTavern cuenta hoy con más de 300 colaboradores y 3 años de desarrollo independiente, manteniéndose como un software referente para entusiastas de la IA.

## Nuestra visión

1. Buscamos dar a los usuarios la mayor utilidad y control posibles sobre sus prompts para LLM. ¡La curva de aprendizaje forma parte de la diversión!
2. No ofrecemos servicios en línea ni alojados, ni rastreamos datos del usuario de forma programática.
3. SillyTavern es un proyecto impulsado por una comunidad dedicada de entusiastas de los LLM, y siempre será gratuito y de código abierto.

## ¿Necesito un PC potente para ejecutar SillyTavern?

Los requisitos de hardware son mínimos: funciona en cualquier equipo capaz de ejecutar NodeJS 20 o superior. Si planeas realizar inferencia de LLM en tu propia máquina, recomendamos una tarjeta gráfica NVIDIA serie 3000 con al menos 6 GB de VRAM, aunque los requisitos reales varían según el modelo y el backend que elijas.

## ¿Preguntas o sugerencias?

### Servidor de Discord

| [![][discord-shield-badge]][discord-link] | [¡Únete a nuestra comunidad de Discord!](https://discord.gg/sillytavern) Obtén soporte y comparte tus personajes y prompts favoritos. |
| :---------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |

O ponte en contacto directamente con los desarrolladores de SillyTavern:

* Discord: cohee, rossascends, wolfsblvt
* Reddit: [/u/RossAscends](https://www.reddit.com/user/RossAscends/), [/u/sillylossy](https://www.reddit.com/user/sillylossy/), [u/Wolfsblvt](https://www.reddit.com/user/Wolfsblvt/)
* [Abrir un issue en GitHub](https://github.com/SillyTavern/SillyTavern/issues)

### ¡Me gusta el proyecto! ¿Cómo puedo contribuir?

1. Envía pull requests. Aprende cómo contribuir en [CONTRIBUTING.md](../CONTRIBUTING.md).
2. Envía sugerencias de funciones y reportes de errores usando las plantillas proporcionadas.
3. Lee este README completo y consulta el sitio de documentación primero para evitar issues duplicados.

## Capturas de pantalla

<img width="500" alt="image" src="https://github.com/user-attachments/assets/9b5f32f0-c3b3-4102-b3f5-0e9213c0f50f">
<img width="500" alt="image" src="https://github.com/user-attachments/assets/913fdbaa-7d33-42f1-ae2c-89dca41c53d1">

## Instalación

Para instrucciones detalladas de instalación, visita nuestra documentación:

* **[Guía de instalación en Windows](https://docs.sillytavern.app/installation/windows/)**
* **[Guía de instalación en MacOS/Linux](https://docs.sillytavern.app/installation/linuxmacos/)**
* **[Guía de instalación en Android (Termux)](https://docs.sillytavern.app/installation/android-(termux)/)**
* **[Guía de instalación en Docker](https://docs.sillytavern.app/installation/docker/)**

## Licencia y créditos

**Este programa se distribuye con la esperanza de que sea útil,
pero SIN NINGUNA GARANTÍA; incluso sin la garantía implícita de
COMERCIABILIDAD o IDONEIDAD PARA UN PROPÓSITO PARTICULAR. Consulta la
Licencia Pública General Affero de GNU (AGPL-3.0) para más detalles.**

* [TavernAI](https://github.com/TavernAI/TavernAI) 1.2.8 por Humi: Licencia MIT
* Partes del mod TavernAITurbo de CncAnon usadas con permiso
* Modo Novela Visual inspirado en el trabajo de PepperTaco (<https://github.com/peppertaco/Tavern/>)
* Fuente Noto Sans de Google (licencia OFL)
* Lexer/Parser por Chevrotain (licencia Apache-2.0) <https://github.com/chevrotain/chevrotain>
* Tema de iconos por Font Awesome <https://fontawesome.com> (Iconos: CC BY 4.0, Fuentes: SIL OFL 1.1, Código: Licencia MIT)
* Contenido predeterminado por @OtisAlejandro (personaje y lorebook Seraphina) y @kallmeflocc (fondo conmemorativo de 10K usuarios en Discord)
* Guía de Docker por [@mrguymiah](https://github.com/mrguymiah) y [@Bronya-Rand](https://github.com/Bronya-Rand)
* Librería kokoro-js por [@hexgrad](https://github.com/hexgrad) (Licencia Apache-2.0)

## Principales colaboradores

[![Contributors](https://contrib.rocks/image?repo=SillyTavern/SillyTavern)](https://github.com/SillyTavern/SillyTavern/graphs/contributors)

<!-- LINK GROUP -->
[cover]: https://github.com/user-attachments/assets/01a6ae9a-16aa-45f2-8bff-32b5dc587e44
[discord-link]: https://discord.gg/sillytavern
[discord-shield-badge]: https://img.shields.io/discord/1100685673633153084?color=5865F2&label=discord&labelColor=black&logo=discord&logoColor=white&style=for-the-badge
