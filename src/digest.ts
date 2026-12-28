import { BaseRepository } from "./repositories.ts";
import { affiliateLink, type StoreLink } from "./affiliate/index.ts";
import { config } from "./config.ts";
import { AD_TAG, disclosure, hidesStoreData } from "./disclosure.ts";
import { log } from "./log.ts";
import { escapeHtml, sendText, SOURCE_LABEL, telegramActive } from "./telegram.ts";

export interface DigestDeal {
  title: string;
  source: string;
  url: string;
  price: number;
  discount_pct: number;
}

const fmt = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function localParts(now: Date, tz: string): { date: string; hour: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    log.warn(`DIGEST_TZ inválido (${tz}); usando UTC`);
    return localParts(now, "UTC");
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/** Horário de resumo já vencido hoje (o último com hora <= agora), ou null se ainda não chegou o primeiro. */
export function dueSlot(now: Date, hours: readonly number[], tz: string): string | null {
  const { date, hour } = localParts(now, tz);
  const h = [...hours].filter((x) => x <= hour).at(-1);
  return h === undefined ? null : `${date}@${String(h).padStart(2, "0")}`;
}

export class DigestLogRepository extends BaseRepository {
  wasSent(slot: string): boolean {
    return this.db.query("SELECT 1 FROM digest_log WHERE slot = $s").get({ $s: slot }) !== null;
  }
  mark(slot: string) {
    this.db.query("INSERT OR IGNORE INTO digest_log (slot) VALUES ($s)").run({ $s: slot });
    this.db.query("DELETE FROM digest_log WHERE sent_at < datetime('now', '-30 days')").run();
  }
}

export function buildDigest(items: { deal: DigestDeal; link: StoreLink }[]): string {
  const lines = items.map(({ deal, link }, i) => {
    const title = deal.title.length > 70 ? `${deal.title.slice(0, 69)}…` : deal.title;
    const store = escapeHtml(SOURCE_LABEL[deal.source] ?? deal.source);
    const price = hidesStoreData(link.network) ? "preço de agora no link" : `${fmt(deal.price)} (-${Math.round(deal.discount_pct)}%)`;
    return `${i + 1}. <b>${escapeHtml(title)}</b>\n   ${price} · ${store}\n   🔗 ${escapeHtml(link.url)}`;
  });
  const notices = [...new Set(items.map(({ link }) => disclosure(link.network)).filter((n) => n !== null))];
  return [
    `${notices.length ? `${AD_TAG} · ` : ""}🏆 <b>Top ${items.length} de hoje</b>`,
    ...lines,
    ...(notices.length ? [`<i>${notices.join("\n")}</i>`] : []),
  ].join("\n\n");
}

/**
 * Envia o "Top do dia" uma vez por horário configurado (DIGEST_HOURS). Chamado ao fim de cada
 * ciclo: o primeiro ciclo depois do horário envia; os seguintes veem o horário já registrado.
 * Retorna true quando enviou.
 */
export async function maybeSendDigest(
  getTop: (hours: number, limit: number) => DigestDeal[],
  opts: {
    now?: Date;
    repo?: DigestLogRepository;
    send?: (html: string) => Promise<boolean>;
    link?: (source: string, url: string) => Promise<StoreLink>;
  } = {},
): Promise<boolean> {
  const { hours, tz, size } = config.digest;
  if (hours.length === 0) return false;
  const send = opts.send ?? ((html) => (telegramActive() ? sendText(config.telegram.chatId, html) : Promise.resolve(false)));
  const repo = opts.repo ?? new DigestLogRepository();
  const slot = dueSlot(opts.now ?? new Date(), hours, tz);
  if (!slot || repo.wasSent(slot)) return false;

  const top = getTop(24, size).filter((d) => d.discount_pct >= config.notifyMinDiscountPct);
  if (top.length === 0) {
    repo.mark(slot); // dia sem oferta: não insiste a cada ciclo
    return false;
  }
  const link = opts.link ?? affiliateLink;
  const items = await Promise.all(top.map(async (deal) => ({ deal, link: await link(deal.source, deal.url) })));
  if (!(await send(buildDigest(items)))) return false;
  repo.mark(slot);
  return true;
}
