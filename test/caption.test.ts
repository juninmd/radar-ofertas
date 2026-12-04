import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.DB_PATH ??= join(mkdtempSync(join(tmpdir(), "radar-caption-")), "test.sqlite");
const { buildCaption, canSendAsPhoto } = await import("../src/telegram.ts");

describe("buildCaption", () => {
  test("link com & vai escapado para o parse_mode HTML do Telegram", () => {
    const caption = buildCaption({
      id: 1, product_id: -1, source: "magalu", category: "tv",
      title: "TV Teste", url: "https://www.magazineluiza.com.br/p/123/?a=1&utm_source=x", image: null,
      price: 100, avg_price: 200, min_price: 90, max_price: 250, points: 5, discount_pct: 50, score: 0.8,
      flags: "", ai_comment: null, created_at: new Date().toISOString(),
    } as any);
    expect(caption).toContain("🔗 https://www.magazineluiza.com.br/p/123/?a=1&amp;utm_source=x");
    expect(caption).not.toMatch(/&(?!amp;|lt;|gt;)/);
  });

  test("desconto aparece com a faixa de tier", () => {
    const deal = {
      id: 2, product_id: -2, source: "magalu", category: "suplementos",
      title: "Whey Teste", url: "https://x", image: null,
      price: 50, avg_price: 200, min_price: 45, max_price: 250, points: 5, discount_pct: 50, score: 0.8,
      flags: "", ai_comment: null, created_at: new Date().toISOString(),
    } as any;
    expect(buildCaption(deal)).toContain("🔥🔥 <b>50%+</b>");

    const bug = { ...deal, discount_pct: 95, flags: "" };
    const caption = buildCaption(bug);
    expect(caption).toContain("POSSÍVEL ERRO DE PREÇO");
    expect(caption).toContain("🐞 <b>BUG 90%+</b>");
  });

  test('preço "de" não estampa faixa que o histórico não confirma', () => {
    const caption = buildCaption({
      id: 3, product_id: -3, source: "magalu", category: "mercado",
      title: "Arroz Teste", url: "https://x", image: null,
      price: 10, avg_price: 40, min_price: 9, max_price: 45, points: 1, discount_pct: 75, score: 0.6,
      flags: "so-preco-de", ai_comment: null, created_at: new Date().toISOString(),
    } as any);
    expect(caption).not.toContain("60%+");
    expect(caption).toContain("Sem histórico ainda");
  });
});

describe("canSendAsPhoto", () => {
  test("legenda acima de 1024 chars vai como texto: sem corte no HTML nem na URL", () => {
    const longCaption = Array.from({ length: 60 }, (_, i) => `<b>Linha ${i}</b> 🔥 texto`).join("\n");
    expect(longCaption.length).toBeGreaterThan(1024);
    expect(canSendAsPhoto("https://img.example/a.jpg", longCaption)).toBe(false);
  });

  test("legenda que cabe e imagem https usa sendPhoto; sem imagem não", () => {
    expect(canSendAsPhoto("https://img.example/a.jpg", "<b>curta</b>")).toBe(true);
    expect(canSendAsPhoto(null, "<b>curta</b>")).toBe(false);
    expect(canSendAsPhoto("ftp://x/a.jpg", "<b>curta</b>")).toBe(false);
  });
});
