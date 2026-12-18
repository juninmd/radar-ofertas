import { describe, expect, test } from "bun:test";
import { compareRanked, discountTier, tierRank, type RankedDeal } from "../src/tiers.ts";

describe("faixas de desconto", () => {
  test("cada limite entra na faixa certa", () => {
    expect(discountTier(14.9)).toBeNull();
    expect(discountTier(15)?.id).toBe("15");
    expect(discountTier(29.9)?.id).toBe("15");
    expect(discountTier(30)?.id).toBe("30");
    expect(discountTier(49.9)?.id).toBe("30");
    expect(discountTier(50)?.id).toBe("50");
    expect(discountTier(59.9)?.id).toBe("50");
    expect(discountTier(60)?.id).toBe("60");
    expect(discountTier(79.9)?.id).toBe("60");
    expect(discountTier(80)?.id).toBe("80");
    expect(discountTier(89.9)?.id).toBe("80");
    expect(discountTier(90)?.id).toBe("90");
  });

  test("bug é estritamente acima de 90%", () => {
    expect(discountTier(90)?.id).toBe("90");
    expect(discountTier(90.01)?.id).toBe("bug");
    expect(discountTier(95)?.id).toBe("bug");
    expect(discountTier(Number.NaN)).toBeNull();
  });

  test("limite de bug configurável move a faixa e o rank", () => {
    expect(discountTier(85, 85)?.id).toBe("80");
    expect(discountTier(85.01, 85)?.id).toBe("bug");
    expect(discountTier(85.01, 85)?.label).toBe("BUG 85%+");
    expect(tierRank(91, 95)).toBe(6);
    expect(tierRank(96, 95)).toBe(7);
  });

  test("rank cresce com a faixa", () => {
    expect(tierRank(10)).toBe(0);
    expect(tierRank(15)).toBe(1);
    expect(tierRank(50)).toBe(3);
    expect(tierRank(90)).toBe(6);
    expect(tierRank(99)).toBe(7);
  });
});

describe("ordem do ranking", () => {
  const deal = (tier: number, priority: boolean, score: number, discountPct: number): RankedDeal => ({
    tierRank: tier,
    priority,
    score,
    discountPct,
  });

  test("faixa maior vence foco e score", () => {
    const bug = deal(7, false, 0.5, 95);
    const foco = deal(3, true, 0.99, 55);
    expect([bug, foco].sort(compareRanked)[0]).toBe(bug);
  });

  test("mesma faixa: Magalu/suplementos/mercado desempatam", () => {
    const magalu = deal(3, true, 0.6, 55);
    const outra = deal(3, false, 0.8, 58);
    expect([outra, magalu].sort(compareRanked)[0]).toBe(magalu);
  });

  test("mesma faixa e foco: score decide", () => {
    const alto = deal(4, true, 0.9, 65);
    const baixo = deal(4, true, 0.5, 70);
    expect([baixo, alto].sort(compareRanked)[0]).toBe(alto);
  });
});
