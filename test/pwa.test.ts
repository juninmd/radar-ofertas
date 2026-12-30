import { describe, expect, test } from "bun:test";
import { brandAsset } from "../src/assets.ts";
import { renderDealPage } from "../src/dealPages.ts";
import type { DealView } from "../src/db.ts";

const PUBLIC = new URL("../public/", import.meta.url);
const sampleDeal = {
  id: 42,
  title: "Monitor Gamer 27\" 144Hz",
  url: "https://loja.exemplo/p/42",
  source: "kabum",
  price: 899.9,
  avg_price: 1299.9,
  discount_pct: 30.8,
  image: null,
  image_source: "unknown",
} as DealView;

describe("PWA, performance e responsividade", () => {
  test("service worker é servido pela lista fechada sem cache longo", async () => {
    const res = brandAsset("/sw.js");
    expect(res?.status).toBe(200);
    expect(res?.headers.get("content-type")).toContain("application/javascript");
    expect(res?.headers.get("cache-control")).toBe("no-cache");
    expect(res?.headers.get("service-worker-allowed")).toBe("/");
    const body = await res!.text();
    expect(body).toContain('request.method !== "GET"');
    expect(body).toContain('url.pathname.startsWith("/r/")');
    expect(body).toContain('url.pathname.startsWith("/d/")');
    expect(body).toContain("caches.delete");
  });

  test("painel registra o service worker e inclui metas PWA, animações e otimizações", async () => {
    const html = await Bun.file(new URL("index.html", PUBLIC)).text();
    expect(html).toContain('navigator.serviceWorker.register("/sw.js")');
    expect(html).toContain('name="mobile-web-app-capable"');
    expect(html).toContain('name="apple-mobile-web-app-capable"');
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style"');
    expect(html).toContain("beforeinstallprompt");
    expect(html).toContain("content-visibility: auto");
    expect(html).toContain("contain-intrinsic-size:");
    expect(html).toContain("100dvh");
    expect(html).toContain("overflow-x: clip");
    expect(html).toContain("prefers-reduced-motion: no-preference");
    expect(html).toContain("prefers-reduced-motion: reduce");
    expect(html).toContain('rel="preload" as="style"');
    expect(html).toContain("function startLoop()");
    expect(html).toContain("const brlOpt =");
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  test("página de compartilhamento /d/:id inclui metas PWA e viewport-fit=cover", () => {
    const page = renderDealPage(sampleDeal, "https://radar.exemplo");
    expect(page).toContain('name="theme-color"');
    expect(page).toContain("viewport-fit=cover");
    expect(page).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(page).toContain("100dvh");
  });

  test("todo arquivo no precache do service worker é servido pela lista fechada", async () => {
    const sw = await Bun.file(new URL("sw.js", PUBLIC)).text();
    const block = sw.match(/const STATIC_ASSETS = \[([\s\S]*?)\];/)?.[1] ?? "";
    const assets = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(assets.length).toBeGreaterThanOrEqual(6);
    for (const path of assets) {
      if (path === "/") continue;
      expect(brandAsset(path)?.status).toBe(200);
    }
  });
});
