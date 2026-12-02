import type { AffiliateLinker } from "./types.ts";

/** "casasbahia:17629,kabum:17729" -> Map(source -> advertiser id). Invalid pairs are dropped. */
export function parseMerchants(raw: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of raw.split(",")) {
    const [source, mid] = pair.split(":").map((s) => s?.trim() ?? "");
    if (source && /^\d+$/.test(mid)) map.set(source.toLowerCase(), mid);
  }
  return map;
}

/** Awin deeplink: one rewrite covers every advertiser the publisher joined. */
export function awinLinker(publisherId: string, merchantsRaw: string): AffiliateLinker | null {
  const merchants = parseMerchants(merchantsRaw);
  if (!/^\d+$/.test(publisherId) || merchants.size === 0) return null;
  return {
    network: "awin",
    // the store host carries the source name (kabum.com.br, casasbahia.com.br...): no redirect to foreign hosts
    supports: (source, url) => merchants.has(source) && url.hostname.includes(source),
    build: async (url, source) => {
      const mid = merchants.get(source);
      if (!mid) return null;
      const q = new URLSearchParams({ awinmid: mid, awinaffid: publisherId, ued: url.toString() });
      return `https://www.awin1.com/cread.php?${q}`;
    },
  };
}
