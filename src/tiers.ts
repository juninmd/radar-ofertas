import { config } from "./config.ts";

// Faixas de desconto exibidas no dashboard e no Telegram. São a régua de
// prioridade do ciclo: 15% < 30% < 50% < 60% < 80% < 90% < bug (>90% por padrão).
export type TierId = "15" | "30" | "50" | "60" | "80" | "90" | "bug";

export interface DiscountTier {
  id: TierId;
  min: number; // desconto mínimo (inclusive), em %
  rank: number; // 1..7, cresce com o desconto
  label: string;
  emoji: string;
}

export const DISCOUNT_TIERS: readonly DiscountTier[] = [
  { id: "15", min: 15, rank: 1, label: "15%+", emoji: "🌤️" },
  { id: "30", min: 30, rank: 2, label: "30%+", emoji: "🔥" },
  { id: "50", min: 50, rank: 3, label: "50%+", emoji: "🔥🔥" },
  { id: "60", min: 60, rank: 4, label: "60%+", emoji: "🚀" },
  { id: "80", min: 80, rank: 5, label: "80%+", emoji: "💥" },
  { id: "90", min: 90, rank: 6, label: "90%+", emoji: "🚨" },
  { id: "bug", min: 90, rank: 7, label: "BUG 90%+", emoji: "🐞" },
];

export const TIER_THRESHOLDS = [15, 30, 50, 60, 80, 90] as const;

const BUG_TIER = DISCOUNT_TIERS[DISCOUNT_TIERS.length - 1]!;
const REGULAR_TIERS = DISCOUNT_TIERS.slice(0, -1);

function bugTier(threshold: number): DiscountTier {
  if (threshold === BUG_TIER.min) return BUG_TIER;
  const label = `BUG ${Number.isInteger(threshold) ? threshold : threshold.toFixed(1)}%+`;
  return { ...BUG_TIER, min: threshold, label };
}

/** Faixa do desconto; `null` abaixo de 15%. Bug é estritamente acima do limite configurado. */
export function discountTier(
  discountPct: number,
  bugThreshold: number = config.priceBugDiscountPct,
): DiscountTier | null {
  if (!Number.isFinite(discountPct)) return null;
  const limit = Number.isFinite(bugThreshold) ? Math.max(0, bugThreshold) : 90;
  if (discountPct > limit) return bugTier(limit);
  for (let i = REGULAR_TIERS.length - 1; i >= 0; i--) {
    const tier = REGULAR_TIERS[i]!;
    if (discountPct >= tier.min) return tier;
  }
  return null;
}

/** 0..7 para ordenar ofertas por faixa (0 = fora das faixas). */
export function tierRank(discountPct: number, bugThreshold: number = config.priceBugDiscountPct): number {
  return discountTier(discountPct, bugThreshold)?.rank ?? 0;
}

export interface RankedDeal {
  tierRank: number;
  priority: boolean;
  score: number;
  discountPct: number;
}

/** Ordem do orçamento de notificações: faixa > foco > score > desconto. */
export function compareRanked(a: RankedDeal, b: RankedDeal): number {
  return (
    b.tierRank - a.tierRank ||
    Number(b.priority) - Number(a.priority) ||
    b.score - a.score ||
    b.discountPct - a.discountPct
  );
}
