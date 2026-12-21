import { BaseRepository } from "./repositories.ts";

export class ClickRepository extends BaseRepository {
  record(dealId: number, source: string) {
    this.db.query("INSERT INTO clicks (deal_id, source) VALUES ($d, $s)").run({ $d: dealId, $s: source });
  }

  /** Cliques por loja na janela, para saber o que o público realmente abre. */
  bySource(hours = 24): { source: string; clicks: number }[] {
    return this.db
      .query("SELECT source, COUNT(*) clicks FROM clicks WHERE created_at >= datetime('now', $age) GROUP BY source ORDER BY clicks DESC")
      .all({ $age: `-${Math.max(1, Math.floor(hours))} hours` }) as { source: string; clicks: number }[];
  }
}
