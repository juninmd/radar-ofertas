import { afterEach, describe, expect, test } from "bun:test";
import { buildLinkers, createLinkResolver } from "../src/affiliate/index.ts";
import { config } from "../src/config.ts";
import { fireDueAlerts } from "../src/alerts.ts";
import { AMAZON_STATEMENT, AFFILIATE_STATEMENT } from "../src/disclosure.ts";
import { renderDealPage } from "../src/dealPages.ts";
import { buildDigest } from "../src/digest.ts";
import { discordEmbed } from "../src/publishers/discord.ts";
import { createPublishAll } from "../src/publishers/index.ts";
import { PublishLogRepository } from "../src/publishers/log.ts";
import { plainPost, threadsLength, xLength } from "../src/publishers/text.ts";
import { threadsPublisher } from "../src/publishers/threads.ts";
import { xPublisher } from "../src/publishers/x.ts";
import type { Publisher } from "../src/publishers/types.ts";
import { buildCaption, notifyDeal } from "../src/telegram.ts";

const LINK = "https://www.amazon.com.br/dp/B07Y4XP8HQ?tag=exemplo-20";
const deal = (over: Record<string, unknown> = {}) =>
  ({
    id: 1, product_id: -1, source: "amazon", category: "mercado", title: "Café Torrado e Moído Tradicional", url: LINK, network: "amazon",
    image: "https://m.media-amazon.com/a.jpg", image_source: "real", price: 24.9, avg_price: 33.99, min_price: 24.9, max_price: 39.5, points: 44,
    discount_pct: 26.7, score: 0.95, flags: "menor-preco-historico", ai_comment: "COMPRA JÁ: 27% off", rating: 4.8, reviews: 1234, sold_count: 5000,
    best_seller_rank: 2, badges: "mais-vendido", ...over,
  }) as any;
const other = (over = {}) => deal({ source: "kabum", network: "awin", url: "https://www.awin1.com/cread.php?x=1", ai_comment: null, ...over });

/** Nothing the store page says about price or buyers, once the link itself is out of the text. */
const expectNoStoreData = (text: string) => {
  const body = text.replace(/https?:\/\/\S+/g, "");
  expect(body).not.toMatch(/R\$|%|\d|vendid|avalia|⭐|📈/i);
};

describe("Telegram", () => {
  test("link da Amazon: declaração do contrato e nenhum dado coletado da loja", () => {
    const caption = buildCaption(deal());
    expect(caption).toContain("#anúncio");
    expect(caption).toContain("Como participante do Programa de Associados da Amazon, sou remunerado pelas compras qualificadas efetuadas");
    expect(caption).toContain(LINK);
    expectNoStoreData(caption);
  });
  test("comentário da IA fala do preço: não acompanha o link da Amazon", () => {
    expect(buildCaption(deal({ ai_comment: "COMPRA JÁ: nunca esteve tão barato" }))).not.toContain("barato");
    expect(buildCaption(other({ ai_comment: "COMPRA JÁ: nunca esteve tão barato" }))).toContain("barato");
  });
  test("a foto da Amazon não é enviada junto do link pago", async () => {
    const saved = { fetch: globalThis.fetch, env: process.env.TELEGRAM_ENABLED, ...config.telegram };
    process.env.TELEGRAM_ENABLED = "true";
    Object.assign(config.telegram, { enabled: true, botToken: "FAKE", chatId: "@canal" });
    const urls: string[] = [];
    globalThis.fetch = (async (u: string) => (urls.push(u.split("/").at(-1)!), new Response("{}"))) as unknown as typeof fetch;
    const interval = config.telegramMinIntervalMs;
    Object.assign(config, { telegramMinIntervalMs: 0 });
    try {
      await notifyDeal(deal());
      await notifyDeal(other());
    } finally {
      globalThis.fetch = saved.fetch;
      process.env.TELEGRAM_ENABLED = saved.env;
      Object.assign(config, { telegramMinIntervalMs: interval });
      Object.assign(config.telegram, { enabled: saved.enabled, botToken: saved.botToken, chatId: saved.chatId });
    }
    expect(urls).toEqual(["sendMessage", "sendPhoto"]);
  });
  test("outra rede mantém o preço e ganha o aviso; link normal fica como era", () => {
    const paid = buildCaption(other());
    expect(paid).toContain("24,90");
    expect(paid).toContain("#anúncio");
    expect(paid).toContain(AFFILIATE_STATEMENT);
    const plain = buildCaption(deal({ network: null, url: "https://www.amazon.com.br/dp/B07Y4XP8HQ" }));
    expect(plain).toContain("24,90");
    expect(plain).not.toContain("#anúncio");
  });
});

