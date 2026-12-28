import { hidesStoreData } from "../disclosure.ts";
import { log } from "../log.ts";
import { isHttpUrl, plainPost } from "./text.ts";
import type { FetchFn, Publisher } from "./types.ts";

const API = "https://graph.threads.net/v1.0";
const REFRESH_BASE = "https://graph.threads.net"; // the refresh endpoint is unversioned

/**
 * Ported from amazon-site-stripe. The long-lived token is refreshed once per
 * process (in memory only); rotate THREADS_ACCESS_TOKEN before it expires (60 days).
 */
export function threadsPublisher(accessToken: string, fetchFn: FetchFn = fetch): Publisher | null {
  if (!accessToken) return null;
  let token = accessToken;
  let userId = "";

  async function call(path: string, params: Record<string, string>, method = "POST", base = API) {
    const q = new URLSearchParams({ ...params, access_token: token });
    const res = await fetchFn(`${base}/${path}?${q}`, { method });
    if (!res.ok) throw new Error(`Threads ${path} HTTP ${res.status}`);
    return (await res.json()) as Record<string, string>;
  }

  async function ensureUser() {
    if (userId) return;
    try {
      const r = await call("refresh_access_token", { grant_type: "th_refresh_token" }, "GET", REFRESH_BASE);
      if (r.access_token) token = r.access_token;
    } catch (e) {
      log.warn("Threads: refresh do token falhou; seguindo com o atual", (e as Error).message);
    }
    userId = (await call("me", { fields: "id" }, "GET")).id ?? "";
    if (!userId) throw new Error("Threads: usuário não encontrado");
  }

  return {
    channel: "threads",
    async publish(d, link) {
      await ensureUser();
      const text = plainPost(d, link, "threads");
      const media = isHttpUrl(d.image) && !hidesStoreData(d.network) ? { media_type: "IMAGE", image_url: d.image } : { media_type: "TEXT" };
      const container = await call(`${userId}/threads`, { ...media, text });
      await call(`${userId}/threads_publish`, { creation_id: container.id ?? "" });
      return true;
    },
  };
}
