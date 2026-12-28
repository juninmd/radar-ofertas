import { BaseRepository } from "./repositories.ts";
import { linkBesidePrice, type StoreLink } from "./affiliate/index.ts";
import { AD_TAG, disclosure } from "./disclosure.ts";
import { escapeHtml, sendText, SOURCE_LABEL } from "./telegram.ts";
import { log } from "./log.ts";
import { titleMatcher } from "./text.ts";

export const MAX_ALERTS_PER_CHAT = 10;
const MAX_TERMS = 6;

const fmt = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "79,90", "R$ 1.299,90" e "80" viram número; qualquer outra coisa vira null. */
export function parsePrice(raw: string): number | null {
  let t = raw.replace(/R\$/i, "").trim();
  if (!/^\d[\d.,]*$/.test(t)) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 && n < 1_000_000 ? n : null;
}

export type AlertCommand =
  | { kind: "add"; target: number | null; terms: string[] }
  | { kind: "list" }
  | { kind: "cancel"; id: number | null };

export function parseCommand(text: string): AlertCommand | null {
  const m = /^\/(alerta|alertas|cancelar)(?:@\w+)?(?:\s+(.*))?$/is.exec(text.trim());
  if (!m) return null;
  const args = (m[2] ?? "").trim();
  if (m[1].toLowerCase() === "alertas") return { kind: "list" };
  if (m[1].toLowerCase() === "cancelar") {
    const id = Number(args.replace(/^#/, ""));
    return { kind: "cancel", id: Number.isInteger(id) && id > 0 ? id : null };
  }
  const [first = "", ...rest] = args.split(/\s+/).filter(Boolean);
  return { kind: "add", target: parsePrice(first), terms: rest.slice(0, MAX_TERMS).map((t) => t.slice(0, 40)) };
}

interface ProductHit {
  id: number;
  title: string;
}
interface OpenAlert {
  id: number;
  chat_id: string;
  target: number;
  title: string;
  url: string;
  source: string;
  external_id: string;
}

export class PriceAlertRepository extends BaseRepository {
  /** Produto visto por último cujo título tem todos os termos. O LIKE do SQLite não ignora acento ("cafe" x "Café"). */
  findProduct(terms: string[]): ProductHit | null {
    const matches = titleMatcher(terms);
    const products = this.db.query("SELECT id, title FROM products ORDER BY last_seen DESC, id DESC").all() as ProductHit[];
    return products.find((p) => matches(p.title)) ?? null;
  }

  /** Último preço gravado do produto (mesma conexão do restante do repositório). */
  currentPrice(productId: number): number | undefined {
    return (this.db.query("SELECT price FROM price_history WHERE product_id = $p ORDER BY captured_at DESC, id DESC LIMIT 1").get({ $p: productId }) as { price: number } | null)?.price;
  }

  hasOpen(chatId: string, productId: number): boolean {
    return this.db.query("SELECT 1 FROM price_alerts WHERE chat_id = $c AND product_id = $p AND fired_at IS NULL").get({ $c: chatId, $p: productId }) !== null;
  }

  countOpen(chatId: string): number {
    return (this.db.query("SELECT COUNT(*) n FROM price_alerts WHERE chat_id = $c AND fired_at IS NULL").get({ $c: chatId }) as { n: number }).n;
  }

  /** Um alerta aberto por chat e produto: repetir o comando (ex.: sem ver a confirmação) só troca o alvo. */
  add(chatId: string, productId: number, target: number): number {
    const open = this.db.query("SELECT id FROM price_alerts WHERE chat_id = $c AND product_id = $p AND fired_at IS NULL").get({ $c: chatId, $p: productId }) as { id: number } | null;
    if (open) {
      this.db.query("UPDATE price_alerts SET target = $t WHERE id = $id").run({ $t: target, $id: open.id });
      return open.id;
    }
    return Number(
      this.db.query("INSERT INTO price_alerts (chat_id, product_id, target) VALUES ($c, $p, $t)").run({ $c: chatId, $p: productId, $t: target })
        .lastInsertRowid,
    );
  }

  listOpen(chatId: string): { id: number; title: string; target: number }[] {
    return this.db
      .query(
        `SELECT a.id, p.title, a.target FROM price_alerts a JOIN products p ON p.id = a.product_id
         WHERE a.chat_id = $c AND a.fired_at IS NULL ORDER BY a.id`,
      )
      .all({ $c: chatId }) as { id: number; title: string; target: number }[];
  }

  cancel(chatId: string, id: number): boolean {
    return this.db.query("DELETE FROM price_alerts WHERE id = $id AND chat_id = $c AND fired_at IS NULL").run({ $id: id, $c: chatId }).changes > 0;
  }

  /** Todos os alertas abertos numa consulta só: o ciclo cruza com os preços coletados em memória. */
  allOpen(): OpenAlert[] {
    return this.db
      .query(
        `SELECT a.id, a.chat_id, a.target, p.title, p.url, p.source, p.external_id
         FROM price_alerts a JOIN products p ON p.id = a.product_id WHERE a.fired_at IS NULL`,
      )
      .all() as OpenAlert[];
  }

  markFired(id: number) {
    this.db.query("UPDATE price_alerts SET fired_at = datetime('now') WHERE id = $id").run({ $id: id });
  }
}

/** Resposta HTML do comando, ou null quando o texto não é um comando de alerta. */
export function handleCommand(chatId: string, text: string, repo = new PriceAlertRepository()): string | null {
  const cmd = parseCommand(text);
  if (!cmd) return null;
  if (cmd.kind === "list") {
    const rows = repo.listOpen(chatId);
    if (!rows.length) return "Você não tem alertas. Exemplo: <code>/alerta 80 whey 900g</code>";
    return "🔔 <b>Seus alertas</b>\n" + rows.map((r) => `#${r.id} ${escapeHtml(r.title)} — até ${fmt(r.target)}`).join("\n") + "\n\nPara remover: <code>/cancelar &lt;número&gt;</code>";
  }
  if (cmd.kind === "cancel") {
    if (cmd.id === null) return "Informe o número do alerta: <code>/cancelar 3</code>";
    return repo.cancel(chatId, cmd.id) ? `Alerta #${cmd.id} removido.` : "Não encontrei esse alerta.";
  }
  if (cmd.target === null || cmd.terms.length === 0) return "Use: <code>/alerta &lt;preço&gt; &lt;produto&gt;</code>, por exemplo <code>/alerta 80 whey 900g</code>";
  const product = repo.findProduct(cmd.terms);
  if (!product) return "Não achei esse produto no radar. Tente menos palavras do título.";
  const now = repo.currentPrice(product.id);
  if (now !== undefined && now <= cmd.target) return `Já está em ${fmt(now)}, igual ou abaixo de ${fmt(cmd.target)}. Escolha um valor menor para ser avisado de uma queda.`;
  if (!repo.hasOpen(chatId, product.id) && repo.countOpen(chatId) >= MAX_ALERTS_PER_CHAT) return `Limite de ${MAX_ALERTS_PER_CHAT} alertas. Remova um com <code>/cancelar &lt;número&gt;</code>.`;
  const id = repo.add(chatId, product.id, cmd.target);
  return `🔔 Alerta #${id} criado: <b>${escapeHtml(product.title)}</b>\nAviso quando chegar a ${fmt(cmd.target)} ou menos${now !== undefined ? ` (agora ${fmt(now)})` : ""}.`;
}

/** Dispara os alertas cujo produto foi coletado neste ciclo a um preço no alvo. Falha de envio mantém o alerta aberto. */
export async function fireDueAlerts(
  prices: ReadonlyMap<string, number>,
  repo = new PriceAlertRepository(),
  send: (chatId: string, html: string) => Promise<boolean> = sendText,
  link: (source: string, url: string) => Promise<StoreLink> = linkBesidePrice,
): Promise<number> {
  let fired = 0;
  for (const a of repo.allOpen()) {
    const price = prices.get(`${a.source}:${a.external_id}`);
    if (price === undefined || price > a.target) continue;
    try {
      const { url, network } = await link(a.source, a.url);
      const notice = disclosure(network);
      const html =
        `${notice ? `${AD_TAG}\n` : ""}🔔 <b>Chegou no seu preço!</b>\n${escapeHtml(a.title)}\n` +
        `${fmt(price)} (seu alvo: ${fmt(a.target)}) · ${escapeHtml(SOURCE_LABEL[a.source] ?? a.source)}\n🔗 ${escapeHtml(url)}${notice ? `\n\n<i>${notice}</i>` : ""}`;
      if (await send(a.chat_id, html)) {
        repo.markFired(a.id);
        fired++;
      }
    } catch (e) {
      log.warn(`alerta #${a.id} falhou`, (e as Error).message);
    }
  }
  return fired;
}
