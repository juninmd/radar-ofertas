export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Turns a store URL into an affiliate URL for one network. */
export interface AffiliateLinker {
  network: string;
  supports(source: string, url: URL): boolean;
  /** Affiliate URL, or null when this product can't be linked. */
  build(url: URL, source: string): Promise<string | null>;
}

export const hostIs = (url: URL, domain: string) =>
  url.hostname === domain || url.hostname.endsWith(`.${domain}`);
