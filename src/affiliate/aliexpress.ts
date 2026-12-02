import { createHmac } from "node:crypto";
import { type AffiliateLinker, type FetchFn } from "./types.ts";

const GATEWAY = "https://api-sg.aliexpress.com/sync";
const METHOD = "aliexpress.affiliate.link.generate";

/** AliExpress Open Platform signature: HMAC-SHA256 over sorted key+value pairs, uppercase hex. */
export function aliexpressSign(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params)
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join("");
  return createHmac("sha256", secret).update(base).digest("hex").toUpperCase();
}

interface LinkResponse {
  aliexpress_affiliate_link_generate_response?: {
    resp_result?: {
      resp_code?: number;
      resp_msg?: string;
      result?: { promotion_links?: { promotion_link?: { promotion_link?: string }[] } };
    };
  };
  error_response?: { msg?: string };
}

export function aliexpressLinker(
  appKey: string,
  secret: string,
  trackingId: string,
  fetchFn: FetchFn = fetch,
): AffiliateLinker | null {
  if (!appKey || !secret || !trackingId) return null;
  return {
    network: "aliexpress",
    supports: (_source, url) => /(^|\.)aliexpress\.(com|us)$/.test(url.hostname),
    build: async (url) => {
      const params: Record<string, string> = {
        app_key: appKey,
        method: METHOD,
        timestamp: String(Date.now()),
        sign_method: "sha256",
        promotion_link_type: "0",
        source_values: url.toString(),
        tracking_id: trackingId,
      };
      params.sign = aliexpressSign(params, secret);
      const res = await fetchFn(GATEWAY, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" },
        body: new URLSearchParams(params).toString(),
      });
      if (!res.ok) throw new Error(`AliExpress HTTP ${res.status}`);
      const body = (await res.json()) as LinkResponse;
      if (body.error_response) throw new Error(`AliExpress: ${body.error_response.msg ?? "erro"}`);
      const result = body.aliexpress_affiliate_link_generate_response?.resp_result;
      return result?.result?.promotion_links?.promotion_link?.[0]?.promotion_link ?? null;
    },
  };
}
