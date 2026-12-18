import type { MarketRef, ScrapedProduct } from "./types.ts";

// Comparação entre lojas no MESMO ciclo: "oferta" que outra loja vende mais
// barato não é oferta. Casamento por tokens do título incluindo números de
// modelo/capacidade ("980", "1tb", "55"), que é o que distingue produtos.
const STOP = new Set([
  "com", "para", "the", "and", "de", "da", "do", "em", "kit", "novo", "original", "oferta",
  "promocao", "envio", "imediato", "frete", "gratis", "preto", "branco", "cor", "unidade",
]);

export function productTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/(\d+)\s+(gb|tb|mb|w|hz|kg|g|ml|l|pol)\b/g, "$1$2") // "1 tb" -> "1tb"
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w)),
  );
}

export function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  // números precisam bater: "ssd 1tb" ≠ "ssd 2tb"
  const numsA = [...a].filter((t) => /\d/.test(t));
  const numsB = new Set([...b].filter((t) => /\d/.test(t)));
  if (numsA.length && numsB.size && !numsA.some((n) => numsB.has(n))) return 0;
  // títulos de loja variam muito de tamanho: coeficiente de sobreposição,
  // exigindo um mínimo absoluto de termos em comum
  if (inter < 3) return 0;
  return inter / Math.min(a.size, b.size);
}

const MATCH = 0.75;

export function buildMarket(products: ScrapedProduct[]): (p: ScrapedProduct) => MarketRef | null {
  const toks = products.map((p) => productTokens(p.title));
  const info = products.map((p, i) => ({
    product: p,
    tokens: toks[i]!,
    size: toks[i]!.size,
    nums: [...toks[i]!].filter((t) => /\d/.test(t)),
  }));

  // Índice invertido token -> produtos: evita comparar todos os pares (n²) a
  // cada ciclo. Um produto só pode casar se compartilhar >= 3 tokens.
  const postings = new Map<string, number[]>();
  for (let i = 0; i < info.length; i++) {
    for (const t of info[i]!.tokens) {
      const list = postings.get(t);
      if (list) list.push(i);
      else postings.set(t, [i]);
    }
  }

  const overlap = new Map<number, number>();
  const results = new Map<ScrapedProduct, MarketRef | null>();
  const byProduct = new Map(products.map((p, i) => [p, info[i]!]));

  return (p) => {
    if (results.has(p)) return results.get(p)!;
    let mine = byProduct.get(p);
    if (!mine) {
      const tokens = productTokens(p.title);
      mine = {
        product: p,
        tokens,
        size: tokens.size,
        nums: [...tokens].filter((t) => /\d/.test(t)),
      };
    }
    overlap.clear();
    for (const t of mine.tokens) {
      const list = postings.get(t);
      if (!list) continue;
      for (const j of list) {
        if (products[j] === p) continue;
        overlap.set(j, (overlap.get(j) ?? 0) + 1);
      }
    }

    let minOther = Infinity;
    let source = "";
    const stores = new Set([p.source]);
    for (const [j, inter] of overlap) {
      const o = info[j]!;
      if (o.product.source === p.source) continue;
      if (inter < 3) continue;
      if (inter / Math.min(mine.size, o.size) < MATCH) continue;
      // números precisam bater: "ssd 1tb" ≠ "ssd 2tb"
      if (
        mine.nums.length &&
        o.nums.length &&
        !mine.nums.some((n) => o.nums.includes(n))
      )
        continue;
      // faixa de preço plausível p/ o mesmo item (evita casar acessório com produto)
      if (o.product.price < p.price * 0.5 || o.product.price > p.price * 2) continue;
      stores.add(o.product.source);
      if (o.product.price < minOther) {
        minOther = o.product.price;
        source = o.product.source;
      }
    }
    const ref = Number.isFinite(minOther) ? { minOther, source, stores: stores.size } : null;
    results.set(p, ref);
    return ref;
  };
}
