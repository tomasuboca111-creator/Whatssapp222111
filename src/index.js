import "dotenv/config";
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  areJidsSameUser,
  isJidGroup,
  isJidBroadcast,
  isJidStatusBroadcast,
  isJidNewsletter,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import pino from "pino";
import { askAI, resetHistory } from "./ai.js";

const AUTH_DIR = process.env.AUTH_DIR || "auth";
const PHONE_NUMBER = (process.env.WHATSAPP_PHONE || "").replace(/\D/g, ""); // opcional: conexión por código
const REPLY_IN_GROUPS = process.env.REPLY_IN_GROUPS !== "false"; // por defecto responde en grupos
// "mencion": en grupos solo responde si lo mencionan, le responden un mensaje o empiezan con BOT_NAME
// "todos": responde todos los mensajes del grupo
const GROUP_MODE = (process.env.GROUP_MODE || "mencion").toLowerCase();
const BOT_NAME = (process.env.BOT_NAME || "bot").toLowerCase();
const GROUP_WELCOME =
  process.env.GROUP_WELCOME ??
  "👋 ¡Hola a todos! Soy un asistente con IA. Mencioname (@) o respondé uno de mis mensajes y te contesto.";

const parseNumbers = (value) =>
  (value || "")
    .split(",")
    .map((n) => n.replace(/\D/g, ""))
    .filter(Boolean);
const ALLOWED = parseNumbers(process.env.ALLOWED_NUMBERS);
const ADMINS = parseNumbers(process.env.ADMIN_NUMBERS); // pueden usar /unirse, /salir, /grupos

const INVITE_REGEX = /chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,})/;

const logger = pino({ level: process.env.LOG_LEVEL || "silent" });

// Cola por chat para responder los mensajes en orden
const queues = new Map();
function enqueue(chatId, task) {
  const prev = queues.get(chatId) ?? Promise.resolve();
  const next = prev.then(task).catch((e) => console.error(e));
  queues.set(chatId, next);
  return next;
}

// El contenido "real" del mensaje (texto, imagen con texto, etc.)
function getContent(msg) {
  const m = msg.message;
  if (!m) return {};
  return m.ephemeralMessage?.message || m.viewOnceMessage?.message || m;
}

function getText(msg) {
  const m = getContent(msg);
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ""
  ).trim();
}

function getContextInfo(msg) {
  const m = getContent(msg);
  for (const value of Object.values(m)) {
    if (value && typeof value === "object" && value.contextInfo) return value.contextInfo;
  }
  return undefined;
}

