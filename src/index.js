import "dotenv/config";
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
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
const REPLY_IN_GROUPS = process.env.REPLY_IN_GROUPS === "true";
const ALLOWED = (process.env.ALLOWED_NUMBERS || "")
  .split(",")
  .map((n) => n.replace(/\D/g, ""))
  .filter(Boolean);

const logger = pino({ level: process.env.LOG_LEVEL || "silent" });

// Cola por chat para responder los mensajes en orden
const queues = new Map();
function enqueue(chatId, task) {
  const prev = queues.get(chatId) ?? Promise.resolve();
  const next = prev.then(task).catch((e) => console.error(e));
  queues.set(chatId, next);
  return next;
}

function getText(msg) {
  const m = msg.message;
  if (!m) return "";
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ""
  ).trim();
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

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      const chatId = msg.key.remoteJid;
      if (!chatId || msg.key.fromMe) continue;
      if (isJidBroadcast(chatId) || isJidStatusBroadcast(chatId) || isJidNewsletter(chatId)) continue;
      if (isJidGroup(chatId) && !REPLY_IN_GROUPS) continue;

      if (ALLOWED.length) {
        const sender = (msg.key.remoteJidAlt || msg.key.participantAlt || msg.key.participant || chatId).split("@")[0].split(":")[0];
        if (!ALLOWED.includes(sender)) continue;
      }

      const text = getText(msg);
      if (!text) continue;

      enqueue(chatId, async () => {
        console.log(`📩 ${msg.pushName || chatId}: ${text}`);

        if (text.toLowerCase() === "/reset") {
          resetHistory(chatId);
          await sock.sendMessage(chatId, { text: "🧹 Conversación reiniciada." }, { quoted: msg });
          return;
        }

        await sock.readMessages([msg.key]);
        await sock.sendPresenceUpdate("composing", chatId);
        const reply = await askAI(chatId, text);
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
