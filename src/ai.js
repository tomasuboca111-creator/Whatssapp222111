import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic(); // usa ANTHROPIC_API_KEY (o `ant auth login`)

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";
const MAX_HISTORY = Number(process.env.MAX_HISTORY || 20);
const SYSTEM_PROMPT =
  process.env.SYSTEM_PROMPT ||
  "Sos un asistente amable que responde mensajes de WhatsApp en español. " +
    "Respondé de forma breve, clara y natural, como en un chat. " +
    "No uses Markdown complejo: WhatsApp solo admite *negrita*, _cursiva_ y ~tachado~.";

const GROUP_NOTE =
  "\n\nEstás en un grupo de WhatsApp. Cada mensaje empieza con el nombre de quien lo escribió entre corchetes, " +
  "por ejemplo \"[Ana]: hola\". Respondé a esa persona (podés nombrarla) y no repitas los corchetes en tu respuesta.";

// Historial por chat: Map<jid, Array<{role, content}>>
const histories = new Map();

export function resetHistory(chatId) {
  histories.delete(chatId);
}

export async function askAI(chatId, userText) {
  const history = histories.get(chatId) ?? [];
  history.push({ role: "user", content: userText });

  // Mantener solo los últimos N mensajes, empezando siempre por un mensaje del usuario
  while (history.length > MAX_HISTORY || (history.length && history[0].role !== "user")) {
    history.shift();
  }

  let reply;
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: chatId.endsWith("@g.us") ? SYSTEM_PROMPT + GROUP_NOTE : SYSTEM_PROMPT,
      output_config: { effort: "low" }, // chat: respuestas rápidas
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // si el modelo rechaza, la API reintenta con un modelo de respaldo
      messages: history,
    });

    if (response.stop_reason === "refusal") {
      reply = "Perdón, no puedo ayudarte con eso.";
    } else {
      reply = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
    }
  } catch (error) {
    history.pop(); // no guardar el mensaje si falló
    histories.set(chatId, history);
    if (error instanceof Anthropic.AuthenticationError) {
      console.error("❌ API key de Anthropic inválida o ausente (ANTHROPIC_API_KEY).");
    } else if (error instanceof Anthropic.RateLimitError) {
      console.error("⏳ Límite de uso alcanzado:", error.message);
    } else if (error instanceof Anthropic.APIError) {
      console.error(`Error de la API (${error.status}):`, error.message);
    } else {
      console.error("Error inesperado:", error);
    }
    return "Uy, tuve un problema para responder. Probá de nuevo en un rato 🙏";
  }

  if (!reply) reply = "🤔";
  history.push({ role: "assistant", content: reply });
  histories.set(chatId, history);
  return reply;
}
