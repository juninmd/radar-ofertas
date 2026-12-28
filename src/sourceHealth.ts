import { BaseRepository } from "./repositories.ts";
import { config } from "./config.ts";
import { escapeHtml, sendText, SOURCE_LABEL } from "./telegram.ts";
import { log } from "./log.ts";

const KEEP_DAYS = 14;

export interface SourceStatus {
  source: string;
  lastItems: number;
  lastRunAt: string;
  lastOkAt: string | null;
  emptyStreak: number;
}

export class SourceHealthRepository extends BaseRepository {
  record(source: string, items: number) {
    this.db.query("INSERT INTO crawl_runs (source, items) VALUES ($s, $i)").run({ $s: source, $i: items });
    this.db.query("DELETE FROM crawl_runs WHERE created_at < datetime('now', $age)").run({ $age: `-${KEEP_DAYS} days` });
  }

  /** Quantas coletas seguidas, da mais recente para trás, vieram vazias (limitado a `cap`). */
  emptyStreak(source: string, cap = 50): number {
    const rows = this.db.query("SELECT items FROM crawl_runs WHERE source = $s ORDER BY id DESC LIMIT $n").all({ $s: source, $n: cap }) as { items: number }[];
    const firstOk = rows.findIndex((r) => r.items > 0);
    return firstOk === -1 ? rows.length : firstOk;
  }

  status(): SourceStatus[] {
    const sources = this.db.query("SELECT DISTINCT source FROM crawl_runs ORDER BY source").all() as { source: string }[];
    const last = this.db.query("SELECT items, created_at FROM crawl_runs WHERE source = $s ORDER BY id DESC LIMIT 1");
    const ok = this.db.query("SELECT created_at FROM crawl_runs WHERE source = $s AND items > 0 ORDER BY id DESC LIMIT 1");
    return sources.map(({ source }) => {
      const l = last.get({ $s: source }) as { items: number; created_at: string };
      const o = ok.get({ $s: source }) as { created_at: string } | null;
      return { source, lastItems: l.items, lastRunAt: l.created_at, lastOkAt: o?.created_at ?? null, emptyStreak: this.emptyStreak(source) };
    });
  }
}

/** Aviso interno: só vai ao chat de administração. Sem ele, fica no log; nunca no canal das ofertas. */
export async function notifyAdmin(html: string, send: (chatId: string, html: string) => Promise<boolean> = sendText): Promise<boolean> {
  const adminChatId = config.telegram.adminChatId.trim();
  if (adminChatId && adminChatId.toLowerCase() !== config.telegram.chatId.trim().toLowerCase()) return send(adminChatId, html);
  log.warn(html.replace(/<[^>]+>/g, "").replace(/\n/g, " "));
  return false;
}

/**
 * Grava o resultado da coleta de uma loja e avisa a administração na coleta em que a
 * sequência de zeros chega ao limite (uma vez) e quando a loja volta a entregar.
 */
export async function recordSourceRun(
  source: string,
  items: number,
  repo = new SourceHealthRepository(),
  notify: (html: string) => Promise<boolean> = (html) => notifyAdmin(html),
  threshold = config.sourceAlertAfter,
): Promise<void> {
  const before = repo.emptyStreak(source);
  repo.record(source, items);
  if (threshold <= 0) return;
  const label = escapeHtml(SOURCE_LABEL[source] ?? source);
  try {
    if (items === 0 && before + 1 === threshold) {
      await notify(`⚠️ <b>${label} sem dados há ${threshold} coletas seguidas.</b>\nPossível bloqueio anti-bot ou mudança no site; as ofertas dessa loja pararam de aparecer.`);
    } else if (items > 0 && before >= threshold) {
      await notify(`✅ <b>${label} voltou a entregar dados</b> (${items} itens).`);
    }
  } catch (e) {
    log.warn("aviso de saúde da fonte falhou", (e as Error).message);
  }
}
