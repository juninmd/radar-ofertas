import { config } from "../config.ts";
import { log } from "../log.ts";
import { discordPublisher } from "./discord.ts";
import { PublishLogRepository } from "./log.ts";
import { threadsPublisher } from "./threads.ts";
import { type FetchFn, type PublishedDeal, type Publisher, withDeadline } from "./types.ts";
import { xPublisher } from "./x.ts";

type PublishSettings = typeof config.publish;

/** Channels listed in PUBLISH_CHANNELS that also have credentials. */
export function buildPublishers(s: Omit<PublishSettings, "affiliateOnly" | "dailyLimit">, rawFetch: FetchFn = fetch, timeoutMs = 15000): Publisher[] {
  const fetchFn = withDeadline(rawFetch, timeoutMs);
  const all: Record<string, () => Publisher | null> = {
    discord: () => discordPublisher(s.discordWebhookUrl, fetchFn),
    threads: () => threadsPublisher(s.threadsAccessToken, fetchFn),
    x: () => xPublisher(s.x, fetchFn),
  };
  return s.channels.flatMap((ch) => {
    const p = all[ch]?.() ?? null;
    if (!p) log.warn(`canal "${ch}" em PUBLISH_CHANNELS sem credencial ou desconhecido; ignorado`);
    return p ? [p] : [];
  });
}

/** Open social profiles, where a bad post costs the account. Discord is the user's own server. */
const SOCIAL = new Set(["threads", "x"]);

/**
 * Posts to every extra channel; one failing channel never blocks the others. Returns successes.
 * Social profiles only get offers with a paid link (PUBLISH_AFFILIATE_ONLY) and at most
 * PUBLISH_DAILY_LIMIT posts a day, spread out.
 */
export function createPublishAll(
  publishers: Publisher[],
  rules: Pick<PublishSettings, "affiliateOnly" | "dailyLimit"> = config.publish,
  openLog: () => PublishLogRepository = () => new PublishLogRepository(),
) {
  return async (d: PublishedDeal, link: string): Promise<number> => {
    let ok = 0;
    for (const p of publishers) {
      try {
        const social = SOCIAL.has(p.channel);
        if (social && rules.affiliateOnly && !d.network) continue;
        const posts = social ? openLog() : null;
        if (posts && !posts.canPost(p.channel, rules.dailyLimit)) continue;
        // An error may hide a post that went live (lost answer), so only a plain "no" gives the slot back.
        const sent = await p.publish(d, link).catch((e) => {
          posts?.record(p.channel);
          throw e;
        });
        if (!sent) continue;
        ok++;
        posts?.record(p.channel);
      } catch (e) {
        log.warn(`falha ao publicar no ${p.channel}`, (e as Error).message);
      }
    }
    return ok;
  };
}

export const publishExtra = createPublishAll(buildPublishers(config.publish));
