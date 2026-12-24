import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  GHOST_GAP_THRESHOLD_PCT,
  auditDeal,
  buildPriceAudit,
  renderPriceAudit,
  toAuditDeal,
  type AuditDealSource,
} from "../src/priceAudit.ts";
import { parseArgs } from "../src/priceAuditCli.ts";

const freshDb = (name: string) => join(mkdtempSync(join(tmpdir(), `radar-audit-${name}-`)), "test.sqlite");

const source = (over: Partial<AuditDealSource> = {}): AuditDealSource => ({
  id: 1,
  source: "amazon",
  title: "Smart TV 55 4K",
  price: 70,
  avg_price: 100,
  discount_pct: 30,
  list_price: 200,
  flags: "",
  created_at: "2026-12-20 10:00:00",
  ...over,
});

describe("auditoria de desconto por oferta", () => {
  test("calcula desconto anunciado e o buraco (fantasma) contra o real", () => {
    const d = auditDeal(toAuditDeal(source()));
    expect(d.advertisedPct).toBeCloseTo(65); // (200 - 70) / 200
    expect(d.ghostPct).toBeCloseTo(35); // 65% anunciado - 30% real
    expect(d.suspect).toBe(true);
    expect(d.suspectReasons[0]).toContain("desconto-fantasma");
  });

  test("diferença pequena ou sem preço 'de' não é suspeita sozinha", () => {
    const close = auditDeal(toAuditDeal(source({ list_price: 105 }))); // anunciado 33.3%, real 30%
    expect(close.ghostPct).toBeLessThan(GHOST_GAP_THRESHOLD_PCT);
    expect(close.suspect).toBe(false);

    const noList = auditDeal(toAuditDeal(source({ list_price: null })));
    expect(noList.advertisedPct).toBeNull();
    expect(noList.ghostPct).toBeNull();
    expect(noList.suspect).toBe(false);

    const invalidList = auditDeal(toAuditDeal(source({ list_price: 50 }))); // "de" menor que o preço
    expect(invalidList.listPrice).toBeNull();
  });

  test("flags de maquiagem marcam a oferta como suspeita mesmo sem buraco de anúncio", () => {
    const d = auditDeal(toAuditDeal(source({ list_price: null, flags: "preco-maquiado,menor-preco-historico" })));
    expect(d.suspect).toBe(true);
    expect(d.suspectReasons).toEqual(["preço subiu antes de cair"]);
  });
});

describe("relatório agregado por loja", () => {
  const deals = [
    toAuditDeal(source({ id: 1, source: "amazon", discount_pct: 30, list_price: 200 })), // fantasma +35
    toAuditDeal(source({ id: 2, source: "amazon", discount_pct: 20, list_price: null })),
    toAuditDeal(source({ id: 3, source: "magalu", discount_pct: 10, list_price: 220, flags: "so-preco-de" })),
    toAuditDeal(source({ id: 4, source: "magalu", discount_pct: 18, list_price: 150 })), // fantasma +36
  ];

  test("resume lojas, taxa de suspeitas e piores casos", () => {
    const r = buildPriceAudit(deals, { windowDays: 7 });
    expect(r.windowDays).toBe(7);
    expect(r.dealCount).toBe(4);
    expect(r.storeCount).toBe(2);
    expect(r.suspectCount).toBe(3);
    expect(r.suspectRatePct).toBe(75);
    expect(r.avgRealPct).toBeCloseTo((30 + 20 + 10 + 18) / 4);
    expect(r.avgAdvertisedPct).toBeCloseTo(
      [
        (200 - 70) / 200 * 100,
        (220 - 70) / 220 * 100,
        (150 - 70) / 150 * 100,
      ].reduce((a, b) => a + b, 0) / 3,
    );

    const magalu = r.stores.find((s) => s.source === "magalu")!;
    expect(magalu).toMatchObject({ deals: 2, withListPrice: 2, suspects: 2, suspectRatePct: 100 });
    const amazon = r.stores.find((s) => s.source === "amazon")!;
    expect(amazon).toMatchObject({ deals: 2, withListPrice: 1, suspects: 1, suspectRatePct: 50 });

    // piores primeiro pelo buraco do anúncio
    expect(r.worst.map((d) => d.id)).toEqual([3, 4, 1]);
  });

  test("base vazia e renderização textual não quebram", () => {
    const empty = buildPriceAudit([]);
    expect(empty.stores).toEqual([]);
    expect(empty.avgAdvertisedPct).toBeNull();
    expect(renderPriceAudit(empty)).toContain("Nenhuma oferta encontrada");

    const text = renderPriceAudit(buildPriceAudit(deals), { top: 2 });
    expect(text).toContain("RADAR DE OFERTAS");
    expect(text).toContain("amazon");
    expect(text).toContain("magalu");
    expect(text).toContain("desconto-fantasma");
    expect(text).toContain("Top 2 descontos suspeitos");
  });

  test("clamp da taxa e média com loja sem preço 'de'", () => {
    const r = buildPriceAudit([toAuditDeal(source({ source: "shopee", list_price: null, discount_pct: 15 }))]);
    expect(r.stores[0]).toMatchObject({
      source: "shopee",
      withListPrice: 0,
      avgAdvertisedPct: null,
      avgGhostPct: null,
      suspects: 0,
    });
  });
});

