import { describe, expect, test } from "bun:test";
import { brandAsset } from "../src/assets.ts";
import { renderDealPage } from "../src/dealPages.ts";
import type { DealView } from "../src/db.ts";

const PUBLIC = new URL("../public/", import.meta.url);
const deal = { id: 7, title: "Whey 900g", url: "https://loja.exemplo/p/1", source: "amazon", price: 89.9, avg_price: 145, discount_pct: 38.1, image: null, image_source: "unknown" } as DealView;

const pngSize = (bytes: Uint8Array) => {
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  return `${v.getUint32(16)}x${v.getUint32(20)}`;
};

describe("identidade visual", () => {
  test("todo ícone do manifesto é servido, com o tipo e o tamanho declarados", async () => {
    const manifest = await brandAsset("/manifest.webmanifest")!.json() as { icons: { src: string; sizes: string; type: string; purpose: string }[] };
    expect(manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable")).toBe(true);
    for (const icon of manifest.icons) {
      const res = brandAsset(icon.src);
      expect(res?.headers.get("content-type")).toBe(icon.type);
      if (icon.type === "image/png") expect(pngSize(new Uint8Array(await res!.arrayBuffer()))).toBe(icon.sizes);
    }
  });

  test("favicon, ícone do iOS e manifesto citados no painel existem", async () => {
    const html = await Bun.file(new URL("index.html", PUBLIC)).text();
    const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
    expect(hrefs).toHaveLength(3);
    for (const href of hrefs) expect(brandAsset(href)?.status).toBe(200);
  });

  test("só a lista fechada chega ao disco", () => {
    for (const path of ["/index.html", "/../package.json", "/icons/../../package.json", "/constructor", "/icons/"]) expect(brandAsset(path)).toBeNull();
  });

  test("oferta sem foto compartilha a marca como prévia", () => {
    expect(renderDealPage(deal, "https://radar.exemplo")).toContain('property="og:image" content="https://radar.exemplo/og.png"');
    expect(brandAsset("/og.png")?.headers.get("content-type")).toBe("image/png");
  });
});