describe("Threads, X e Discord", () => {
  const titles = [
    "Café especial ".repeat(40),
    "🔥".repeat(300),
    "Fone de Ouvido Bluetooth 5.3 【2026 Novo】 TWS 【Cancelamento de Ruído】 À Prova d’Água 【60H】 com Microfone 【HD】 para iPhone™ e Android™ ".repeat(3),
  ];
  const awin = `https://www.awin1.com/cread.php?awinmid=17729&awinaffid=999&ued=${"https%3A%2F%2Fwww.kabum.com.br%2Fproduto%2F1".repeat(4)}`;
  test("qualquer título cabe no limite do canal, com link e aviso inteiros", () => {
    for (const title of titles) {
      for (const [d, link, notice] of [[deal({ title }), LINK, AMAZON_STATEMENT], [other({ title }), awin, AFFILIATE_STATEMENT]] as const) {
        const x = plainPost(d, link, "x");
        const threads = plainPost(d, link, "threads");
        expect(xLength(x)).toBeLessThanOrEqual(280);
        expect(threadsLength(threads)).toBeLessThanOrEqual(500);
        for (const post of [x, threads]) {
          expect(post.startsWith("📢 #anúncio")).toBe(true);
          expect(post).toContain(`${link}\n`);
          expect(post.endsWith(notice)).toBe(true);
          expect(post).toContain("…");
        }
      }
    }
  });
  test("contagem de cada rede: valores fixos", () => {
    expect(xLength(`a ${awin} 🔥【`)).toBe(1 + 1 + 23 + 1 + 2 + 2);
    expect(threadsLength("ação 🔥")).toBe(5 + 4);
    expect(threadsLength(LINK)).toBe(LINK.length);
  });
  test("Amazon não leva dado da loja; outra rede leva o preço", () => {
    expectNoStoreData(plainPost(deal(), LINK, "x"));
    expectNoStoreData(plainPost(deal(), LINK, "threads"));
    expect(plainPost(other(), "https://s.shopee.com.br/abc", "threads")).toContain("24,90");
  });
  test("X não baixa nem envia a foto da Amazon", async () => {
    const urls: string[] = [];
    const fetchFn = async (u: string) => (urls.push(u), new Response("{}", { status: 201 }));
    await xPublisher({ apiKey: "a", apiSecret: "b", accessToken: "c", accessSecret: "d" }, fetchFn)!.publish(deal(), LINK);
    expect(urls).toEqual(["https://api.x.com/2/tweets"]);
  });
  test("Threads não recebe a foto da Amazon", async () => {
    const kinds: (string | null)[] = [];
    const fetchFn = async (u: string) => {
      const q = new URL(u);
      if (q.pathname.endsWith("/42/threads")) kinds.push(q.searchParams.get("media_type"), q.searchParams.get("image_url"));
      return new Response(JSON.stringify({ id: "42", access_token: "t" }));
    };
    const p = threadsPublisher("t", fetchFn)!;
    await p.publish(deal(), LINK);
    await p.publish(other(), "https://x.exemplo");
    expect(kinds).toEqual(["TEXT", null, "IMAGE", "https://m.media-amazon.com/a.jpg"]);
  });
  test("Discord segue a mesma regra", () => {
    const embed = discordEmbed(deal(), LINK);
    expectNoStoreData(JSON.stringify([embed.fields, embed.footer, (embed as any).description]));
    expect(embed.footer.text).toBe(AMAZON_STATEMENT);
    expect(embed).not.toHaveProperty("thumbnail");
    expect(discordEmbed(other(), "https://x").fields).toHaveLength(3);
  });
});

