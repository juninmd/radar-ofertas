import { config } from "../config.ts";
import { log } from "../log.ts";
import { discordPublisher } from "./discord.ts";
import { threadsPublisher } from "./threads.ts";
import { type FetchFn, type PublishedDeal, type Publisher, withDeadline } from "./types.ts";
import { xPublisher } from "./x.ts";

type PublishSettings = typeof config.publish;

/** Channels listed in PUBLISH_CHANNELS that also have credentials. */
export function buildPublishers(s: PublishSettings, rawFetch: FetchFn = fetch, timeoutMs = 15000): Publisher[] {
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

/** Posts to every extra channel; one failing channel never blocks the others. Returns successes. */
export function createPublishAll(publishers: Publisher[]) {
  return async (d: PublishedDeal, link: string): Promise<number> => {
    let ok = 0;
    for (const p of publishers) {
      try {
        if (await p.publish(d, link)) ok++;
      } catch (e) {
        log.warn(`falha ao publicar no ${p.channel}`, (e as Error).message);
      }
    }
    return ok;
  };
}

export const publishExtra = createPublishAll(buildPublishers(config.publish));
