// Parecer de compra: decide se vale comprar agora, esperar ou observar uma
// oferta a partir do histórico de preços, sem depender de IA ou rede.

export interface AdvicePoint {
  price: number;
  captured_at: string;
}

export interface AdviceInput {
  title: string;
  source: string;
  category?: string;
  /** Série cronológica, incluindo a leitura atual como último ponto. */
  history: AdvicePoint[];
  listPrice?: number | null;
  flags?: string[];
  season?: { active: boolean; label: string } | null;
  now?: Date;
  windowDays?: number;
}

export type AdviceVerdict = "comprar" | "esperar" | "observar";
export type AdviceConfidence = "alta" | "media" | "baixa";
export type AdviceTrend = "caindo" | "subindo" | "estavel";

export interface BuyAdvice {
  title: string;
  source: string;
  category: string;
  currentPrice: number;
  readings: number;
  windowDays: number | null;
  median: number;
  min: number;
  max: number;
  min30d: number | null;
  cheaperThanPct: number;
  discountPct: number;
  trendPct: number;
  trend: AdviceTrend;
  advertisedDiscountPct: number | null;
  ghostGapPct: number | null;
  verdict: AdviceVerdict;
  verdictLabel: string;
  confidence: AdviceConfidence;
  targetPrice: number;
  savingsVsMedian: number;
  risks: string[];
  reasons: string[];
}

export const GHOST_GAP_PCT = 10;
const DAY_MS = 86_400_000;

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

const VERDICT_LABEL: Record<AdviceVerdict, string> = {
  comprar: "COMPRAR AGORA",
  esperar: "ESPERAR",
  observar: "OBSERVAR",
};

const CONFIDENCE_LABEL: Record<AdviceConfidence, string> = {
  alta: "alta",
  media: "média",
  baixa: "baixa",
};

const FLAG_RISKS: Record<string, string> = {
  "preco-maquiado": "preço subiu antes de cair",
  "preco-inflado-pre-evento": "preço inflado antes da temporada",
  "so-preco-de": "desconto medido só contra o preço 'de'",
};

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  if (s.length === 0) return 0;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function parseTs(raw: string): number {
  if (!raw) return NaN;
  const iso = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  return Date.parse(iso);
}

function trendOf(points: AdvicePoint[]): { pct: number; trend: AdviceTrend } {
  if (points.length < 4) return { pct: 0, trend: "estavel" };
  const prices = points.map((p) => p.price);
  const half = Math.floor(prices.length / 2);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const older = mean(prices.slice(0, half));
  const recent = mean(prices.slice(half));
  if (older <= 0) return { pct: 0, trend: "estavel" };
  const pct = round1(((recent - older) / older) * 100);
  if (pct <= -2) return { pct, trend: "caindo" };
  if (pct >= 2) return { pct, trend: "subindo" };
  return { pct, trend: "estavel" };
}