describe("o que vai para os perfis sociais", () => {
  const run = (rules: { affiliateOnly: boolean; dailyLimit: number }, channel = "threads") => {
    const sent: string[] = [];
    const p: Publisher = { channel, publish: async (d) => (sent.push(d.title), true) };
    return { sent, publish: createPublishAll([p], rules) };
  };
  const clean = () => (new PublishLogRepository() as any).db.exec("DELETE FROM publish_log");
  afterEach(clean);

  test("só oferta com link pago, a não ser que se desligue", async () => {
    const on = run({ affiliateOnly: true, dailyLimit: 0 });
    expect(await on.publish(deal({ source: "magalu", network: null }), "https://www.magazineluiza.com.br/p/1/")).toBe(0);
    expect(await on.publish(deal(), LINK)).toBe(1);
    expect(await run({ affiliateOnly: false, dailyLimit: 0 }).publish(deal({ network: null }), "https://x")).toBe(1);
  });
  test("o limite diário espaça os posts e conta por canal", async () => {
    clean();
    const threads = run({ affiliateOnly: true, dailyLimit: 8 });
    expect(await threads.publish(deal(), LINK)).toBe(1);
    expect(await threads.publish(deal(), LINK)).toBe(0);
    expect(await run({ affiliateOnly: true, dailyLimit: 8 }, "x").publish(deal(), LINK)).toBe(1);
    const posts = new PublishLogRepository();
    const H = 3_600_000;
    expect(posts.canPost("threads", 8, Date.now() + 2.9 * H)).toBe(false);
    expect(posts.canPost("threads", 8, Date.now() + 3.1 * H)).toBe(true);
  });
  test("post que falhou não gasta o limite; Discord não tem limite", async () => {
    clean();
    const failing = createPublishAll([{ channel: "threads", publish: async () => false }], { affiliateOnly: true, dailyLimit: 1 });
    expect(await failing(deal(), LINK)).toBe(0);
    expect(new PublishLogRepository().canPost("threads", 1)).toBe(true);
    // resposta perdida: o post pode estar no ar, então conta
    const lost = createPublishAll([{ channel: "threads", publish: async () => { throw new Error("timeout"); } }], { affiliateOnly: true, dailyLimit: 1 });
    expect(await lost(deal(), LINK)).toBe(0);
    expect(new PublishLogRepository().canPost("threads", 1)).toBe(false);
    const discord = run({ affiliateOnly: true, dailyLimit: 1 }, "discord");
    await discord.publish(deal({ network: null }), "https://x");
    await discord.publish(deal({ network: null }), "https://x");
    expect(discord.sent).toHaveLength(2);
  });
});

/** The real exports read the credentials at import, so they run in a process of their own. */
test("com as credenciais ligadas: mensagem com aviso, painel sem a tag da Amazon", async () => {
  const script = `
    const sent = [];
    globalThis.fetch = async (_u, init) => (sent.push(JSON.parse(init.body)), new Response("{}"));
    const { DealService } = await import("./src/services.ts");
    const { PriceRepository, ProductRepository, BaseRepository } = await import("./src/repositories.ts");
    const { linkBesidePrice, networkBesidePrice } = await import("./src/affiliate/index.ts");
    const { redirectToStore } = await import("./src/dealPages.ts");
    const { maybeSendDigest } = await import("./src/digest.ts");
    const url = "https://www.amazon.com.br/dp/B07Y4XP8HQ";
    const p = { source: "amazon", externalId: "B07Y4XP8HQ", title: "Café Torrado e Moído", url, price: 24.9, image: "https://m.media-amazon.com/a.jpg", query: "t" };
    const id = new ProductRepository().upsert(p, "mercado");
    class H extends BaseRepository { put() { for (let i = 1; i < 9; i++) this.db.query("INSERT INTO price_history (product_id, price, captured_at) VALUES (?, 39.9, datetime('now', ?))").run(id, "-" + i * 12 + " hours"); } }
    new H().put();
    const svc = new DealService();
    const { dealId, candidate } = await svc.evaluateAndStore(p);
    await svc.notify(candidate);
    await maybeSendDigest((h, n) => svc.getTopDeals(h, n));
    const beside = await linkBesidePrice("amazon", url);
    const redirect = (await redirectToStore(dealId)).headers.get("location");
    console.log("RESULT" + JSON.stringify({ sent, beside, network: networkBesidePrice("amazon", url), redirect }));
    process.exit(0);`;
  const proc = Bun.spawn(["bun", "-e", script], {
    cwd: `${import.meta.dir}/..`,
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, DB_PATH: ":memory:", AMAZON_AFFILIATE_TAG: "exemplo-20", TELEGRAM_BOT_TOKEN: "FAKE", TELEGRAM_CHAT_ID: "@canal",
      TELEGRAM_MIN_INTERVAL_MS: "0", LITELLM_ENABLED: "false", SEASON_MODE: "off", DIGEST_HOURS: "0", LOG_LEVEL: "error",
    },
  });
  const out = await new Response(proc.stdout).text();
  const r = JSON.parse(out.split("RESULT")[1]!);
  expect(r.sent).toHaveLength(2);
  for (const m of r.sent) {
    expect(m.photo).toBeUndefined();
    expect(m.text).toContain("tag=exemplo-20");
    expect(m.text).toContain(AMAZON_STATEMENT);
    expect(m.text).not.toContain("24,90");
  }
  expect(r.beside).toEqual({ url: "https://www.amazon.com.br/dp/B07Y4XP8HQ", network: null });
  expect(r.network).toBeNull();
  expect(r.redirect).toBe("https://www.amazon.com.br/dp/B07Y4XP8HQ");
});

