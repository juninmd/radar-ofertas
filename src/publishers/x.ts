import { createHmac, randomBytes } from "node:crypto";
import { hidesStoreData } from "../disclosure.ts";
import { log } from "../log.ts";
import { isHttpUrl, plainPost } from "./text.ts";
import type { FetchFn, Publisher } from "./types.ts";

const API = "https://api.x.com/2";

export interface XCredentials {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessSecret: string;
}

const pct = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** OAuth 1.0a user-context header. JSON and multipart bodies are not part of the signature. */
export function oauthHeader(method: string, url: string, c: XCredentials, nonce: string, timestamp: number): string {
  const oauth: Record<string, string> = {
    oauth_consumer_key: c.apiKey,
    oauth_nonce: nonce,
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(timestamp),
    oauth_token: c.accessToken,
    oauth_version: "1.0",
  };
  const params = Object.keys(oauth)
    .sort()
    .map((k) => `${pct(k)}=${pct(oauth[k]!)}`)
    .join("&");
  const base = [method.toUpperCase(), pct(url), pct(params)].join("&");
  oauth.oauth_signature = createHmac("sha1", `${pct(c.apiSecret)}&${pct(c.accessSecret)}`).update(base).digest("base64");
  return (
    "OAuth " +
    Object.keys(oauth)
      .sort()
      .map((k) => `${pct(k)}="${pct(oauth[k]!)}"`)
      .join(", ")
  );
}

/** Ported from amazon-site-stripe (was twitter-api-v2): tweet with image when the upload works. */
export function xPublisher(c: XCredentials, fetchFn: FetchFn = fetch): Publisher | null {
  if (!c.apiKey || !c.apiSecret || !c.accessToken || !c.accessSecret) return null;
  const auth = (method: string, url: string) =>
    oauthHeader(method, url, c, randomBytes(16).toString("hex"), Math.floor(Date.now() / 1000));

  async function uploadImage(imageUrl: string): Promise<string | null> {
    try {
      const img = await fetchFn(imageUrl);
      if (!img.ok) return null;
      const form = new FormData();
      form.append("media", new Blob([await img.arrayBuffer()]), "image.jpg");
      form.append("media_category", "tweet_image");
      const url = `${API}/media/upload`;
      const res = await fetchFn(url, { method: "POST", headers: { authorization: auth("POST", url) }, body: form });
      if (!res.ok) return null;
      return ((await res.json()) as { data?: { id?: string } }).data?.id ?? null;
    } catch {
      return null;
    }
  }

  return {
    channel: "x",
    async publish(d, link) {
      const mediaId = isHttpUrl(d.image) && !hidesStoreData(d.network) ? await uploadImage(d.image) : null;
      const url = `${API}/tweets`;
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: auth("POST", url) },
        body: JSON.stringify({ text: plainPost(d, link), ...(mediaId ? { media: { media_ids: [mediaId] } } : {}) }),
      });
      if (!res.ok) log.warn(`X HTTP ${res.status}`);
      return res.ok;
    },
  };
}
