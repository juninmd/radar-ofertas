import type { DealView } from "../db.ts";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Every outbound call gets a deadline, so a hung API never blocks the cycle. */
export const withDeadline =
  (fetchFn: FetchFn, ms: number): FetchFn =>
  (input, init) =>
    fetchFn(input, { ...init, signal: AbortSignal.timeout(ms) });
export type PublishedDeal = Pick<DealView, "title" | "price" | "avg_price" | "discount_pct" | "image" | "source"> &
  Partial<Pick<DealView, "flags" | "min_price">> & { network?: string | null };

/** A social channel that posts an offer with its (affiliate) link. */
export interface Publisher {
  channel: string;
  publish(d: PublishedDeal, link: string): Promise<boolean>;
}
