import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { amazonLink } from "../src/affiliate/amazon.ts";
import { aliexpressSign } from "../src/affiliate/aliexpress.ts";
import { parseMerchants } from "../src/affiliate/awin.ts";
import { buildLinkers, createAffiliateResolver } from "../src/affiliate/index.ts";
import { shopeeAuthHeader } from "../src/affiliate/shopee.ts";

const none = {
  amazonTag: "",
  magaluStore: "",
  awinPublisherId: "",
  awinMerchants: "",
  shopeeAppId: "",
  shopeeSecret: "",
  aliexpressAppKey: "",
  aliexpressSecret: "",
  aliexpressTrackingId: "",
  timeoutMs: 1000,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const resolverFor = (over: Partial<typeof none>, fetchFn?: any) =>
  createAffiliateResolver(buildLinkers({ ...none, ...over }, fetchFn), 1000);

describe("sem credencial, a oferta sai com o link normal", () => {
  const resolve = resolverFor({});
  test.each([
    ["amazon", "https://www.amazon.com.br/dp/B0ABCDEFGH"],
    ["magalu", "https://www.magazineluiza.com.br/x/p/abc123/"],
    ["shopee", "https://shopee.com.br/produto-i.1.2"],
    ["kabum", "https://www.kabum.com.br/produto/1"],
  ])("%s", async (source, url) => {
    expect(await resolve(source, url)).toBe(url);
  });
  test("URL inválida volta intacta", async () => {
    expect(await resolverFor({ amazonTag: "t-20" })("amazon", "not a url")).toBe("not a url");
  });
});

describe("amazon", () => {
  test("canoniza /dp/ASIN com a tag e descarta rastreio alheio", () => {
    const u = new URL("https://www.amazon.com.br/Produto-X/dp/b0abcdefgh/ref=sr_1?tag=outro-20&th=1");
    expect(amazonLink(u, "meu-20")).toBe("https://www.amazon.com.br/dp/B0ABCDEFGH?tag=meu-20");
  });
  test("sem ASIN, só troca a tag", () => {
    const u = new URL("https://www.amazon.com.br/s?k=whey&tag=outro-20");
    expect(new URL(amazonLink(u, "meu-20")).searchParams.get("tag")).toBe("meu-20");
  });
  test("fonte amazon com tag gera link pago", async () => {
    const out = await resolverFor({ amazonTag: "meu-20" })("amazon", "https://www.amazon.com.br/gp/product/B0ABCDEFGH");
    expect(out).toBe("https://www.amazon.com.br/dp/B0ABCDEFGH?tag=meu-20");
  });
});

describe("magalu", () => {
  const resolve = resolverFor({ magaluStore: "magazinejunin" });
  test("produto canônico vai para a loja do parceiro", async () => {
    expect(await resolve("magalu", "https://www.magazineluiza.com.br/whey-x/p/abc123/su/wpro/")).toBe(
      "https://www.magazinevoce.com.br/magazinejunin/whey-x/p/abc123/su/wpro/",
    );
  });
  test("link de outra loja magazinevoce troca o dono", async () => {
    expect(await resolve("magalu", "https://www.magazinevoce.com.br/magazinevoce/whey-x/p/abc123/")).toBe(
      "https://www.magazinevoce.com.br/magazinejunin/whey-x/p/abc123/",
    );
  });
  test("página que não é produto fica intacta", async () => {
    const url = "https://www.magazineluiza.com.br/busca/whey/";
    expect(await resolve("magalu", url)).toBe(url);
  });
  test("loja com caractere inválido é ignorada (não injeta caminho)", () => {
    expect(buildLinkers({ ...none, magaluStore: "../x" })).toHaveLength(0);
  });
});

describe("awin", () => {
  test("parseMerchants ignora pares inválidos", () => {
    expect([...parseMerchants("casasbahia:17629, kabum:17729,ruim:abc,:1")]).toEqual([
      ["casasbahia", "17629"],
      ["kabum", "17729"],
    ]);
  });
  test("deeplink só para lojas mapeadas", async () => {
    const resolve = resolverFor({ awinPublisherId: "999", awinMerchants: "kabum:17729" });
    const out = new URL(await resolve("kabum", "https://www.kabum.com.br/produto/1?a=b"));
    expect(out.origin + out.pathname).toBe("https://www.awin1.com/cread.php");
    expect(out.searchParams.get("awinmid")).toBe("17729");
    expect(out.searchParams.get("awinaffid")).toBe("999");
    expect(out.searchParams.get("ued")).toBe("https://www.kabum.com.br/produto/1?a=b");
    const other = "https://www.casasbahia.com.br/p/1";
    expect(await resolve("casasbahia", other)).toBe(other);
  });
});

describe("shopee", () => {
  test("assinatura = sha256(appId+timestamp+payload+secret)", () => {
    const sig = createHash("sha256").update("123" + "1700000000" + "{}" + "s3cr3t").digest("hex");
    expect(shopeeAuthHeader("123", "s3cr3t", "{}", 1700000000)).toBe(
      `SHA256 Credential=123, Timestamp=1700000000, Signature=${sig}`,
    );
  });
  test("usa o shortLink da API e assina o corpo enviado", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const fetchFn = async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return json({ data: { generateShortLink: { shortLink: "https://s.shopee.com.br/abc" } } });
    };
    const out = await resolverFor({ shopeeAppId: "1", shopeeSecret: "x" }, fetchFn)("shopee", "https://shopee.com.br/p-i.1.2");
    expect(out).toBe("https://s.shopee.com.br/abc");
    expect(seen!.url).toBe("https://open-api.affiliate.shopee.com.br/graphql");
    expect(String(seen!.init!.body)).toContain('originUrl:\\"https://shopee.com.br/p-i.1.2\\"');
  });
  test("erro GraphQL cai no link normal", async () => {
    const fetchFn = async () => json({ errors: [{ message: "invalid signature" }] });
    const url = "https://shopee.com.br/p-i.1.2";
    expect(await resolverFor({ shopeeAppId: "1", shopeeSecret: "x" }, fetchFn)("shopee", url)).toBe(url);
  });
});