export function buildBuyAdvice(input: AdviceInput): BuyAdvice {
  const history = input.history.filter((p) => Number.isFinite(p.price) && p.price > 0);
  if (history.length === 0) throw new Error("histórico de preços vazio");
  const current = history[history.length - 1]!.price;
  // A leitura atual não puxa a própria referência (mesma regra da detecção).
  const baseline = history.length > 1 ? history.slice(0, -1) : history;
  const basePrices = baseline.map((p) => p.price);
  const med = median(basePrices);
  const allPrices = history.map((p) => p.price);
  const min = Math.min(...allPrices);
  const max = Math.max(...allPrices);
  const cheaperThanPct = round1((basePrices.filter((p) => p > current).length / basePrices.length) * 100);
  const discountPct = med > 0 ? round1(((med - current) / med) * 100) : 0;
  const { pct: trendPct, trend } = trendOf(history);

  const nowMs = (input.now ?? new Date()).getTime();
  const last30 = history.filter((p) => {
    const t = parseTs(p.captured_at);
    return Number.isFinite(t) && t >= nowMs - 30 * DAY_MS;
  });
  const min30d = last30.length ? Math.min(...last30.map((p) => p.price)) : null;

  const listPrice =
    typeof input.listPrice === "number" && Number.isFinite(input.listPrice) && input.listPrice > current
      ? input.listPrice
      : null;
  const advertisedDiscountPct = listPrice === null ? null : round1(((listPrice - current) / listPrice) * 100);
  const ghostGapPct =
    advertisedDiscountPct === null ? null : round1(advertisedDiscountPct - Math.max(discountPct, 0));

  const flags = input.flags ?? [];
  const risks: string[] = [];
  if (history.length < 5) risks.push(`histórico curto: ${history.length} leitura(s)`);
  if (ghostGapPct !== null && ghostGapPct >= GHOST_GAP_PCT) {
    risks.push(
      `desconto anunciado ${advertisedDiscountPct!.toFixed(1)}% é ${ghostGapPct.toFixed(1)} p.p. maior que a queda real vs mediana`,
    );
  }
  for (const flag of flags) {
    const risk = FLAG_RISKS[flag];
    if (risk && !risks.includes(risk)) risks.push(risk);
  }

  const readings = history.length;
  const enoughHistory = readings >= 4 && baseline.length >= 3;
  const recordLow = current <= min * 1.01;
  const deepDiscount = discountPct >= 20 && cheaperThanPct >= 85;
  const ghostRisk = ghostGapPct !== null && ghostGapPct >= GHOST_GAP_PCT;
  const seasonWait = !!input.season?.active && current > min * 1.03;
  const rising = trend === "subindo";

  const reasons: string[] = [];
  let verdict: AdviceVerdict;
  if (!enoughHistory) {
    verdict = "observar";
    reasons.push(`histórico curto (${readings} leitura(s)): colete mais pontos antes de decidir`);
  } else if (ghostRisk) {
    verdict = "esperar";
    reasons.push("desconto anunciado inflado frente à queda real do histórico");
  } else if ((recordLow || deepDiscount) && (!rising || recordLow)) {
    verdict = "comprar";
    if (recordLow) reasons.push("menor preço da janela analisada");
    if (deepDiscount) {
      reasons.push(`desconto de ${discountPct.toFixed(1)}% vs mediana e mais barato que ${cheaperThanPct.toFixed(0)}% do histórico`);
    }
  } else if (current > med || seasonWait || (rising && discountPct < 15)) {
    verdict = "esperar";
    if (current > med) reasons.push(`preço ${((current / med - 1) * 100).toFixed(1)}% acima da mediana histórica`);
    if (seasonWait) reasons.push(`temporada ${input.season!.label || "ativa"} pede paciência: preço acima do mínimo da janela`);
    if (rising && discountPct < 15) reasons.push("tendência de alta sem desconto relevante");
  } else {
    verdict = "observar";
    reasons.push("preço intermediário: nem no fundo da janela nem acima da mediana");
  }

  const targetPrice = verdict === "comprar" ? round2(current) : round2(min);
  const confidence: AdviceConfidence = readings >= 10 ? "alta" : readings >= 5 ? "media" : "baixa";

  return {
    title: input.title,
    source: input.source,
    category: input.category ?? "geral",
    currentPrice: round2(current),
    readings,
    windowDays: input.windowDays ?? null,
    median: round2(med),
    min: round2(min),
    max: round2(max),
    min30d: min30d === null ? null : round2(min30d),
    cheaperThanPct,
    discountPct,
    trendPct,
    trend,
    advertisedDiscountPct,
    ghostGapPct,
    verdict,
    verdictLabel: VERDICT_LABEL[verdict],
    confidence,
    targetPrice,
    savingsVsMedian: round2(Math.max(med - current, 0)),
    risks,
    reasons,
  };
}

const brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const brl = (n: number): string => brlFmt.format(n).replace(/\u00a0/g, " ");

// Títulos vêm de páginas de terceiros: remove controles antes de imprimir no terminal.
const clean = (s: string, max = 100): string => {
  const flat = s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export function renderBuyAdvice(a: BuyAdvice): string {
  const lines = [
    `PARECER DE COMPRA · ${clean(a.title)}`,
    `Loja: ${clean(a.source, 30)} · Categoria: ${clean(a.category, 30)} · Preço atual: ${brl(a.currentPrice)}`,
    `Histórico${a.windowDays ? ` (${a.windowDays} dias)` : ""}: ${a.readings} leituras · mediana ${brl(a.median)} · ` +
      `mínimo ${brl(a.min)} · máximo ${brl(a.max)} · mín. 30d ${a.min30d === null ? "—" : brl(a.min30d)}`,
    `Posição: mais barato que ${a.cheaperThanPct.toFixed(1)}% do histórico · desconto vs mediana ` +
      `${a.discountPct >= 0 ? "-" : "+"}${Math.abs(a.discountPct).toFixed(1)}%`,
    `Tendência: ${a.trend} (${a.trendPct >= 0 ? "+" : ""}${a.trendPct.toFixed(1)}%) · confiança: ${CONFIDENCE_LABEL[a.confidence]}`,
  ];
  if (a.advertisedDiscountPct !== null) {
    const gap = a.ghostGapPct ?? 0;
    const gapText =
      gap >= GHOST_GAP_PCT
        ? `diferença fantasma +${gap.toFixed(1)} p.p.`
        : gap > 0
          ? `alinhado ao histórico (+${gap.toFixed(1)} p.p.)`
          : "abaixo da queda real";
    lines.push(`Anúncio: desconto anunciado ${a.advertisedDiscountPct.toFixed(1)}% · ${gapText}`);
  }
  if (a.risks.length) lines.push(`Riscos: ${a.risks.map((r) => clean(r, 120)).join("; ")}`);
  lines.push(`Veredito: ${a.verdictLabel}`);
  lines.push(`Alvo: ${brl(a.targetPrice)} · economia estimada vs mediana: ${brl(a.savingsVsMedian)}`);
  if (a.reasons.length) lines.push(`Motivos: ${a.reasons.map((r) => clean(r, 140)).join("; ")}`);
  return lines.join("\n");
}
