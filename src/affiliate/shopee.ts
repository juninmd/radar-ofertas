import { createHash } from "node:crypto";
import { type AffiliateLinker, type FetchFn, hostIs } from "./types.ts";

const ENDPOINT = "https://open-api.affiliate.shopee.com.br/graphql";

/** Shopee Affiliate Open API auth: SHA256(appId + timestamp + payload + secret). */
export function shopeeAuthHeader(appId: string, secret: string, payload: string, timestamp: number): string {
  const signature = createHash("sha256").update(`${appId}${timestamp}${payload}${secret}`).digest("hex");
  return `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`;
}

export function shopeeLinker(appId: string, secret: string, fetchFn: FetchFn = fetch): AffiliateLinker | null {
  if (!appId || !secret) return null;
  return {
    network: "shopee",
    supports: (_source, url) => hostIs(url, "shopee.com.br"),
    build: async (url) => {
      // JSON.stringify yields a valid GraphQL string literal for the URL
      const payload = JSON.stringify({
        query: `mutation{generateShortLink(input:{originUrl:${JSON.stringify(url.toString())},subIds:[]}){shortLink}}`,
      });
      const timestamp = Math.floor(Date.now() / 1000);
      const res = await fetchFn(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: shopeeAuthHeader(appId, secret, payload, timestamp) },
        body: payload,
      });
      if (!res.ok) throw new Error(`Shopee HTTP ${res.status}`);
      const body = (await res.json()) as {
        data?: { generateShortLink?: { shortLink?: string } };
        errors?: { message?: string }[];
      };
      if (body.errors?.length) throw new Error(`Shopee: ${body.errors[0]?.message ?? "erro"}`);
      return body.data?.generateShortLink?.shortLink ?? null;
    },
  };
}
