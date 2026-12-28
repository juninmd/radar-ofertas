import { AD_TAG, disclosure, hidesStoreData, highlight } from "../disclosure.ts";
import type { PublishedDeal } from "./types.ts";

export const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type Measure = (text: string) => number;
const sum = (text: string, weigh: (char: string) => number) => [...text].reduce((n, c) => n + weigh(c), 0);
/** X: any link counts as 23; emoji, CJK and most symbols count as 2. */
export const xLength: Measure = (text) =>
  sum(text.replace(/https?:\/\/\S+/g, "x".repeat(23)), (c) => (/[\u0000-\u10ff\u2000-\u200d\u2010-\u201f\u2032-\u2037]/.test(c) ? 1 : 2));
/** Threads: links count in full and emoji by their UTF-8 bytes; bytes for every symbol is the safe side. */
export const threadsLength: Measure = (text) => sum(text, (c) => (c <= "\u10ff" ? 1 : Buffer.byteLength(c)));

const LIMITS = { x: { max: 280, measure: xLength, title: 120 }, threads: { max: 500, measure: threadsLength, title: 300 } };

/** Plain-text post (X/Threads). The title absorbs the cut, so link and notice always fit. */
export function plainPost(d: PublishedDeal, link: string, channel: keyof typeof LIMITS = "x"): string {
  const { max, measure, title: maxTitle } = LIMITS[channel];
  const notice = disclosure(d.network);
  const lead = notice ? `${AD_TAG}\n` : "";
  let body: string;
  if (hidesStoreData(d.network)) {
    // The reason only goes in when there is room for it (Threads, not X).
    body = `${channel === "threads" ? `\n💡 ${highlight(d)}` : ""}\n👉 Preço de agora: ${link}`;
  } else {
    const price = d.avg_price > d.price ? `💰 De ${brl(d.avg_price)} por ${brl(d.price)}` : `💰 ${brl(d.price)}`;
    const off = d.discount_pct > 0 ? ` (-${d.discount_pct.toFixed(0)}%)` : "";
    body = `\n${price}${off}\n👉 ${link}`;
  }
  const head = hidesStoreData(d.network) ? "🔎" : "🔥";
  const tail = notice ? `\n\n${notice}` : "";
  let room = Math.min(maxTitle, max - measure(`${lead}${head} ${body}${tail}`));
  let title = d.title;
  if (measure(title) > room) {
    room -= measure("…");
    title = "";
    for (const c of d.title) {
      if (measure(title + c) > room) break;
      title += c;
    }
    title = `${title.trimEnd()}…`;
  }
  return `${lead}${head} ${title}${body}${tail}`;
}

export const isHttpUrl = (s: string | null | undefined): s is string => !!s && /^https?:\/\//.test(s);
