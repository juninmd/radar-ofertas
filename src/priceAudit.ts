// Auditoria de descontos: compara o desconto anunciado no preço "de"
// (list_price) com o desconto verificado contra o histórico de preços.
// Desconto fantasma = anúncio maior que a queda real; flags de maquiagem
// (preço subiu antes de baixar, baseline pré-evento ou só preço "de") também
// entram como suspeitas.

export const GHOST_GAP_THRESHOLD_PCT = 10;

const FLAG_REASONS: Record<string, string> = {
  "preco-maquiado": "preço subiu antes de cair",
  "preco-inflado-pre-evento": "preço inflado antes da temporada",
  "so-preco-de": "desconto só contra o preço 'de'",
};

export interface AuditDealSource {
  id: number;
  source: string;
  title: string;
  price: number;
  avg_price: number;
  discount_pct: number;
  list_price?: number | null;
  flags?: string | null;
  created_at: string;
}

export interface AuditDeal {
  id: number;
  source: string;
  title: string;
  price: number;
  avgPrice: number;
  discountPct: number;
  listPrice: number | null;
  flags: string[];
  createdAt: string;
}

export interface DealAudit extends AuditDeal {
  advertisedPct: number | null; // desconto do preço "de" p/ preço atual
  ghostPct: number | null; // anunciado - real (pontos percentuais)
  suspect: boolean;
  suspectReasons: string[];
}

export interface StoreAudit {
  source: string;
  deals: number;
  withListPrice: number;
  avgAdvertisedPct: number | null;
  avgRealPct: number;
  avgGhostPct: number | null;
  suspects: number;
  suspectRatePct: number;
}

export interface PriceAudit {
  windowDays: number;
  dealCount: number;
  storeCount: number;
  suspectCount: number;
  suspectRatePct: number;
  avgRealPct: number;
  avgAdvertisedPct: number | null;
  avgGhostPct: number | null;
  stores: StoreAudit[];
  worst: DealAudit[];
  deals: DealAudit[];
}

export interface PriceAuditOptions {
  windowDays?: number;
  ghostThresholdPct?: number;
}

const mean = (xs: number[]): number | null =>
  xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