describe("aliexpress", () => {
  test("assina pares ordenados com HMAC-SHA256 em maiúsculas", () => {
    const expected = createHmac("sha256", "sec").update("a1b2c3").digest("hex").toUpperCase();
    expect(aliexpressSign({ c: "3", a: "1", b: "2" }, "sec")).toBe(expected);
  });
  test("extrai promotion_link da resposta", async () => {
    let body = "";
    const fetchFn = async (_url: string, init?: RequestInit) => {
      body = String(init?.body);
      return json({
        aliexpress_affiliate_link_generate_response: {
          resp_result: { result: { promotion_links: { promotion_link: [{ promotion_link: "https://s.click.aliexpress.com/e/x" }] } } },
        },
      });
    };
    const resolve = resolverFor({ aliexpressAppKey: "k", aliexpressSecret: "s", aliexpressTrackingId: "t" }, fetchFn);
    expect(await resolve("aliexpress", "https://pt.aliexpress.com/item/1.html")).toBe("https://s.click.aliexpress.com/e/x");
    const params = new URLSearchParams(body);
    expect(params.get("tracking_id")).toBe("t");
    expect(params.get("sign")).toMatch(/^[0-9A-F]{64}$/);
  });
});

test("API lenta não segura o alerta: timeout devolve o link normal", async () => {
  const fetchFn = () => new Promise<Response>(() => {});
  const resolve = createAffiliateResolver(buildLinkers({ ...none, shopeeAppId: "1", shopeeSecret: "x" }, fetchFn), 20);
  const url = "https://shopee.com.br/p-i.1.2";
  expect(await resolve("shopee", url)).toBe(url);
});

test("host estranho não recebe tag nem vira redirect Awin", async () => {
  const resolve = resolverFor({ amazonTag: "meu-20", awinPublisherId: "9", awinMerchants: "kabum:1" });
  for (const [src, url] of [["amazon", "https://amazon.evil.com/dp/B0ABCDEFGH"], ["kabum", "https://evil.com/x"]]) {
    expect(await resolve(src!, url!)).toBe(url!);
  }
});
