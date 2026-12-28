import { BaseRepository } from "../repositories.ts";

const DAY_MS = 86_400_000;

export class PublishLogRepository extends BaseRepository {
  /**
   * Cabe mais um post no canal? O limite diário também espaça: 8 por dia = um a cada 3 h,
   * para o canal não gastar o dia inteiro num ciclo só. 0 = sem limite.
   */
  canPost(channel: string, dailyLimit: number, now = Date.now()): boolean {
    if (dailyLimit <= 0) return true;
    const last = (this.db.query("SELECT MAX(posted_at) t FROM publish_log WHERE channel = $c").get({ $c: channel }) as { t: number | null }).t;
    return last === null || now - last >= DAY_MS / dailyLimit;
  }

  record(channel: string, now = Date.now()) {
    this.db.query("INSERT INTO publish_log (channel, posted_at) VALUES ($c, $t)").run({ $c: channel, $t: now });
    this.db.query("DELETE FROM publish_log WHERE posted_at < $t").run({ $t: now - 30 * DAY_MS });
  }
}
