import { beforeEach, describe, expect, test } from "bun:test";
import { globalCache } from "../src/cache.ts";
import { dealPage, httpUrl, redirectToStore, renderDealPage } from "../src/dealPages.ts";
import type { DealView } from "../src/db.ts";

const view = (over: Partial<DealView> = {}): DealView =>
  ({ id: 7, title: "Whey <script>alert(1)</script> 900g", url: "https://loja.exemplo/p/1", source: "amazon", price: 89.9, avg_price: 145, discount_pct: 38.1, image: "https://img.exemplo/a.jpg", image_source: "real", ...over }) as DealView;

const repo = (d: DealView | null) => ({ getById: () => d });

beforeEach(() => globalCache.clear());

describe("/r/:id", () => {
  test("redireciona para o link de afiliado e conta o clique", async () => {
    const clicks: [number, string][] = [];
    const res = await redirectToStore(7, { deals: repo(view()), clicks: { record: (id, s) => clicks.push([id, s]) }, link: async (_s, u) => `${u}?tag=x` });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://loja.exemplo/p/1?tag=x");
    expect(clicks).toEqual([[7, "amazon"]]);
  });

  test("oferta inexistente ou com URL que não é http(s) dá 404, sem clique", async () => {
    const clicks: unknown[] = [];
    const deps = { clicks: { record: () => clicks.push(1) }, link: async (_s: string, u: string) => u };
    expect((await redirectToStore(1, { ...deps, deals: repo(null) })).status).toBe(404);
    expect((await redirectToStore(1, { ...deps, deals: repo(view({ url: "javascript:alert(1)" })) })).status).toBe(404);
    expect(clicks).toHaveLength(0);
  });

  test("falha ao gravar o clique não impede o redirecionamento", async () => {
    const res = await redirectToStore(7, { deals: repo(view()), clicks: { record: () => { throw new Error("db"); } }, link: async (_s, u) => u });
    expect(res.status).toBe(302);
  });

  test("destino de afiliado que não é http(s) cai no link da loja", async () => {
    const res = await redirectToStore(7, { deals: repo(view()), clicks: { record: () => {} }, link: async () => "javascript:alert(1)" });
    expect(res.headers.get("location")).toBe("https://loja.exemplo/p/1");
  });
});

describe("/d/:id", () => {
  test("escapa o título e leva à loja pela rota /r/:id", () => {
    const html = renderDealPage(view(), "https://radar.exemplo");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('href="/r/7"');
    expect(html).toContain('property="og:image" content="https://img.exemplo/a.jpg"');
    expect(html).toContain('og:url" content="https://radar.exemplo/d/7"');
  });

  test("imagem de demonstração ou sem http não vira prévia: vai a marca", () => {
    for (const over of [{ image_source: "demo" }, { image: "data:image/png;base64,AAA" }]) {
      const ogImages = [...renderDealPage(view(over), "https://r").matchAll(/og:image" content="([^"]+)"/g)].map((m) => m[1]);
      expect(ogImages).toEqual(["https://r/og.png"]);
    }
  });

  test("oferta inexistente dá 404", () => {
    expect(dealPage(1, "https://r", repo(null)).status).toBe(404);
    expect(dealPage(7, "https://r", repo(view())).status).toBe(200);
  });

  test("httpUrl aceita só http e https", () => {
    expect(httpUrl("ftp://x")).toBeNull();
    expect(httpUrl("nada")).toBeNull();
    expect(httpUrl("https://a.b/c")).toBe("https://a.b/c");
  });
});
