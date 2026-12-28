import { config } from "./config.ts";
import { log } from "./log.ts";
import { priceSeries } from "./db.ts";
import type { DealView } from "./db.ts";
import { isPriceBug } from "./deal.ts";
import { AD_TAG, disclosure, hidesStoreData, highlight } from "./disclosure.ts";
import { discountTier } from "./tiers.ts";
import { seasonInfo } from "./season.ts";

const fmt = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const SOURCE_LABEL: Record<string, string> = {
  mercadolivre: "Mercado Livre",
  amazon: "Amazon",
  magalu: "Magazine Luiza",
  kabum: "KaBuM!",
  aliexpress: "AliExpress",
  shopee: "Shopee",
  casasbahia: "Casas Bahia",
  pontofrio: "Ponto",
  extra: "Extra",
  zoom: "Zoom",
  buscape: "Buscapé",
};

const BARS = "▁▂▃▄▅▆▇█";
export function sparkline(series: number[]): string {
  if (series.length < 2) return "";
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = max - min || 1;
  return series
    .map((v) => BARS[Math.min(BARS.length - 1, Math.floor(((v - min) / range) * (BARS.length - 1)))])
    .join("");
}

function heat(score: number): string {
  if (score >= 0.8) return "🔥🔥🔥 IMPERDÍVEL";
  if (score >= 0.6) return "🔥🔥 ÓTIMA";
  if (score >= 0.45) return "🔥 BOA";
  return "✨ razoável";
}

/** Oferta com o link que vai na mensagem; `network` diz quem paga por ele (null = link normal). */
export type LinkedDeal = DealView & { network?: string | null };

function amazonCaption(d: LinkedDeal, notice: string): string {
  return [
    `${AD_TAG} · 🔎 <b>ACHADO DO RADAR</b>`,
    `🏬 ${SOURCE_LABEL.amazon} · 🏷️ ${d.category}`,
    ``,
    `<b>${escapeHtml(d.title)}</b>`,
    ``,
    `💡 ${highlight(d)}`,
    ``,
    `👉 Veja o preço de agora na Amazon:`,
    `🔗 ${escapeHtml(d.url)}`,
    ``,
    `<i>${notice}</i>`,
  ].join("\n");
}

export function buildCaption(d: LinkedDeal): string {
  const notice = disclosure(d.network);
  if (notice && hidesStoreData(d.network)) return amazonCaption(d, notice);
  const label = SOURCE_LABEL[d.source] ?? d.source;
  const series = priceSeries(d.product_id, 24);
  const spark = sparkline(series);
  const isLowest = d.min_price > 0 && d.price <= d.min_price + 0.001;
  const economia = d.avg_price - d.price;
  const flags = new Set((d.flags ?? "").split(",").filter(Boolean));
  const priceBug = isPriceBug(d.discount_pct) && !flags.has("so-preco-de");
  const season = seasonInfo();

  const ref = flags.has("so-preco-de") ? 'vs preço "de"' : "vs preço normal";
  // Preço "de" é inflado: não estampa faixa de desconto que o histórico não confirma.
  const tier = flags.has("so-preco-de") ? null : discountTier(d.discount_pct);
  const tierTag = tier ? ` · ${tier.emoji} <b>${tier.label}</b>` : "";
  const header = priceBug
    ? [
        `⚠️🐞 <b>POSSÍVEL ERRO DE PREÇO</b> 🐞⚠️`,
        `<i>Preço muito abaixo do histórico — pode ser bug de precificação. Confira antes de comprar.</i>`,
      ]
    : [...(season.active ? [`🖤 <b>${season.label}</b>`] : []), `🔥 <b>OFERTA ${heat(d.score)}</b>`];
  const lines = [
    ...(notice ? [AD_TAG] : []),
    ...header,
    `🏬 ${label} · 🏷️ ${d.category}`,
    ``,
    `<b>${escapeHtml(d.title)}</b>`,
    ``,
    `💰 <b>${fmt(d.price)}</b>  <s>${fmt(d.avg_price)}</s>`,
    `📉 <b>-${d.discount_pct.toFixed(0)}%</b>${tierTag} · economia de ${fmt(economia)} ${ref}`,
  ];
  if (isLowest || flags.has("menor-preco-historico")) lines.push(`🏆 <b>MENOR PREÇO HISTÓRICO!</b>`);
  if (flags.has("caiu-mais")) lines.push(`🔻 <b>Caiu mais</b> desde o último alerta`);
  if (flags.has("menor-entre-lojas")) lines.push(`🛒 Mais barato entre as lojas monitoradas`);
  if (flags.has("preco-inflado-pre-evento")) lines.push(`🕵️ Comparado ao preço <b>antes da Black</b> (ignora a maquiagem)`);
  else if (flags.has("preco-maquiado")) lines.push(`🕵️ Subiu antes de baixar — desconto medido no preço antigo`);
  if (flags.has("so-preco-de")) lines.push(`ℹ️ Sem histórico ainda: desconto vs preço "de" da loja`);
  const social = socialProof(d);
  if (social) lines.push(social);
  lines.push(
    `📊 mín ${fmt(d.min_price)} · máx ${fmt(d.max_price)} · ${d.points} leituras`,
  );
  if (spark) lines.push(`📈 histórico: <code>${spark}</code>`);
  lines.push(`🎯 score ${(d.score * 100).toFixed(0)}/100`);
  if (d.ai_comment) lines.push(``, `🤖 <i>${escapeHtml(d.ai_comment)}</i>`);
  lines.push(``, `🔗 ${escapeHtml(d.url)}`);
  if (notice) lines.push(``, `<i>${notice}</i>`);
  return lines.join("\n");
}

