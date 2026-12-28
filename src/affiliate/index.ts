import { config } from "../config.ts";
import { log } from "../log.ts";
import { aliexpressLinker } from "./aliexpress.ts";
import { amazonLinker } from "./amazon.ts";
import { awinLinker } from "./awin.ts";
import { magaluLinker } from "./magalu.ts";
import { shopeeLinker } from "./shopee.ts";
import type { AffiliateLinker, FetchFn } from "./types.ts";
import { withDeadline } from "../publishers/types.ts";

type AffiliateSettings = typeof config.affiliate;

/** Only networks with credentials make it in: an empty env var means "plain store link". */
export function buildLinkers(s: AffiliateSettings, rawFetch: FetchFn = fetch): AffiliateLinker[] {
  const fetchFn = withDeadline(rawFetch, s.timeoutMs);
  return [
    amazonLinker(s.amazonTag),
    magaluLinker(s.magaluStore),
    awinLinker(s.awinPublisherId, s.awinMerchants),
    shopeeLinker(s.shopeeAppId, s.shopeeSecret, fetchFn),
    aliexpressLinker(s.aliexpressAppKey, s.aliexpressSecret, s.aliexpressTrackingId, fetchFn),
  ].filter((l): l is AffiliateLinker => l !== null);
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface StoreLink {
  url: string;
  /** Network that pays for this link; null = plain store link. */
  network: string | null;
}

const parseUrl = (raw: string): URL | null => (URL.canParse(raw) ? new URL(raw) : null);

/**
 * Link for an offer and who pays for it. Never throws: with no linker, a failure or a
 * timeout, the original store URL is returned so the alert still goes out.
 */
export function createLinkResolver(linkers: AffiliateLinker[], timeoutMs: number) {
  return async (source: string, rawUrl: string): Promise<StoreLink> => {
    const plain = { url: rawUrl, network: null };
    const url = parseUrl(rawUrl);
    const linker = url && linkers.find((l) => l.supports(source, url));
    if (!linker) return plain;
    try {
      const paid = await withTimeout(linker.build(url, source), timeoutMs);
      return paid ? { url: paid, network: linker.network } : plain;
    } catch (e) {
      log.warn(`afiliado ${linker.network} falhou; usando link normal`, (e as Error).message);
      return plain;
    }
  };
}

/** Same resolver, URL only. */
export function createAffiliateResolver(linkers: AffiliateLinker[], timeoutMs: number) {
  const resolve = createLinkResolver(linkers, timeoutMs);
  return async (source: string, rawUrl: string): Promise<string> => (await resolve(source, rawUrl)).url;
}

const linkers = buildLinkers(config.affiliate);
export const affiliateLink = createLinkResolver(linkers, config.affiliate.timeoutMs);

// Painel, /d/:id e alerta de preço mostram o preço coletado, e a Amazon não aceita isso
// junto do link dela (src/disclosure.ts). Nesses lugares a Amazon vai com o link normal.
const besidePrice = linkers.filter((l) => l.network !== "amazon");
export const linkBesidePrice = createLinkResolver(besidePrice, config.affiliate.timeoutMs);

/** Network that may pay for the link shown beside a price, without resolving it. */
export function networkBesidePrice(source: string, rawUrl: string): string | null {
  const url = parseUrl(rawUrl);
  return (url && besidePrice.find((l) => l.supports(source, url))?.network) ?? null;
}
