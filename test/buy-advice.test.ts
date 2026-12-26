import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  GHOST_GAP_PCT,
  buildBuyAdvice,
  renderBuyAdvice,
  type AdviceInput,
  type AdvicePoint,
} from "../src/buyAdvice.ts";
import { parseArgs } from "../src/adviceCli.ts";

const NOW = new Date("2026-12-20T12:00:00Z");

const series = (prices: number[], startDay = 1): AdvicePoint[] =>
  prices.map((price, i) => {
    const day = Math.min(startDay + i * 5, 28);
    return { price, captured_at: `2026-12-${String(day).padStart(2, "0")} 10:00:00` };
  });

const advice = (prices: number[], over: Partial<AdviceInput> = {}) =>
  buildBuyAdvice({
    title: "Whey Protein 900g",
    source: "amazon",
    category: "suplementos",
    history: series(prices),
    now: NOW,
    windowDays: 90,
    ...over,
  });

describe("parecer de compra", () => {
  test("menor preço da janela vira COMPRAR AGORA com alvo e economia", () => {
    const a = advice([120, 130, 110, 125, 140, 115, 135, 120, 130, 90]);
    expect(a.verdict).toBe("comprar");
    expect(a.verdictLabel).toBe("COMPRAR AGORA");
    expect(a.confidence).toBe("alta");
    expect(a.readings).toBe(10);
    expect(a.min).toBe(90);
    expect(a.max).toBe(140);
    expect(a.median).toBe(125);
    expect(a.discountPct).toBe(28);
    expect(a.cheaperThanPct).toBe(100);
    expect(a.min30d).toBe(90);
    expect(a.targetPrice).toBe(90);
    expect(a.savingsVsMedian).toBe(35);
    expect(a.risks).toEqual([]);
    expect(a.reasons.join(" ")).toContain("menor preço da janela");
  });

  test("preço acima da mediana e em alta pede ESPERAR com alvo no mínimo", () => {
    const a = advice([100, 105, 95, 100, 110, 130]);
    expect(a.verdict).toBe("esperar");
    expect(a.trend).toBe("subindo");
    expect(a.discountPct).toBeLessThan(0);
    expect(a.targetPrice).toBe(95);
    expect(a.savingsVsMedian).toBe(0);
    expect(a.reasons.join(" ")).toContain("acima da mediana");
  });

  test("desconto anunciado inflado bloqueia a compra mesmo em preço baixo", () => {
    const a = advice([100, 110, 105, 100, 115, 100], { listPrice: 300 });
    expect(a.verdict).toBe("esperar");
    expect(a.advertisedDiscountPct).toBeCloseTo(66.7, 1);
    expect(a.ghostGapPct).not.toBeNull();
    expect(a.ghostGapPct!).toBeGreaterThanOrEqual(GHOST_GAP_PCT);
    expect(a.risks.join(" ")).toContain("desconto anunciado");
    expect(a.reasons.join(" ")).toContain("desconto anunciado inflado");
  });

  test("temporada ativa segura a compra quando o preço não está no mínimo", () => {
    const prices = [60, 100, 100, 100, 100, 100, 80];
    const normal = advice(prices);
    expect(normal.verdict).toBe("observar");
    const season = advice(prices, { season: { active: true, label: "BLACK FRIDAY" } });
    expect(season.verdict).toBe("esperar");
    expect(season.reasons.join(" ")).toContain("BLACK FRIDAY");
  });

  test("histórico curto gera OBSERVAR com confiança baixa e risco explícito", () => {
    const a = advice([100, 80]);
    expect(a.verdict).toBe("observar");
    expect(a.confidence).toBe("baixa");
    expect(a.targetPrice).toBe(80);
    expect(a.risks.join(" ")).toContain("histórico curto");
    expect(a.reasons.join(" ")).toContain("histórico curto");
  });

  test("flags de maquiagem entram como risco e histórico vazio falha", () => {
    const a = advice([120, 115, 120, 110, 118, 100], { flags: ["preco-maquiado", "so-preco-de"] });
    expect(a.risks).toContain("preço subiu antes de cair");
    expect(a.risks).toContain("desconto medido só contra o preço 'de'");
    expect(() =>
      buildBuyAdvice({ title: "x", source: "amazon", history: [], now: NOW }),
    ).toThrow("histórico de preços vazio");
    // Leituras inválidas são descartadas antes da análise.
    const valid = buildBuyAdvice({
      title: "x",
      source: "amazon",
      history: [{ price: 0, captured_at: "2026-12-01 00:00:00" }, ...series([100, 90])],
      now: NOW,
    });
    expect(valid.readings).toBe(2);
    expect(valid.currentPrice).toBe(90);
  });

  test("renderização traz o veredito e neutraliza caracteres de controle no título", () => {
    const a = advice([120, 130, 110, 125, 140, 115, 135, 120, 130, 90], {
      title: "Whey\u001b[31m 900g\n<script>",
      listPrice: 100,
      flags: ["preco-maquiado"],
    });
    const text = renderBuyAdvice(a);
    expect(text).toContain("PARECER DE COMPRA");
    expect(text).toContain("Whey [31m 900g <script>");
    expect(text).not.toContain("\u001b");
    expect(text).toContain("Veredito: COMPRAR AGORA");
    expect(text).toContain("R$ 90,00");
    expect(text).toContain("Tendência: caindo");
  });
});