// "🏅 Mais vendido #2 · ⭐ 4,8 (12.345 avaliações)"
export function socialProof(d: Pick<DealView, "best_seller_rank" | "badges" | "rating" | "reviews" | "sold_count">): string {
  const parts: string[] = [];
  if (d.best_seller_rank) parts.push(`🏅 Mais vendido #${d.best_seller_rank}`);
  else if ((d.badges ?? "").includes("mais-vendido")) parts.push("🏅 Mais vendido");
  if (d.rating) {
    const n = d.reviews ? ` (${d.reviews.toLocaleString("pt-BR")} avaliações)` : "";
    parts.push(`⭐ ${d.rating.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}${n}`);
  }
  if (d.sold_count) parts.push(`🛍️ ${d.sold_count.toLocaleString("pt-BR")}+ vendidos`);
  return parts.join(" · ");
}

export function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// botões inline 👍/👎 -> callback tratado pelo webhook/poller (ou via dashboard)
function keyboard(dealId: number) {
  return {
    inline_keyboard: [
      [
        { text: "👍 Curtir", callback_data: `like:${dealId}` },
        { text: "👎 Não curtir", callback_data: `dislike:${dealId}` },
      ],
    ],
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Espaça os envios: grupos/canais aceitam ~20 msg/min. Em rajada (Black
// Friday, teto de 20/ciclo) o 429 virava perda de mensagem.
let lastSend = 0;
async function pace(): Promise<void> {
  const wait = lastSend + config.telegramMinIntervalMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastSend = Date.now();
}

// Envia ao Telegram respeitando o rate-limit: no 429, espera `retry_after`
// e tenta de novo (até 2x). Sem isso, rajadas de ofertas tomam 429 e somem.
async function sendTelegram(
  base: string,
  endpoint: string,
  payload: Record<string, unknown>,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await pace();
    const res = await fetch(`${base}/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.status !== 429 || attempt >= 2) return res;
    const body = (await res.clone().json().catch(() => null)) as
      | { parameters?: { retry_after?: number } }
      | null;
    const wait = (body?.parameters?.retry_after ?? 1) * 1000 + 500;
    log.warn(`Telegram 429; aguardando ${wait}ms e repetindo`);
    await sleep(wait);
  }
}

/** Telegram ligado e com credenciais (o envio real pode acontecer). */
export function telegramActive(): boolean {
  return (
    config.telegram.enabled &&
    process.env.TELEGRAM_ENABLED !== "false" &&
    !!config.telegram.botToken &&
    !!config.telegram.chatId
  );
}

// Legenda de foto tem teto de 1024 chars. Cortar o HTML no meio quebra o parse
// do Telegram (400) e some com o link: nesse caso a oferta vai como texto inteiro.
export const PHOTO_CAPTION_MAX = 1024;
export function canSendAsPhoto(image: string | null | undefined, caption: string): boolean {
  return !!image && /^https?:\/\//.test(image) && caption.length <= PHOTO_CAPTION_MAX;
}

/** Mensagem de texto avulsa (alerta, resumo, aviso). Respeita o mesmo ritmo e o 429 do envio de ofertas. */
export async function sendText(chatId: string | number, html: string): Promise<boolean> {
  if (!config.telegram.enabled || process.env.TELEGRAM_ENABLED === "false" || !config.telegram.botToken) return false;
  try {
    const res = await sendTelegram(`https://api.telegram.org/bot${config.telegram.botToken}`, "sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
    if (!res.ok) log.warn(`Telegram HTTP ${res.status}`, await res.text());
    return res.ok;
  } catch (e) {
    log.warn("Falha Telegram", (e as Error).message);
    return false;
  }
}

export async function notifyDeal(d: LinkedDeal): Promise<boolean> {
  const caption = buildCaption(d);
  if (!config.telegram.enabled || process.env.TELEGRAM_ENABLED === "false") {
    log.info(`[telegram dry-run] ${d.title} ${fmt(d.price)}`);
    return false;
  }
  if (!config.telegram.botToken || !config.telegram.chatId) {
    log.warn("Telegram sem credenciais; pulando envio");
    return false;
  }
  const base = `https://api.telegram.org/bot${config.telegram.botToken}`;
  // com imagem: sendPhoto (caption tem limite de 1024 chars); sem: sendMessage
  const hasImg = !hidesStoreData(d.network) && canSendAsPhoto(d.image, caption);
  const endpoint = hasImg ? "sendPhoto" : "sendMessage";
  const payload: Record<string, unknown> = hasImg
    ? { chat_id: config.telegram.chatId, photo: d.image, caption, parse_mode: "HTML" }
    : { chat_id: config.telegram.chatId, text: caption, parse_mode: "HTML", disable_web_page_preview: false };
  payload.reply_markup = keyboard(d.id);

  try {
    let res = await sendTelegram(base, endpoint, payload);
    // se o sendPhoto falhar (imagem inacessível), faz fallback p/ texto
    if (!res.ok && hasImg) {
      log.warn(`sendPhoto falhou (${res.status}); fallback texto`);
      res = await sendTelegram(base, "sendMessage", {
        chat_id: config.telegram.chatId,
        text: caption,
        parse_mode: "HTML",
        reply_markup: keyboard(d.id),
      });
    }
    if (!res.ok) {
      log.warn(`Telegram HTTP ${res.status}`, await res.text());
      return false;
    }
    log.info(`Telegram enviado${hasImg ? " 🖼️" : ""}: ${d.title}`);
    return true;
  } catch (e) {
    log.warn("Falha Telegram", (e as Error).message);
    return false;
  }
}

// Processa callbacks de botões e comandos de chat (long-polling).
// `onCommand` devolve a resposta HTML de um comando (/alerta...) ou null para ignorar.
export async function pollCallbacks(
  onVote: (dealId: number, vote: 1 | -1, voter?: string) => void,
  offsetRef: { offset: number },
  onCommand?: (chatId: string, text: string) => string | null,
): Promise<void> {
  if (!config.telegram.enabled || process.env.TELEGRAM_ENABLED === "false" || !config.telegram.botToken) return;
  try {
    const allowed = encodeURIComponent(JSON.stringify(onCommand ? ["callback_query", "message"] : ["callback_query"]));
    const res = await fetch(
      `https://api.telegram.org/bot${config.telegram.botToken}/getUpdates?timeout=0&offset=${offsetRef.offset}&allowed_updates=${allowed}`,
    );
    if (!res.ok) return;
    const json = (await res.json()) as {
      result?: {
        update_id: number;
        callback_query?: { id: string; data?: string; from?: { id: number } };
        message?: { text?: string; chat: { id: number; type: string } };
      }[];
    };
    for (const u of json.result ?? []) {
      offsetRef.offset = u.update_id + 1;
      const msg = u.message;
      if (msg?.text && onCommand && msg.chat.type === "private") {
        const reply = onCommand(String(msg.chat.id), msg.text);
        if (reply) await sendText(msg.chat.id, reply);
        continue;
      }
      const data = u.callback_query?.data;
      if (!data) continue;
      const [action, idStr] = data.split(":");
      const id = Number(idStr);
      if (!Number.isFinite(id)) continue;
      const voter = u.callback_query?.from ? `tg:${u.callback_query.from.id}` : undefined;
      if (action === "like") onVote(id, 1, voter);
      else if (action === "dislike") onVote(id, -1, voter);
      // ack
      await fetch(
        `https://api.telegram.org/bot${config.telegram.botToken}/answerCallbackQuery`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            callback_query_id: u.callback_query!.id,
            text: action === "like" ? "👍 Registrado!" : "👎 Anotado!",
          }),
        },
      );
    }
  } catch {
    /* silencioso: poller é best-effort */
  }
}