describe("persistência do preço 'de' e migração", () => {
  test("grava list_price na oferta e expõe em listSince", async () => {
    const path = freshDb("persist");
    process.env.DB_PATH = path;
    process.env.CLUSTER_DATABASE_URL = "";
    const { ProductRepository, DealRepository } = await import("../src/repositories.ts");
    const pid = new ProductRepository().upsert(
      { source: "amazon", externalId: "A1", title: "Fone Bluetooth", url: "https://x", price: 100, query: "fone" },
      "tv-audio",
    );
    const repo = new DealRepository();
    const id = repo.insert({
      productId: pid,
      price: 100,
      listPrice: 250,
      avg: 120,
      discountPct: 16.7,
      zscore: -1.5,
      score: 0.6,
      reasons: "teste",
      flags: "",
      aiComment: null,
      notified: false,
    });
    expect(repo.getById(id)?.list_price).toBe(250);
    expect(repo.listSince(30).find((d) => d.id === id)?.list_price).toBe(250);

    const id2 = repo.insert({
      productId: pid,
      price: 95,
      avg: 120,
      discountPct: 20,
      zscore: -1.8,
      score: 0.7,
      reasons: "teste",
      flags: "",
      aiComment: null,
      notified: false,
    });
    expect(repo.getById(id2)?.list_price).toBeNull();
  });

  test("banco antigo sem a coluna list_price ganha a migração aditiva", async () => {
    const path = freshDb("migrate");
    const raw = new Database(path, { create: true });
    raw.exec(`CREATE TABLE deals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      price REAL NOT NULL,
      avg_price REAL NOT NULL,
      discount_pct REAL NOT NULL,
      zscore REAL NOT NULL,
      score REAL NOT NULL,
      reasons TEXT NOT NULL DEFAULT '',
      ai_comment TEXT,
      notified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`);
    raw.close();

    process.env.DB_PATH = path;
    const { DealRepository } = await import("../src/repositories.ts");
    new DealRepository(); // connect() roda ensureSchema()
    const check = new Database(path, { readonly: true });
    const cols = (check.query("PRAGMA table_info(deals)").all() as { name: string }[]).map((c) => c.name);
    check.close();
    expect(cols).toContain("list_price");
    expect(cols).toContain("flags");
  });

  test("DealService persiste o preço 'de' da coleta na oferta", async () => {
    process.env.DB_PATH = freshDb("service");
    process.env.TELEGRAM_ENABLED = "false";
    process.env.LITELLM_ENABLED = "false";
    process.env.CLUSTER_DATABASE_URL = "";
    process.env.SEASON_MODE = "off";
    const { DealService } = await import("../src/services.ts");
    const service = new DealService();
    const ext = `AUD${Date.now()}`;
    const res = await service.evaluateAndStore({
      source: "amazon",
      externalId: ext,
      title: `Smart TV 55 4K Auditoria ${ext}`,
      url: `https://www.amazon.com.br/dp/${ext}`,
      price: 1500,
      listPrice: 3000,
      query: "smart tv",
    });
    expect(res.dealId).toBeNumber();
    const saved = service.getDashboardDeals(50).find((d) => d.id === res.dealId);
    expect(saved?.list_price).toBe(3000);
  });
});

describe("CLI de auditoria", () => {
  test("parse valida e rejeita argumentos inválidos", () => {
    expect(parseArgs(["--days", "7", "--store", "Amazon", "--json", "--top", "3"])).toEqual({
      db: null,
      days: 7,
      store: "amazon",
      json: true,
      top: 3,
      help: false,
    });
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(() => parseArgs(["--days", "0"])).toThrow("--days");
    expect(() => parseArgs(["--nope"])).toThrow("opção desconhecida");
  });

  test("roda de ponta a ponta com texto e JSON", async () => {
    const path = freshDb("cli");
    process.env.DB_PATH = path;
    process.env.CLUSTER_DATABASE_URL = "";
    const { ProductRepository, DealRepository } = await import("../src/repositories.ts");
    const products = new ProductRepository();
    const deals = new DealRepository();
    const pid = products.upsert(
      { source: "amazon", externalId: "CLI1", title: "Monitor Gamer 27", url: "https://x", price: 100, query: "monitor" },
      "informatica",
    );
    deals.insert({
      productId: pid,
      price: 100,
      listPrice: 400,
      avg: 150,
      discountPct: 33.3,
      zscore: -2,
      score: 0.8,
      reasons: "teste",
      flags: "",
      aiComment: null,
      notified: false,
    });

    const cwd = join(import.meta.dir, "..");
    const run = async (...args: string[]) => {
      const proc = Bun.spawn([process.execPath, "src/priceAuditCli.ts", ...args], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      return { code: await proc.exited, out: await new Response(proc.stdout).text(), err: await new Response(proc.stderr).text() };
    };

    const text = await run("--db", path, "--days", "30");
    expect(text.code).toBe(0);
    expect(text.out).toContain("RADAR DE OFERTAS");
    expect(text.out).toContain("amazon");
    expect(text.out).toContain("Monitor Gamer 27");

    const json = await run("--db", path, "--json", "--store", "amazon");
    expect(json.code).toBe(0);
    const parsed = JSON.parse(json.out);
    expect(parsed.dealCount).toBe(1);
    expect(parsed.suspectCount).toBe(1);
    expect(parsed.stores[0].source).toBe("amazon");

    const filtered = await run("--db", path, "--store", "magalu");
    expect(filtered.code).toBe(0);
    expect(filtered.out).toContain("Nenhuma oferta encontrada");

    const bad = await run("--days", "999");
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("--days");
  });
});