describe("CLI de parecer de compra", () => {
  const freshDb = (name: string) => join(mkdtempSync(join(tmpdir(), `radar-advice-${name}-`)), "test.sqlite");

  test("parse valida e rejeita argumentos inválidos", () => {
    expect(parseArgs(["--days", "30", "--limit", "2", "--json", "whey", "900g"])).toEqual({
      db: null,
      days: 30,
      limit: 2,
      json: true,
      terms: ["whey", "900g"],
      help: false,
    });
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(() => parseArgs(["--days", "0"])).toThrow("--days");
    expect(() => parseArgs(["--limit", "99"])).toThrow("--limit");
    expect(() => parseArgs(["--nope"])).toThrow("opção desconhecida");
    expect(() => parseArgs(Array.from({ length: 7 }, (_, i) => `t${i}`))).toThrow("6 termos");
  });

  test("roda de ponta a ponta com texto, JSON, escape de curinga e erros", async () => {
    const path = freshDb("cli");
    process.env.DB_PATH = path;
    process.env.CLUSTER_DATABASE_URL = "";
    const { ProductRepository, PriceRepository, DealRepository } = await import("../src/repositories.ts");
    const products = new ProductRepository();
    const prices = new PriceRepository();
    const deals = new DealRepository();
    const pid = products.upsert(
      {
        source: "amazon",
        externalId: "ADV1",
        title: "Whey Protein 900g",
        url: "https://x/whey",
        price: 90,
        query: "whey",
      },
      "suplementos",
    );
    for (const price of [120, 130, 110, 125, 140, 115, 90]) prices.insert(pid, price);
    deals.insert({
      productId: pid,
      price: 90,
      listPrice: 100,
      avg: 122.5,
      discountPct: 26.5,
      zscore: -2,
      score: 0.8,
      reasons: "teste",
      flags: "",
      aiComment: null,
      notified: false,
    });

    const cwd = join(import.meta.dir, "..");
    const run = async (...args: string[]) => {
      const proc = Bun.spawn([process.execPath, "src/adviceCli.ts", ...args], {
        cwd,
        env: { ...process.env, SEASON_MODE: "off" },
        stdout: "pipe",
        stderr: "pipe",
      });
      return {
        code: await proc.exited,
        out: await new Response(proc.stdout).text(),
        err: await new Response(proc.stderr).text(),
      };
    };

    const text = await run("--db", path, "--days", "30", "whey");
    expect(text.code).toBe(0);
    expect(text.out).toContain("PARECER DE COMPRA");
    expect(text.out).toContain("Whey Protein 900g");
    expect(text.out).toContain("COMPRAR AGORA");
    expect(text.out).toContain("R$ 90,00");

    const json = await run("--db", path, "--json", "whey");
    expect(json.code).toBe(0);
    const parsed = JSON.parse(json.out);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].product.id).toBe(pid);
    expect(parsed[0].advice.verdict).toBe("comprar");
    expect(parsed[0].advice.currentPrice).toBe(90);
    expect(parsed[0].advice.windowDays).toBe(90);

    // Curinga do LIKE é literal: "%" não casa com qualquer título.
    const wildcard = await run("--db", path, "--json", "%");
    expect(wildcard.code).toBe(1);
    expect(JSON.parse(wildcard.out)).toEqual([]);

    const missing = await run("--db", path, "inexistente");
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("Nenhum produto encontrado");

    const missingJson = await run("--db", path, "--json", "inexistente");
    expect(missingJson.code).toBe(1);
    expect(JSON.parse(missingJson.out)).toEqual([]);

    const noTerm = await run("--db", path);
    expect(noTerm.code).toBe(2);
    expect(noTerm.err).toContain("informe ao menos um termo");

    const bad = await run("--days", "999", "whey");
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("--days");

    const help = await run("--help");
    expect(help.code).toBe(0);
    expect(help.out).toContain("Uso: bun src/adviceCli.ts");
  });
});
