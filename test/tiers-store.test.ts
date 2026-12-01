import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "radar-tiers-")), "test.sqlite");
process.env.TELEGRAM_ENABLED = "false";
process.env.LITELLM_ENABLED = "false";
process.env.CLUSTER_DATABASE_URL = "";

const { classify } = await import("../src/category.ts");
const { ProductRepository, DealRepository } = await import("../src/repositories.ts");
const { DealService } = await import("../src/services.ts");

const products = new ProductRepository();
const deals = new DealRepository();
const service = new DealService();

function addDeal(source: string, title: string, discountPct: number, score: number): number {
  const category = classify(title);
  const productId = products.upsert(
    { source, externalId: `${source}-${title}`, title, url: "https://example.com", price: 50, query: "teste" },
    category,
  );
  return deals.insert({
    productId,
    price: 50,
    avg: 1000,
    discountPct,
    zscore: -3,
    score,
    reasons: "teste",
    flags: "",
    aiComment: null,
    notified: false,
  });
}

describe("tiers persistidos e ranking", () => {
  const bugId = addDeal("amazon", "Whey Hipercalorico 3kg", 95, 0.5);
  const magaluId = addDeal("magalu", "Creatina Monohidratada 300g", 55, 0.6);
  const plainId = addDeal("mercadolivre", "SSD 1TB NVMe", 55, 0.9);

  test("dashboard expõe faixa, rank e foco", () => {
    const dashboard = service.getDashboardDeals(10);
    expect(dashboard.find((d) => d.id === bugId)).toMatchObject({
      tier: { id: "bug", label: "BUG 90%+" },
      tierRank: 7,
      priority: true,
    });
    expect(dashboard.find((d) => d.id === magaluId)).toMatchObject({ tierRank: 3, priority: true });
    expect(dashboard.find((d) => d.id === plainId)).toMatchObject({ tierRank: 3, priority: false });
  });

  test("top do dia põe a faixa maior primeiro e desempata pelo foco", () => {
    const top = service.getTopDeals(24, 10);
    expect(top[0]?.id).toBe(bugId);
    const magalu = top.findIndex((d) => d.id === magaluId);
    const plain = top.findIndex((d) => d.id === plainId);
    expect(magalu).toBeLessThan(plain);
  });
});
