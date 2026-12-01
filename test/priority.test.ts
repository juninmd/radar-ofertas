import { describe, expect, test } from "bun:test";
import { config } from "../src/config.ts";
import { orderSources } from "../src/crawlers/sources.ts";
import { isPriorityDeal } from "../src/services.ts";

describe("foco em Magalu, suplementos e mercado", () => {
  test("magalu roda primeiro na coleta", () => {
    const ordered = orderSources(["mercadolivre", "amazon", "magalu", "kabum"], config.prioritySources);
    expect(ordered[0]).toBe("magalu");
    expect(ordered.slice(1)).toEqual(["mercadolivre", "amazon", "kabum"]);
  });

  test("categorias e lojas de foco ganham prioridade no ranking", () => {
    expect(isPriorityDeal("magalu", "jogos")).toBe(true);
    expect(isPriorityDeal("amazon", "suplementos")).toBe(true);
    expect(isPriorityDeal("mercadolivre", "mercado")).toBe(true);
    expect(isPriorityDeal("amazon", "jogos")).toBe(false);
  });

  test("termos de foco cobrem suplementos e mercado", () => {
    const q = config.priorityQueries.join(",");
    for (const term of ["whey", "creatina", "arroz", "feijao", "cafe", "leite"]) {
      expect(q).toContain(term);
    }
  });
});