describe("lugares que mostram o preço", () => {
  const settings = { ...config.affiliate, amazonTag: "exemplo-20", awinPublisherId: "9", awinMerchants: "kabum:1" };
  const beside = createLinkResolver(buildLinkers(settings).filter((l) => l.network !== "amazon"), 100);

  test("resolver diz quem paga pelo link; sem rede ou com falha, ninguém", async () => {
    const all = createLinkResolver(buildLinkers(settings), 100);
    expect(await all("amazon", "https://www.amazon.com.br/dp/B07Y4XP8HQ")).toEqual({ url: LINK, network: "amazon" });
    expect((await all("kabum", "https://www.kabum.com.br/produto/1")).network).toBe("awin");
    expect(await all("magalu", "https://www.magazineluiza.com.br/p/1/")).toEqual({ url: "https://www.magazineluiza.com.br/p/1/", network: null });
    expect((await all("x", "nada")).network).toBeNull();
    const broken = createLinkResolver([{ network: "shopee", supports: () => true, build: async () => { throw new Error("x"); } }], 100);
    expect((await broken("shopee", "https://shopee.com.br/1")).network).toBeNull();
  });
  test("alerta de preço: Amazon com link normal, outra rede com aviso", async () => {
    const msgs: string[] = [];
    const open = [
      { id: 1, chat_id: "1", target: 30, title: "Café", url: "https://www.amazon.com.br/dp/B07Y4XP8HQ", source: "amazon", external_id: "A" },
      { id: 2, chat_id: "1", target: 30, title: "Mouse", url: "https://www.kabum.com.br/produto/1", source: "kabum", external_id: "K" },
    ];
    const repo = { allOpen: () => open, markFired: () => {} } as any;
    await fireDueAlerts(new Map([["amazon:A", 25], ["kabum:K", 25]]), repo, async (_c, h) => (msgs.push(h), true), beside);
    expect(msgs[0]).toContain("25,00");
    expect(msgs[0]).not.toContain("tag=");
    expect(msgs[0]).not.toContain("#anúncio");
    expect(msgs[1]).toContain("awin1.com");
    expect(msgs[1]).toContain(AFFILIATE_STATEMENT);
  });
  test("página da oferta avisa só quando o botão rende comissão", () => {
    expect(renderDealPage(other(), "https://r", "awin")).toContain(AFFILIATE_STATEMENT);
    expect(renderDealPage(deal(), "https://r")).not.toMatch(/afiliado|associado/i);
  });
  test("resumo do dia: Amazon sem preço e um aviso de cada rede", () => {
    const amazon = { title: "Café", source: "amazon", url: "", price: 24.9, discount_pct: 27 };
    const html = buildDigest([
      { deal: amazon, link: { url: LINK, network: "amazon" } },
      { deal: amazon, link: { url: LINK, network: "amazon" } },
      { deal: { ...amazon, source: "kabum" }, link: { url: "https://a", network: "awin" } },
    ]);
    expect(html.split("24,90")).toHaveLength(2);
    expect(html.split(AMAZON_STATEMENT)).toHaveLength(2);
    expect(html).toContain(AFFILIATE_STATEMENT);
    expect(html).toContain("#anúncio");
  });
});
