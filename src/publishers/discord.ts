import { AD_TAG, disclosure, hidesStoreData, highlight } from "../disclosure.ts";
import { log } from "../log.ts";
import { brl, isHttpUrl } from "./text.ts";
import type { FetchFn, PublishedDeal, Publisher } from "./types.ts";

const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 5000; // a long retry_after must not stall the crawl cycle
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function discordEmbed(d: PublishedDeal, link: string) {
  const notice = disclosure(d.network);
  const hidden = hidesStoreData(d.network);
  const fields = hidden ? [] : [{ name: "💰 Preço", value: brl(d.price), inline: true }];
  if (!hidden && d.avg_price > d.price) fields.push({ name: "🏷️ Preço normal", value: brl(d.avg_price), inline: true });
  if (!hidden && d.discount_pct > 0) fields.push({ name: "📉 Desconto", value: `-${d.discount_pct.toFixed(0)}%`, inline: true });
  return {
    title: d.title.length > 250 ? `${d.title.slice(0, 250)}…` : d.title,
    url: link,
    color: 0xff9900,
    ...(hidden ? { description: `${highlight(d)} Veja o preço de agora no link.` } : {}),
    ...(!hidden && isHttpUrl(d.image) ? { thumbnail: { url: d.image } } : {}),
    fields,
    footer: { text: notice ?? `Oferta via ${d.source}` },
  };
}

/** Ported from amazon-site-stripe: webhook post, honouring 429 retry_after a bounded number of times. */
export function discordPublisher(webhookUrl: string, fetchFn: FetchFn = fetch): Publisher | null {
  if (!isHttpUrl(webhookUrl)) return null;
  return {
    channel: "discord",
    async publish(d, link) {
      const body = JSON.stringify({ content: `${disclosure(d.network) ? `${AD_TAG} · ` : ""}🔥 **Nova oferta!**\n${link}`, embeds: [discordEmbed(d, link)] });
      for (let attempt = 0; ; attempt++) {
        const res = await fetchFn(webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body });
        if (res.ok) return true;
        if (res.status !== 429 || attempt >= MAX_RATE_LIMIT_RETRIES) {
          log.warn(`Discord HTTP ${res.status}`);
          return false;
        }
        const retry = Number(((await res.json().catch(() => ({}))) as { retry_after?: number }).retry_after);
        await sleep(Math.min((Number.isFinite(retry) && retry > 0 ? retry : 1) * 1000, MAX_RETRY_WAIT_MS));
      }
    },
  };
}
