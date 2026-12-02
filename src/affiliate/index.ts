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

/**
 * Affiliate URL for an offer. Never throws: with no linker, a failure or a
 * timeout, the original store URL is returned so the alert still goes out.
 */
export function createAffiliateResolver(linkers: AffiliateLinker[], timeoutMs: number) {
  return async (source: string, rawUrl: string): Promise<string> => {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return rawUrl;
    }
    const linker = linkers.find((l) => l.supports(source, url));
    if (!linker) return rawUrl;
    try {
      return (await withTimeout(linker.build(url, source), timeoutMs)) ?? rawUrl;
    } catch (e) {
      log.warn(`afiliado ${linker.network} falhou; usando link normal`, (e as Error).message);
      return rawUrl;
    }
  };
}

export const affiliateUrl = createAffiliateResolver(buildLinkers(config.affiliate), config.affiliate.timeoutMs);
