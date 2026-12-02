import type { PublishedDeal } from "./types.ts";

export const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Plain-text post (X/Threads). X counts any link as 23 chars, so the title absorbs the cut. */
export function plainPost(d: PublishedDeal, link: string, maxTitle = 120): string {
  const title = d.title.length > maxTitle ? `${d.title.slice(0, maxTitle - 1)}…` : d.title;
  const price = d.avg_price > d.price ? `💰 De ${brl(d.avg_price)} por ${brl(d.price)}` : `💰 ${brl(d.price)}`;
  const off = d.discount_pct > 0 ? ` (-${d.discount_pct.toFixed(0)}%)` : "";
  return `🔥 ${title}\n${price}${off}\n👉 ${link}`;
}

export const isHttpUrl = (s: string | null | undefined): s is string => !!s && /^https?:\/\//.test(s);
