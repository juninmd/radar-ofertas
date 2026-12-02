import type { AffiliateLinker } from "./types.ts";

const ASIN = /\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?]|$)/i;

/** Ported from amazon-site-stripe: canonical /dp/ASIN?tag=..., no SiteStripe cookie needed. */
export function amazonLink(url: URL, tag: string): string {
  const asin = url.pathname.match(ASIN)?.[1];
  if (asin) return `${url.protocol}//${url.host}/dp/${asin.toUpperCase()}?tag=${encodeURIComponent(tag)}`;
  const copy = new URL(url);
  copy.searchParams.set("tag", tag);
  return copy.toString();
}

export function amazonLinker(tag: string): AffiliateLinker | null {
  if (!tag) return null;
  return {
    network: "amazon",
    supports: (_source, url) => /(^|\.)amazon\.com(\.br)?$/.test(url.hostname),
    build: async (url) => amazonLink(url, tag),
  };
}