export function toAuditDeal(d: AuditDealSource): AuditDeal {
  const listPrice =
    typeof d.list_price === "number" && Number.isFinite(d.list_price) && d.list_price > d.price
      ? d.list_price
      : null;
  return {
    id: d.id,
    source: d.source,
    title: d.title,
    price: d.price,
    avgPrice: d.avg_price,
    discountPct: d.discount_pct,
    listPrice,
    flags: (d.flags ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    createdAt: d.created_at,
  };
}

export function auditDeal(deal: AuditDeal, ghostThresholdPct = GHOST_GAP_THRESHOLD_PCT): DealAudit {
  const advertisedPct =
    deal.listPrice && deal.listPrice > deal.price && deal.price >= 0
      ? ((deal.listPrice - deal.price) / deal.listPrice) * 100
      : null;
  const ghostPct = advertisedPct === null ? null : advertisedPct - deal.discountPct;
  const suspectReasons: string[] = [];
  for (const flag of deal.flags) {
    const reason = FLAG_REASONS[flag];
    if (reason && !suspectReasons.includes(reason)) suspectReasons.push(reason);
  }
  if (ghostPct !== null && ghostPct >= ghostThresholdPct) {
    suspectReasons.push(`desconto-fantasma: +${ghostPct.toFixed(1)} p.p. vs histórico`);
  }
  return { ...deal, advertisedPct, ghostPct, suspect: suspectReasons.length > 0, suspectReasons };
}

function summarizeStore(source: string, deals: DealAudit[]): StoreAudit {
  const advertised = deals.map((d) => d.advertisedPct).filter((v): v is number => v !== null);
  const ghosts = deals.map((d) => d.ghostPct).filter((v): v is number => v !== null);
  const suspects = deals.filter((d) => d.suspect).length;
  return {
    source,
    deals: deals.length,
    withListPrice: advertised.length,
    avgAdvertisedPct: mean(advertised),
    avgRealPct: mean(deals.map((d) => d.discountPct)) ?? 0,
    avgGhostPct: mean(ghosts),
    suspects,
    suspectRatePct: deals.length ? (suspects / deals.length) * 100 : 0,
  };
}

export function buildPriceAudit(deals: AuditDeal[], opts: PriceAuditOptions = {}): PriceAudit {
  const threshold = opts.ghostThresholdPct ?? GHOST_GAP_THRESHOLD_PCT;
  const audited = deals.map((d) => auditDeal(d, threshold));
  const byStore = new Map<string, DealAudit[]>();
  for (const d of audited) {
    const list = byStore.get(d.source);
    if (list) list.push(d);
    else byStore.set(d.source, [d]);
  }
  const stores = [...byStore.entries()]
    .map(([source, list]) => summarizeStore(source, list))
    .sort(
      (a, b) =>
        b.suspectRatePct - a.suspectRatePct ||
        (b.avgGhostPct ?? -Infinity) - (a.avgGhostPct ?? -Infinity) ||
        a.source.localeCompare(b.source),
    );
  const worst = audited
    .filter((d) => d.suspect)
    .sort(
      (a, b) =>
        (b.ghostPct ?? -Infinity) - (a.ghostPct ?? -Infinity) ||
        (b.advertisedPct ?? -Infinity) - (a.advertisedPct ?? -Infinity) ||
        b.discountPct - a.discountPct ||
        a.id - b.id,
    );
  const overall = summarizeStore("", audited);
  return {
    windowDays: opts.windowDays ?? 30,
    dealCount: audited.length,
    storeCount: stores.length,
    suspectCount: overall.suspects,
    suspectRatePct: overall.suspectRatePct,
    avgRealPct: overall.avgRealPct,
    avgAdvertisedPct: overall.avgAdvertisedPct,
    avgGhostPct: overall.avgGhostPct,
    stores,
    worst,
    deals: audited,
  };
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number | null, digits = 1) => (v === null ? "—" : `${v.toFixed(digits)}%`);
const signedPp = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)} p.p.`);

export function renderPriceAudit(report: PriceAudit, opts: { top?: number } = {}): string {
  const top = opts.top ?? 5;
  const lines: string[] = [
    "RADAR DE OFERTAS · AUDITORIA DE DESCONTOS",
    `Janela: últimos ${report.windowDays} dias`,
    `Ofertas: ${report.dealCount} · Lojas: ${report.storeCount} · Suspeitas: ${report.suspectCount} (${report.suspectRatePct.toFixed(1)}%)`,
    `Desconto real médio: ${pct(report.avgRealPct)} · anunciado: ${pct(report.avgAdvertisedPct)} · fantasma: ${signedPp(report.avgGhostPct)}`,
  ];

  if (report.stores.length === 0) {
    lines.push("", "Nenhuma oferta encontrada no período.");
    return lines.join("\n");
  }

  lines.push("", "Por loja:");
  const head = ["LOJA", "OFERTAS", "ANUNCIADO", "REAL", "FANTASMA", "SUSPEITAS"];
  const rows = report.stores.map((s) => [
    s.source,
    String(s.deals),
    pct(s.avgAdvertisedPct),
    pct(s.avgRealPct),
    signedPp(s.avgGhostPct),
    `${s.suspects} (${s.suspectRatePct.toFixed(1)}%)`,
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const fmtRow = (r: string[]) =>
    r.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ").trimEnd();
  lines.push(fmtRow(head), fmtRow(widths.map((w) => "-".repeat(w))), ...rows.map(fmtRow));

  lines.push("", `Top ${top} descontos suspeitos:`);
  if (report.worst.length === 0) {
    lines.push("Nenhum desconto suspeito no período.");
  } else {
    report.worst.slice(0, top).forEach((d, i) => {
      const advertised =
        d.advertisedPct === null
          ? "sem preço 'de'"
          : `anunciado -${d.advertisedPct.toFixed(1)}% (de ${money.format(d.listPrice ?? 0)})`;
      lines.push(
        `${String(i + 1).padStart(2)}. [${d.source}] ${d.title}`,
        `    ${money.format(d.price)} · ${advertised} · real -${d.discountPct.toFixed(1)}% · fantasma ${signedPp(d.ghostPct)}`,
        `    Motivos: ${d.suspectReasons.join("; ")}`,
      );
    });
  }
  return lines.join("\n");
}
