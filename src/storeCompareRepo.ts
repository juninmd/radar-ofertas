import { BaseRepository } from "./repositories.ts";
import type { StoreOffer } from "./storeCompare.ts";

const MAX_OFFERS = 500;

function likeTerm(term: string): string {
  return `%${term.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
}

export class StoreCompareRepository extends BaseRepository {
  /** Última leitura de cada produto dentro da janela, cujo título contém todos os termos. */
  findOffers(terms: string[], days: number): StoreOffer[] {
    if (terms.length === 0) return [];
    const safeDays = Math.min(Math.max(Math.floor(days), 1), 365);
    const where = terms.map(() => "LOWER(p.title) LIKE ? ESCAPE '\\'").join(" AND ");
    const rows = this.db
      .query(
        `SELECT p.id AS productId, p.source, p.title, p.url, p.category, ph.price, ph.captured_at AS capturedAt
         FROM products p
         JOIN price_history ph ON ph.id = (
           SELECT id FROM price_history
           WHERE product_id = p.id AND price > 0 AND captured_at >= datetime('now', ?)
           ORDER BY captured_at DESC, id DESC LIMIT 1
         )
         WHERE ${where}
         ORDER BY p.id
         LIMIT ?`,
      )
      .all(`-${safeDays} days`, ...terms.map(likeTerm), MAX_OFFERS) as StoreOffer[];
    return rows;
  }
}
