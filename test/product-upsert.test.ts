import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "radar-upsert-")), "test.sqlite");

const { ProductRepository } = await import("../src/repositories.ts");

describe("ProductRepository.upsert", () => {
  test("atualiza título e categoria quando o produto é reclassificado", () => {
    const repo = new ProductRepository();
    const product = {
      source: "amazon",
      externalId: "B0UPSERT01",
      title: "Whey Protein Concentrado 900g",
      url: "https://www.amazon.com.br/dp/B0UPSERT01",
      price: 100,
      query: "whey",
    };
    const id = repo.upsert(product, "suplementos");
    const updatedId = repo.upsert(
      { ...product, title: "Smart TV 4K 55 Polegadas", url: "https://www.amazon.com.br/dp/B0UPSERT02" },
      "tv-audio",
    );
    expect(updatedId).toBe(id);
    const row = repo.getById(id);
    expect(row?.title).toBe("Smart TV 4K 55 Polegadas");
    expect(row?.category).toBe("tv-audio");
  });
});
