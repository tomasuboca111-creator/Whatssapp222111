# 🤖 Bot de WhatsApp con IA

Bot que se conecta a tu WhatsApp y responde automáticamente los mensajes usando IA (Claude, de Anthropic).

- Se conecta escaneando un **QR** o con un **código de vinculación** (como WhatsApp Web).
- Recuerda la conversación de cada chat (últimos 20 mensajes).
- Se puede **unir a grupos** con un link de invitación y responde ahí cuando lo mencionan.
- Muestra "escribiendo…", marca los mensajes como leídos y responde citando el mensaje.
- La sesión queda guardada en la carpeta `auth/`: no hace falta volver a escanear el QR.

## Requisitos

- [Node.js](https://nodejs.org) 20 o superior
- Una API key de Anthropic: https://platform.claude.com → API Keys
- Un teléfono con WhatsApp (recomendado: un número aparte para el bot)

## Instalación

```bash
git clone <url-de-este-repo>
cd Whatssapp222111
npm install
cp .env.example .env
```

Abrí `.env` y pegá tu API key en `ANTHROPIC_API_KEY=`.

## Conectar y arrancar

```bash
npm start
```

1. Aparece un **QR** en la terminal.
2. En el teléfono: **WhatsApp → Dispositivos vinculados → Vincular un dispositivo** y escaneá el QR.
3. Cuando veas `✅ Conectado a WhatsApp`, el bot ya está respondiendo.

**¿Sin QR?** Poné tu número en `.env` (`WHATSAPP_PHONE=5491122334455`, con código de país y sin `+`). Al iniciar se muestra un código de 8 caracteres: ingresalo en **Dispositivos vinculados → Vincular con número de teléfono**.

## Configuración (`.env`)

| Variable | Qué hace |
|---|---|
| `ANTHROPIC_API_KEY` | Tu clave de la API (obligatoria) |
| `WHATSAPP_PHONE` | Conectar con código en vez de QR |
| `SYSTEM_PROMPT` | Personalidad e instrucciones del bot (ej. "Sos el asistente de mi panadería, horario 8 a 20 hs…") |
| `ADMIN_NUMBERS` | Tu número (ej. `5491122334455`): quién puede usar `/unirse`, `/salir` y `/grupos` |
| `REPLY_IN_GROUPS` | `false` para que no responda en grupos |
| `GROUP_MODE` | `mencion` (solo cuando lo nombran) o `todos` (responde todo) |
| `BOT_NAME` | Palabra que lo "llama" en grupos (ej. "bot, ¿qué hora es?") |
| `GROUP_WELCOME` | Saludo al entrar a un grupo (vacío = no saluda) |
| `ALLOWED_NUMBERS` | Solo responder a estos números (separados por coma) |
| `MAX_HISTORY` | Cuántos mensajes recuerda por chat |
| `AI_MODEL` | Modelo de Claude (por defecto `claude-opus-5-5`) |

## Grupos

Hay dos formas de meter al bot en un grupo:

1. **Agregarlo vos:** en el grupo, *Agregar participante* → el número del bot.
2. **Mandarle el link:** poné tu número en `ADMIN_NUMBERS` y mandale al bot por privado
   `/unirse https://chat.whatsapp.com/XXXXXXXX` (o simplemente el link, o reenviale la tarjeta de invitación).

Al entrar saluda. Después responde cuando:
- lo **mencionan** con `@`,
- alguien **responde** a un mensaje suyo, o
- el mensaje **empieza con "bot"** (o lo que pongas en `BOT_NAME`).

Con `GROUP_MODE=todos` responde a todos los mensajes del grupo (puede ser molesto en grupos activos).

## Comandos

| Comando | Dónde | Quién |
|---|---|---|
| `/reset` | cualquier chat | todos: borra la memoria de ese chat |
| `/unirse <link>` | privado | admins: el bot entra al grupo |
| `/salir` | en el grupo | admins: el bot se va del grupo |
| `/grupos` | privado | admins: lista los grupos donde está |

## Problemas comunes

- **"Sesión cerrada"**: borrá la carpeta `auth/` y volvé a ejecutar `npm start` para escanear de nuevo.
- **"API key inválida"**: revisá `ANTHROPIC_API_KEY` en `.env`.
- Para dejarlo corriendo siempre, usá un servidor/VPS y por ejemplo `npx pm2 start src/index.js --name bot-whatsapp`.

> ⚠️ Este bot usa la librería no oficial [Baileys](https://github.com/WhiskeySockets/Baileys) (protocolo de WhatsApp Web). WhatsApp puede bloquear números que envían spam o mensajes masivos; usalo para responder conversaciones, no para enviar mensajes no solicitados. Para uso comercial a gran escala, la opción oficial es la WhatsApp Business Cloud API de Meta.