// Número de teléfono de quien mandó el mensaje (en privado o en grupo)
function senderNumber(msg) {
  const k = msg.key;
  const jid = isJidGroup(k.remoteJid)
    ? k.participantAlt || k.participant
    : k.remoteJidAlt || k.remoteJid;
  return (jid || "").split("@")[0].split(":")[0];
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: ["Bot IA", "Chrome", "1.0.0"],
  });

  sock.ev.on("creds.update", saveCreds);

  const isMe = (jid) =>
    !!jid && (areJidsSameUser(jid, sock.user?.id) || areJidsSameUser(jid, sock.user?.lid));

  // ¿El mensaje de grupo va dirigido al bot?
  function isAddressedToBot(msg, text) {
    if (GROUP_MODE === "todos") return true;
    const ctx = getContextInfo(msg);
    if (ctx?.mentionedJid?.some(isMe)) return true; // @mención
    if (ctx?.participant && isMe(ctx.participant)) return true; // respuesta a un mensaje del bot
    return text.toLowerCase().startsWith(BOT_NAME); // "bot, ¿qué hora es?"
  }

  const greeted = new Set(); // evita saludar dos veces el mismo grupo
  async function sayHello(groupId) {
    if (!GROUP_WELCOME || greeted.has(groupId)) return;
    greeted.add(groupId);
    setTimeout(() => greeted.delete(groupId), 60_000);
    try {
      await sock.sendMessage(groupId, { text: GROUP_WELCOME });
    } catch (e) {
      console.error("No se pudo saludar en el grupo:", e.message);
    }
  }

  async function joinByCode(code, chatId, quoted) {
    try {
      const groupId = await sock.groupAcceptInvite(code);
      const name = groupId ? (await sock.groupMetadata(groupId)).subject : "el grupo";
      await sock.sendMessage(chatId, { text: `✅ Me uní a *${name}*.` }, { quoted });
      console.log(`👥 Me uní al grupo: ${name}`);
      if (groupId) await sayHello(groupId);
    } catch (e) {
      await sock.sendMessage(
        chatId,
        { text: "❌ No pude unirme. Revisá que el link sea válido, no haya vencido y el grupo no esté lleno." },
        { quoted }
      );
      console.error("Error al unirse al grupo:", e.message);
    }
  }

  // Comandos de administración. Devuelve true si el mensaje era un comando.
  async function handleAdminCommand(msg, chatId, text, isGroup, isAdmin) {
    const lower = text.toLowerCase();
    const invite = getContent(msg).groupInviteMessage; // tarjeta de invitación reenviada
    const linkMatch = text.match(INVITE_REGEX);
    const wantsJoin = lower.startsWith("/unirse") || (!isGroup && (invite || linkMatch));
    const isCommand = wantsJoin || lower === "/salir" || lower === "/grupos";
    if (!isCommand) return false;

    if (!isAdmin) {
      if (!isGroup) {
        await sock.sendMessage(
          chatId,
          { text: "⛔ Solo los administradores del bot pueden usar ese comando." },
          { quoted: msg }
        );
      }
      return true;
    }

    if (wantsJoin) {
      if (invite?.inviteCode) {
        try {
          await sock.groupAcceptInviteV4(msg.key, invite);
          await sock.sendMessage(chatId, { text: `✅ Me uní a *${invite.groupName || "el grupo"}*.` }, { quoted: msg });
          if (invite.groupJid) await sayHello(invite.groupJid);
        } catch (e) {
          console.error("Error con la invitación:", e.message);
          await sock.sendMessage(chatId, { text: "❌ No pude aceptar la invitación." }, { quoted: msg });
        }
      } else if (linkMatch) {
        await joinByCode(linkMatch[1], chatId, msg);
      } else {
        await sock.sendMessage(
          chatId,
          { text: "Mandame el link así:\n/unirse https://chat.whatsapp.com/XXXXXXXX" },
          { quoted: msg }
        );
      }
      return true;
    }

    if (lower === "/salir") {
      if (!isGroup) {
        await sock.sendMessage(chatId, { text: "Usá /salir dentro del grupo del que quieras que me vaya." }, { quoted: msg });
        return true;
      }
      await sock.sendMessage(chatId, { text: "👋 ¡Chau a todos!" });
      await sock.groupLeave(chatId);
      resetHistory(chatId);
      console.log(`🚪 Salí del grupo ${chatId}`);
      return true;
    }

    if (lower === "/grupos") {
      const groups = Object.values(await sock.groupFetchAllParticipating());
      const list = groups.length
        ? groups.map((g, i) => `${i + 1}. ${g.subject} (${g.participants.length} miembros)`).join("\n")
        : "No estoy en ningún grupo.";
      await sock.sendMessage(chatId, { text: `👥 *Mis grupos:*\n${list}` }, { quoted: msg });
      return true;
    }
    return false;
  }

  // Conexión por código de vinculación (en vez de QR) si se configuró WHATSAPP_PHONE
  if (PHONE_NUMBER && !sock.authState.creds.registered) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(PHONE_NUMBER);
        console.log(`\n🔑 Código de vinculación: ${code}`);
        console.log("WhatsApp > Dispositivos vinculados > Vincular con número de teléfono\n");
      } catch (e) {
        console.error("No se pudo pedir el código de vinculación:", e.message);
      }
    }, 3000);
  }

  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr && !PHONE_NUMBER) {
      console.log("\n📱 Escaneá este QR con WhatsApp > Dispositivos vinculados:\n");
      qrcode.generate(qr, { small: true });
    }
    if (connection === "open") {
      console.log("✅ Conectado a WhatsApp. El bot está respondiendo mensajes.");
      if (!ADMINS.length) {
        console.log("ℹ️  Configurá ADMIN_NUMBERS en .env para poder usar /unirse, /salir y /grupos.");
      }
    }
    if (connection === "close") {
      const status = lastDisconnect?.error?.output?.statusCode;
      if (status === DisconnectReason.loggedOut) {
        console.log(`🚪 Sesión cerrada. Borrá la carpeta "${AUTH_DIR}" y volvé a iniciar para vincular de nuevo.`);
        process.exit(1);
      }
      console.log("🔄 Conexión cerrada, reconectando...");
      setTimeout(start, 2000);
    }
  });

  // Cuando alguien agrega al bot a un grupo, saluda
  sock.ev.on("group-participants.update", async ({ id, participants, action }) => {
    if (action !== "add") return;
    const added = participants.some((p) =>
      typeof p === "string" ? isMe(p) : isMe(p.id) || isMe(p.lid) || isMe(p.phoneNumber)
    );
    if (added) {
      console.log(`👥 Me agregaron al grupo ${id}`);
      await sayHello(id);
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      const chatId = msg.key.remoteJid;
      if (!chatId || msg.key.fromMe) continue;
      if (isJidBroadcast(chatId) || isJidStatusBroadcast(chatId) || isJidNewsletter(chatId)) continue;

      const isGroup = !!isJidGroup(chatId);
      const sender = senderNumber(msg);
      const isAdmin = ADMINS.includes(sender);
      const text = getText(msg);

      enqueue(chatId, async () => {
        if (await handleAdminCommand(msg, chatId, text, isGroup, isAdmin)) return;

        if (!text) return;
        if (isGroup && !REPLY_IN_GROUPS) return;
        if (ALLOWED.length && !isAdmin && !ALLOWED.includes(sender)) return;
        const isReset = text.toLowerCase() === "/reset";
        if (isGroup && !isReset && !isAddressedToBot(msg, text)) return;

        const name = msg.pushName || sender;
        console.log(`📩 ${isGroup ? "[grupo] " : ""}${name}: ${text}`);

        if (isReset) {
          resetHistory(chatId);
          await sock.sendMessage(chatId, { text: "🧹 Conversación reiniciada." }, { quoted: msg });
          return;
        }

        // En grupos, la IA necesita saber quién habla
        const prompt = isGroup ? `[${name}]: ${text}` : text;

        await sock.readMessages([msg.key]);
        await sock.sendPresenceUpdate("composing", chatId);
        const reply = await askAI(chatId, prompt);
        await sock.sendPresenceUpdate("paused", chatId);
        await sock.sendMessage(chatId, { text: reply }, { quoted: msg });
        console.log(`🤖 → ${reply}`);
      });
    }
  });
}

start().catch((e) => {
  console.error("Error al iniciar:", e);
  process.exit(1);
});
