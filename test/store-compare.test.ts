import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  buildStoreComparison,
  renderStoreComparison,
  type StoreOffer,
} from "../src/storeCompare.ts";
import { parseArgs } from "../src/storeCompareCli.ts";

const freshDb = (name: string) => join(mkdtempSync(join(tmpdir(), `radar-compare-${name}-`)), "test.sqlite");

const offer = (over: Partial<StoreOffer> = {}): StoreOffer => ({
  productId: 1,
  source: "amazon",
  title: "Smart TV Samsung 55 4K",
  url: "https://example.com/tv",
  category: "tv-audio",
  price: 3199,
  capturedAt: "2026-12-20 10:00:00",
  ...over,
});

describe("comparador de lojas", () => {
  test("agrupa o mesmo produto entre lojas e aponta a mais barata com economia", () => {
    const report = buildStoreComparison(
      [
        offer({ productId: 1, source: "amazon", price: 3199 }),
        offer({ productId: 2, source: "magalu", title: "Smart TV 55 4K Samsung", price: 2799 }),
        offer({ productId: 3, source: "mercadolivre", title: "SMART TV 55 4K SAMSUNG", price: 2999 }),
      ],
      { windowDays: 15 },
    );
    expect(report.windowDays).toBe(15);
    expect(report.offers).toBe(3);
    expect(report.groups).toBe(1);
    expect(report.multiStoreGroups).toBe(1);
    expect(report.maxSavings).toBe(400);

    const item = report.items[0]!;
    expect(item.storeCount).toBe(3);
    expect(item.stores.map((s) => s.source)).toEqual(["magalu", "mercadolivre", "amazon"]);
    expect(item.best.source).toBe("magalu");
    expect(item.best.price).toBe(2799);
    expect(item.worst.source).toBe("amazon");
    expect(item.spread).toBe(400);
    expect(item.spreadPct).toBeCloseTo(12.5, 1);
    expect(item.savings).toBe(400);
    expect(item.samePrice).toBe(false);
  });

  test("números de modelo diferentes, preço fora da faixa e acessórios não se misturam", () => {
    const report = buildStoreComparison([
      offer({ productId: 1, source: "amazon", title: "Smart TV Samsung 55 4K", price: 2799 }),
      offer({ productId: 2, source: "magalu", title: "Smart TV Samsung 65 4K", price: 2999 }),
      offer({ productId: 3, source: "mercadolivre", title: "Smart TV Samsung 55 4K", price: 9000 }),
      offer({ productId: 4, source: "magalu", title: "Capa para Smart TV Samsung 55 4K", price: 89 }),
    ]);
    expect(report.groups).toBe(4);
    expect(report.items.every((i) => i.storeCount === 1)).toBe(true);
    expect(report.multiStoreGroups).toBe(0);
    expect(report.maxSavings).toBe(0);
  });

  test("acentos e caixa casam; mesmo preço em lojas distintas é sinalizado", () => {
    const report = buildStoreComparison([
      offer({ productId: 1, source: "amazon", title: "Fone de Ouvido Bluetooth JBL Tune 510BT", category: "audio", price: 199 }),
      offer({ productId: 2, source: "magalu", title: "FONE BLUETOOTH JBL TUNE 510BT PRETO", category: "audio", price: 199 }),
    ]);
    expect(report.multiStoreGroups).toBe(1);
    const item = report.items[0]!;
    expect(item.storeCount).toBe(2);
    expect(item.samePrice).toBe(true);
    expect(item.savings).toBe(0);
    expect(item.spreadPct).toBe(0);
  });

  test("na mesma loja mantém só a oferta mais barata e ignora ofertas inválidas", () => {
    const report = buildStoreComparison([
      offer({ productId: 1, source: "amazon", price: 3199 }),
      offer({ productId: 2, source: "amazon", title: "Smart TV Samsung 55 4K", price: 2899 }),
      offer({ productId: 3, source: "magalu", title: "Smart TV Samsung 55 4K", price: 2799 }),
      offer({ productId: 4, source: "", price: 100 }),
      offer({ productId: 5, source: "amazon", title: "", price: 100 }),
      offer({ productId: 6, source: "amazon", price: 0 }),
    ]);
    expect(report.offers).toBe(3);
    expect(report.groups).toBe(1);
    const item = report.items[0]!;
    expect(item.storeCount).toBe(2);
    expect(item.stores.find((s) => s.source === "amazon")?.price).toBe(2899);
    expect(item.best.source).toBe("magalu");
    expect(item.savings).toBe(100);
  });

  test("ordena grupos comparáveis antes dos de uma loja e limita a renderização", () => {
    const report = buildStoreComparison([
      offer({ productId: 1, source: "amazon", title: "Notebook Lenovo Ideapad 1 8GB 256GB", price: 2299 }),
      offer({ productId: 2, source: "amazon", title: "Smart TV Samsung 55 4K", price: 3199 }),
      offer({ productId: 3, source: "magalu", title: "Smart TV 55 4K Samsung", price: 2799 }),
      offer({ productId: 4, source: "amazon", title: "Fone Bluetooth JBL Tune 510BT", price: 199 }),
      offer({ productId: 5, source: "magalu", title: "Fone Bluetooth JBL Tune 510BT", price: 179 }),
    ]);
    expect(report.items[0]!.storeCount).toBe(2);
    expect(report.items[0]!.savings).toBe(400);
    expect(report.items[1]!.savings).toBe(20);
    expect(report.items[2]!.storeCount).toBe(1);

    const text = renderStoreComparison(report, { limit: 1 });
    expect(text).toContain("COMPARADOR DE LOJAS");
    expect(text).toContain("Maior economia entre lojas");
    expect(text).toContain("Smart TV 55 4K Samsung");
    expect(text).toContain("magalu");
    expect(text).toContain("mais barato");
    expect(text).toContain("economize");
    expect(text).toContain("e mais 2 grupo(s)");
    expect(text).not.toContain("Notebook Lenovo");
  });

  test("base vazia e caracteres de controle no título/URL são neutralizados", () => {
    const empty = buildStoreComparison([]);
    expect(empty.items).toEqual([]);
    expect(empty.maxSavings).toBe(0);
    expect(renderStoreComparison(empty)).toContain("Nenhuma oferta encontrada");

    const dirty = buildStoreComparison([
      offer({ productId: 1, title: "Smart TV \u001b[31mSamsung\n55 4K", url: "javascript:alert(1)" }),
      offer({ productId: 2, source: "magalu", title: "Smart TV Samsung 55 4K", price: 2799 }),
    ]);
    const text = renderStoreComparison(dirty);
    expect(text).not.toContain("\u001b");
    expect(text).not.toContain("javascript:");
    expect(text).toContain("Smart TV [31mSamsung 55 4K");
  });
});

