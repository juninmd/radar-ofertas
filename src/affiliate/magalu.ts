import { type AffiliateLinker, hostIs } from "./types.ts";

const STORE_HOST = "https://www.magazinevoce.com.br";

/**
 * Parceiro Magalu: the same product page under the partner's own store,
 * magazineluiza.com.br/<slug>/p/<sku>/... -> magazinevoce.com.br/<store>/<slug>/p/<sku>/...
 */
export function magaluLinker(store: string): AffiliateLinker | null {
  if (!/^[a-z0-9-]+$/i.test(store)) return null;
  return {
    network: "magalu",
    supports: (_source, url) => hostIs(url, "magazineluiza.com.br") || hostIs(url, "magazinevoce.com.br"),
    build: async (url) => {
      // a magazinevoce URL already carries a store segment: swap it for ours
      const path = hostIs(url, "magazinevoce.com.br") ? url.pathname.replace(/^\/[^/]+/, "") : url.pathname;
      if (!/\/p\/[^/]+/.test(path)) return null;
      return `${STORE_HOST}/${store}${path}`;
    },
  };
}
