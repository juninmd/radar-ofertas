// Comparador de lojas: agrupa as ofertas atuais do mesmo produto entre lojas
// e mostra qual está mais barata, a diferença em R$ e a porcentagem de economia.
// Regras determinísticas, sem rede ou IA; reusa a tokenização do market.ts.

import { productTokens } from "./market.ts";

export interface StoreOffer {
  productId: number;
  source: string;
  title: string;
  url: string;
  category: string;
  price: number;
  capturedAt?: string | null;
}

export type StoreQuote = StoreOffer;

export interface StoreComparisonItem {
  title: string;
  category: string;
  stores: StoreQuote[];
  best: StoreQuote;
  worst: StoreQuote;
  storeCount: number;
  spread: number;
  spreadPct: number;
  samePrice: boolean;
  savings: number;
}

export interface StoreComparisonReport {
  windowDays: number;
  offers: number;
  groups: number;
  multiStoreGroups: number;
  maxSavings: number;
  items: StoreComparisonItem[];
}

const MATCH = 0.75;
const MIN_SHARED = 3;
const PRICE_RATIO = 2;

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function sanitizeText(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

const numericTokens = (tokens: Set<string>): string[] =>
  [...tokens].filter((t) => /\d/.test(t)).sort();

interface Indexed {
  offer: StoreOffer;
  tokens: Set<string>;
  numbers: string[];
  order: number;
}

function matchScore(a: Indexed, b: Indexed): number {
  if (a.offer.price <= 0 || b.offer.price <= 0) return 0;
  const hi = Math.max(a.offer.price, b.offer.price);
  const lo = Math.min(a.offer.price, b.offer.price);
  if (hi > lo * PRICE_RATIO) return 0;
  // Números de modelo/capacidade precisam ser os mesmos: 55 ≠ 65, 1tb ≠ 2tb.
  if (a.numbers.length !== b.numbers.length) return 0;
  for (let i = 0; i < a.numbers.length; i++) if (a.numbers[i] !== b.numbers[i]) return 0;
  let shared = 0;
  for (const t of a.tokens) if (b.tokens.has(t)) shared++;
  if (shared < MIN_SHARED) return 0;
  const score = shared / Math.min(a.tokens.size, b.tokens.size);
  return score >= MATCH ? score : 0;
}

function compatible(a: Indexed, b: Indexed): boolean {
  return matchScore(a, b) > 0;
}

function validOffer(o: StoreOffer): boolean {
  return (
    Number.isFinite(o.price) &&
    o.price > 0 &&
    typeof o.title === "string" &&
    o.title.trim().length > 0 &&
    typeof o.source === "string" &&
    o.source.trim().length > 0
  );
}

function summarizeGroup(members: Indexed[]): StoreComparisonItem {
  const byStore = new Map<string, StoreOffer>();
  for (const m of members) {
    const cur = byStore.get(m.offer.source);
    if (!cur || m.offer.price < cur.price || (m.offer.price === cur.price && m.offer.productId < cur.productId)) {
      byStore.set(m.offer.source, m.offer);
    }
  }
  const stores = [...byStore.values()]
    .map((o) => ({ ...o, title: sanitizeText(o.title), source: sanitizeText(o.source) }))
    .sort((a, b) => a.price - b.price || a.source.localeCompare(b.source) || a.productId - b.productId);
  const best = stores[0]!;
  const worst = stores[stores.length - 1]!;
  const spread = round2(worst.price - best.price);
  const spreadPct = worst.price > 0 ? round1((spread / worst.price) * 100) : 0;
  const storeCount = stores.length;
  return {
    title: sanitizeText(best.title),
    category: sanitizeText(best.category),
    stores,
    best,
    worst,
    storeCount,
    spread,
    spreadPct,
    samePrice: spread < 0.01,
    savings: storeCount > 1 ? spread : 0,
  };
}

export function buildStoreComparison(
  offers: StoreOffer[],
  opts: { windowDays?: number } = {},
): StoreComparisonReport {
  const indexed: Indexed[] = offers
    .filter(validOffer)
    .map((offer, i) => {
      const tokens = productTokens(offer.title);
      return { offer, tokens, numbers: numericTokens(tokens), order: i };
    })
    .sort((a, b) => a.offer.productId - b.offer.productId || a.order - b.order);

  const groups: Indexed[][] = [];
  for (const item of indexed) {
    let target: Indexed[] | null = null;
    let targetScore = 0;
    for (const group of groups) {
      if (!group.every((member) => compatible(item, member))) continue;
      const score = Math.max(...group.map((member) => matchScore(item, member)));
      if (score > targetScore) {
        targetScore = score;
        target = group;
      }
    }
    if (target) target.push(item);
    else groups.push([item]);
  }

  const items = groups
    .map(summarizeGroup)
    .sort(
      (a, b) =>
        Number(b.storeCount > 1) - Number(a.storeCount > 1) ||
        b.savings - a.savings ||
        b.storeCount - a.storeCount ||
        a.best.price - b.best.price ||
        a.title.localeCompare(b.title),
    );

  const multi = items.filter((i) => i.storeCount > 1);
  return {
    windowDays: opts.windowDays ?? 30,
    offers: indexed.length,
    groups: items.length,
    multiStoreGroups: multi.length,
    maxSavings: multi.reduce((max, i) => Math.max(max, i.savings), 0),
    items,
  };
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function diffLabel(item: StoreComparisonItem, quote: StoreQuote): string {
  if (quote.price <= item.best.price + 0.005) return "mais barato";
  const diff = quote.price - item.best.price;
  const pct = item.best.price > 0 ? (diff / item.best.price) * 100 : 0;
  return `+${money.format(diff)} (+${pct.toFixed(1)}%)`;
}

export function renderStoreComparison(report: StoreComparisonReport, opts: { limit?: number } = {}): string {
  const limit = Math.max(1, opts.limit ?? 5);
  const lines: string[] = [
    "COMPARADOR DE LOJAS · RADAR DE OFERTAS",
    `Janela: últimos ${report.windowDays} dias · Ofertas: ${report.offers} · Grupos: ${report.groups} · Comparáveis: ${report.multiStoreGroups}`,
  ];

  if (report.items.length === 0) {
    lines.push("", "Nenhuma oferta encontrada no período.");
    return lines.join("\n");
  }

  if (report.multiStoreGroups > 0) {
    lines.push(`Maior economia entre lojas: ${money.format(report.maxSavings)}`);
  } else {
    lines.push("Nenhum produto foi encontrado em mais de uma loja no período.");
  }

  const shown = report.items.slice(0, limit);
  shown.forEach((item, idx) => {
    lines.push("", `${idx + 1}. ${item.title}`);
    if (item.storeCount === 1) {
      lines.push(`   Só 1 loja monitorada: ${item.best.source} a ${money.format(item.best.price)}`);
    } else if (item.samePrice) {
      lines.push(`   Mesmo preço em ${item.storeCount} lojas: ${money.format(item.best.price)}`);
    } else {
      const head = ["LOJA", "PREÇO", "DIFERENÇA"];
      const rows = item.stores.map((q) => [q.source, money.format(q.price), diffLabel(item, q)]);
      const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
      const fmtRow = (r: string[]) =>
        r.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ").trimEnd();
      lines.push(
        `   ${fmtRow(head)}`,
        `   ${fmtRow(widths.map((w) => "-".repeat(w)))}`,
        ...rows.map((r) => `   ${fmtRow(r)}`),
      );
      lines.push(
        `   Melhor: ${item.best.source} · economize ${money.format(item.savings)} (${item.spreadPct.toFixed(1)}%) vs ${item.worst.source}`,
      );
    }
    const url = sanitizeText(item.best.url);
    if (/^https?:\/\//i.test(url)) lines.push(`   ${url}`);
  });

  if (report.items.length > shown.length) {
    lines.push("", `… e mais ${report.items.length - shown.length} grupo(s) (use --limit para ver).`);
  }
  return lines.join("\n");
}