describe("CLI do comparador de lojas", () => {
  test("parse valida e rejeita argumentos inválidos", () => {
    expect(parseArgs(["--days", "15", "--limit", "2", "--json", "smart", "tv"])).toEqual({
      db: null,
      days: 15,
      limit: 2,
      json: true,
      terms: ["smart", "tv"],
      help: false,
    });
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(() => parseArgs(["--days", "0"])).toThrow("--days");
    expect(() => parseArgs(["--limit", "99"])).toThrow("--limit");
    expect(() => parseArgs(["--nope"])).toThrow("opção desconhecida");
    expect(() => parseArgs(Array.from({ length: 7 }, (_, i) => `t${i}`))).toThrow("6 termos");
  });

  test("roda de ponta a ponta com texto, JSON, janela, curinga e erros", async () => {
    const path = freshDb("cli");
    process.env.DB_PATH = path;
    process.env.CLUSTER_DATABASE_URL = "";
    const { ProductRepository, PriceRepository } = await import("../src/repositories.ts");
    const products = new ProductRepository();
    const prices = new PriceRepository();
    const insert = (source: string, externalId: string, title: string, price: number, category = "tv-audio") => {
      const id = products.upsert(
        { source, externalId, title, url: `https://x/${externalId}`, price, query: "teste" },
        category,
      );
      prices.insert(id, price);
      return id;
    };
    insert("amazon", "TV55A", "Smart TV Samsung 55 4K", 3199);
    insert("magalu", "TV55M", "Smart TV 55 4K Samsung", 2799);
    insert("mercadolivre", "TV65X", "Smart TV Samsung 65 4K", 2999);
    insert("amazon", "FONE1", "Fone Bluetooth JBL Tune 510BT", 199, "audio");
    insert("magalu", "FONE2", "Fone Bluetooth JBL Tune 510BT", 179, "audio");
    const oldId = insert("amazon", "NOTE1", "Notebook Lenovo Ideapad 1 8GB 256GB", 2299, "informatica");
    const raw = new Database(path);
    raw.query("UPDATE price_history SET captured_at = datetime('now', '-60 days') WHERE product_id = ?").run(oldId);
    raw.close();

    const cwd = join(import.meta.dir, "..");
    const run = async (...args: string[]) => {
      const proc = Bun.spawn([process.execPath, "src/storeCompareCli.ts", ...args], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      return {
        code: await proc.exited,
        out: await new Response(proc.stdout).text(),
        err: await new Response(proc.stderr).text(),
      };
    };

    const text = await run("--db", path, "--days", "30", "smart", "tv");
    expect(text.code).toBe(0);
    expect(text.out).toContain("COMPARADOR DE LOJAS");
    expect(text.out).toContain("Smart TV 55 4K Samsung");
    expect(text.out).toContain("magalu");
    expect(text.out).toContain("economize");

    const json = await run("--db", path, "--json", "fone", "bluetooth");
    expect(json.code).toBe(0);
    const parsed = JSON.parse(json.out);
    expect(parsed.offers).toBe(2);
    expect(parsed.multiStoreGroups).toBe(1);
    expect(parsed.items[0].best.source).toBe("magalu");
    expect(parsed.items[0].best.price).toBe(179);
    expect(parsed.items[0].savings).toBe(20);

    const limited = await run("--db", path, "--limit", "1", "smart", "tv");
    expect(limited.code).toBe(0);
    expect(limited.out).toContain("e mais 1 grupo(s)");

    const oldOnly = await run("--db", path, "--days", "30", "notebook");
    expect(oldOnly.code).toBe(1);
    expect(oldOnly.out).toContain("Nenhuma oferta encontrada");

    const wildcard = await run("--db", path, "--json", "%");
    expect(wildcard.code).toBe(1);
    expect(JSON.parse(wildcard.out).items).toEqual([]);

    const noTerm = await run("--db", path);
    expect(noTerm.code).toBe(2);
    expect(noTerm.err).toContain("informe ao menos um termo");

    const bad = await run("--days", "999", "tv");
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("--days");

    const help = await run("--help");
    expect(help.code).toBe(0);
    expect(help.out).toContain("Uso: bun src/storeCompareCli.ts");
  });
});
