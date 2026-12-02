import { describe, expect, test } from "bun:test";
import { discordPublisher } from "../src/publishers/discord.ts";
import { buildPublishers, createPublishAll } from "../src/publishers/index.ts";
import { plainPost } from "../src/publishers/text.ts";
import { threadsPublisher } from "../src/publishers/threads.ts";
import type { Publisher } from "../src/publishers/types.ts";
import { oauthHeader, xPublisher } from "../src/publishers/x.ts";

const deal = { title: "Whey Protein 900g", price: 79.9, avg_price: 129.9, discount_pct: 38.5, image: "https://img/x.jpg", source: "amazon" };
const link = "https://www.amazon.com.br/dp/B0ABCDEFGH?tag=meu-20";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noCreds = { discordWebhookUrl: "", threadsAccessToken: "", x: { apiKey: "", apiSecret: "", accessToken: "", accessSecret: "" } };

describe("texto", () => {
  test("leva o link de afiliado e o desconto", () => {
    const t = plainPost(deal, link);
    expect(t).toContain(link);
    expect(t).toContain("-39%");
  });
  test("título longo é cortado para caber no X", () => {
    const t = plainPost({ ...deal, title: "a".repeat(400) }, link);
    expect(t.length).toBeLessThan(280);
  });
});

describe("canais", () => {
  test("nenhum canal ligado por padrão (sem regressão: só Telegram)", () => {
    expect(buildPublishers({ ...noCreds, channels: [] })).toHaveLength(0);
  });
  test("canal listado sem credencial é ignorado", () => {
    expect(buildPublishers({ ...noCreds, channels: ["discord", "x", "threads", "orkut"] })).toHaveLength(0);
  });
  test("um canal com erro não impede os outros", async () => {
    const boom: Publisher = { channel: "a", publish: async () => { throw new Error("x"); } };
    const ok: Publisher = { channel: "b", publish: async () => true };
    expect(await createPublishAll([boom, ok])(deal, link)).toBe(1);
  });
});

test("discord: 429 respeita retry_after e tenta de novo", async () => {
  const calls: string[] = [];
  const fetchFn = async (_u: string, init?: RequestInit) => {
    calls.push(String(init?.body));
    return calls.length === 1 ? json({ retry_after: 0.01 }, 429) : new Response(null, { status: 204 });
  };
  const p = discordPublisher("https://discord.com/api/webhooks/1/x", fetchFn)!;
  expect(await p.publish(deal, link)).toBe(true);
  expect(calls).toHaveLength(2);
  expect(JSON.parse(calls[0]!).embeds[0].url).toBe(link);
});

test("threads: cria container com o link e publica", async () => {
  const urls: string[] = [];
  const fetchFn = async (u: string) => {
    urls.push(u);
    if (u.includes("refresh_access_token")) return json({ access_token: "novo" });
    if (u.includes("/me?")) return json({ id: "42" });
    if (u.includes("/42/threads?")) return json({ id: "c1" });
    return json({ id: "p1" });
  };
  expect(await threadsPublisher("velho", fetchFn)!.publish(deal, link)).toBe(true);
  const create = new URL(urls.find((u) => u.includes("/42/threads?"))!);
  expect(create.searchParams.get("text")).toContain(link);
  expect(create.searchParams.get("access_token")).toBe("novo");
  expect(urls.at(-1)).toContain("creation_id=c1");
});

describe("x", () => {
  const creds = { apiKey: "ck", apiSecret: "cs", accessToken: "at", accessSecret: "as" };
  test("header OAuth 1.0a determinístico e com todos os campos", () => {
    const a = oauthHeader("POST", "https://api.x.com/2/tweets", creds, "n", 1);
    expect(a).toBe(oauthHeader("POST", "https://api.x.com/2/tweets", creds, "n", 1));
    for (const k of ["oauth_consumer_key=\"ck\"", "oauth_token=\"at\"", "oauth_signature=", "HMAC-SHA1"]) expect(a).toContain(k);
    expect(a).not.toBe(oauthHeader("POST", "https://api.x.com/2/tweets", { ...creds, apiSecret: "outro" }, "n", 1));
  });
  test("se o upload da imagem falha, tweeta só o texto", async () => {
    let tweet: any;
    const fetchFn = async (u: string, init?: RequestInit) => {
      if (u.endsWith("/tweets")) {
        tweet = JSON.parse(String(init?.body));
        return json({ data: { id: "1" } }, 201);
      }
      return new Response(null, { status: 500 });
    };
    expect(await xPublisher(creds, fetchFn)!.publish(deal, link)).toBe(true);
    expect(tweet.text).toContain(link);
    expect(tweet.media).toBeUndefined();
  });
});
