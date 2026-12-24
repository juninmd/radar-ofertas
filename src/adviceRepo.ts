import { BaseRepository } from "./repositories.ts";
import type { AdvicePoint } from "./buyAdvice.ts";

export interface AdviceProduct {
  id: number;
  source: string;
  title: string;
  url: string;
  category: string;
  last_seen: string;
}

export interface LatestDealMeta {
  list_price: number | null;
  flags: string;
}

const MAX_HISTORY_POINTS = 1000;

function likeTerm(term: string): string {
  return `%${term.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
}

export class AdviceRepository extends BaseRepository {
  /** Produtos cujo título contém todos os termos (sem diferenciar maiúsculas). */
  findProducts(terms: string[], limit: number): AdviceProduct[] {
    if (terms.length === 0) return [];
    const where = terms.map(() => "LOWER(title) LIKE ? ESCAPE '\\'").join(" AND ");
    return this.db
      .query(
        `SELECT id, source, title, url, category, last_seen FROM products
         WHERE ${where} ORDER BY last_seen DESC, id DESC LIMIT ?`,
      )
      .all(...terms.map(likeTerm), limit) as AdviceProduct[];
  }

  /** Série cronológica do produto; `since` no formato SQLite UTC (`YYYY-MM-DD HH:MM:SS`). */
  history(productId: number, since?: string, limit = MAX_HISTORY_POINTS): AdvicePoint[] {
    const rows = (
      since
        ? this.db
            .query(
              `SELECT price, captured_at FROM price_history
               WHERE product_id = ? AND price > 0 AND captured_at >= ?
               ORDER BY captured_at DESC, id DESC LIMIT ?`,
            )
            .all(productId, since, limit)
        : this.db
            .query(
              `SELECT price, captured_at FROM price_history
               WHERE product_id = ? AND price > 0
               ORDER BY captured_at DESC, id DESC LIMIT ?`,
            )
            .all(productId, limit)
    ) as AdvicePoint[];
    return rows.reverse();
  }

  latestDeal(productId: number): LatestDealMeta | null {
    return (this.db
      .query(
        `SELECT list_price, flags FROM deals WHERE product_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .get(productId) ?? null) as LatestDealMeta | null;
  }
}
