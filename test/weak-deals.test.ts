import { describe, expect, test } from "bun:test";
import { alignVerdict, analyzeDeal, verdictOf } from "../src/ai.ts";
import { config } from "../src/config.ts";
import { BaseRepository, ProductRepository } from "../src/repositories.ts";
import { DealService } from "../src/services.ts";

describe("veredito da IA não contradiz a nota", () => {
  const comment = "COMPRA JÁ - Refil barato e prático, 7% off";
  test("nota baixa rebaixa o veredito e mantém o motivo", () => {
    expect(alignVerdict(comment, 0.28)).toBe("MEDIANO - Refil barato e prático, 7% off");
    expect(alignVerdict(comment, 0.5)).toBe("VALE A PENA - Refil barato e prático, 7% off");
    expect(verdictOf(alignVerdict("🔥 compra ja: leve", 0.28))).toBe("MEDIANO");
  });
  test("nota alta mantém; nunca promove nem mexe em PASSE", () => {
    expect(alignVerdict(comment, 0.6)).toBe(comment);
    expect(alignVerdict("MEDIANO: ok", 0.9)).toBe("MEDIANO: ok");
    expect(alignVerdict("PASSE: supérfluo", 0.1)).toBe("PASSE: supérfluo");
    expect(alignVerdict("sem formato", 0.1)).toBe("sem formato");
  });
  test("analyzeDeal devolve o veredito já ajustado, com ou sem markdown", async () => {
    const saved = { fetch: globalThis.fetch, env: process.env.LITELLM_ENABLED, ...config.litellm };
    process.env.LITELLM_ENABLED = "true";
    Object.assign(config.litellm, { enabled: true, apiKey: "k" });
    try {
      for (const [i, content] of ["COMPRA JÁ: leve", "**COMPRA JÁ**: leve", "Veredito: COMPRA JÁ: leve"].entries()) {
        globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }))) as unknown as typeof fetch;
        const deal = { isDeal: true, price: 93, avg: 100, discountPct: 7, zscore: 0, score: 0.28, reasons: [] };
        expect(await analyzeDeal(`Sabão ${i}`, "magalu", deal)).toBe("MEDIANO: leve");
      }
    } finally {
      globalThis.fetch = saved.fetch;
      process.env.LITELLM_ENABLED = saved.env;
      Object.assign(config.litellm, { enabled: saved.enabled, apiKey: saved.apiKey });
    }
  });
});

describe("queda pequena não vira mensagem", () => {
  class History extends BaseRepository {
    seed(externalId: string, price: number) {
      const id = new ProductRepository().upsert({ source: "magalu", externalId, title: `Detergente ${externalId}`, url: "https://x.exemplo", price, query: "t" }, "geral");
      for (let i = 1; i <= 8; i++) this.db.query("INSERT INTO price_history (product_id, price, captured_at) VALUES ($id, $p, datetime('now', $a))").run({ $id: id, $p: price, $a: `-${i * 12} hours` });
      this.db.query("INSERT INTO price_history (product_id, price, captured_at) VALUES ($id, $p, datetime('now', '-200 hours'))").run({ $id: id, $p: price * 1.01 });
    }
  }
  const mutable = config as { notifyScore: number; notifyMinDiscountPct: number };
  const run = async (id: string, price: number, min = 10) => {
    const saved = { ...mutable, notifyScore: mutable.notifyScore, notifyMinDiscountPct: mutable.notifyMinDiscountPct };
    Object.assign(mutable, { notifyScore: 0.1, notifyMinDiscountPct: min });
    try {
      new History().seed(id, 100);
      return await new DealService().evaluateAndStore({ source: "magalu", externalId: id, title: `Detergente ${id}`, url: "https://x.exemplo", price, query: "t" });
    } finally {
      Object.assign(mutable, { notifyScore: saved.notifyScore, notifyMinDiscountPct: saved.notifyMinDiscountPct });
    }
  };

  test("7% fica no painel mesmo com NOTIFY_SCORE baixo", async () => {
    const r = await run("fraca-1", 93);
    expect(r.dealId).toBeNumber();
    expect(r.candidate).toBeNull();
  });
  test("oferta fraca que ficou no painel não cala a que passa do piso depois", async () => {
    expect((await run("fraca-4", 93)).candidate).toBeNull();
    const svc = new DealService();
    const saved = config.notifyScore;
    mutable.notifyScore = 0.1;
    try {
      const r = await svc.evaluateAndStore({ source: "magalu", externalId: "fraca-4", title: "Detergente fraca-4", url: "https://x.exemplo", price: 89, query: "t" });
      expect(r.candidate).not.toBeNull();
    } finally { mutable.notifyScore = saved; }
  });
  test("12% passa, e 0 desliga o piso", async () => {
    expect((await run("fraca-2", 88)).candidate).not.toBeNull();
    expect((await run("fraca-3", 93, 0)).candidate).not.toBeNull();
  });
});
