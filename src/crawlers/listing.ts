import { selectAll, selectOne } from "css-select";
import type { Document, Element } from "domhandler";
import { textContent } from "domutils";
import { parse } from "parse5";
import { adapter as treeAdapter } from "parse5-htmlparser2-tree-adapter";
import type { ScrapedProduct } from "../types.ts";
import { cleanMlUrl, decodeEntities, parseBrl } from "./base.ts";

// Leitura das páginas de busca que o browser entrega. Fica fora do browser.ts
// para ser testada com HTML fixo, sem Chromium nem rede.

type Root = Document | Element;

const load = (html: string): Document => parse(html, { treeAdapter });
const all = (selector: string, root: Root) => selectAll(selector, root) as Element[];
const first = (selector: string, root: Root) => selectOne(selector, root) as Element | null;
const text = (selector: string, root: Root): string => {
  const el = first(selector, root);
  return el ? textContent(el).trim() : "";
};
const attr = (el: Element | null, name: string): string | undefined => el?.attribs[name];
const digits = (s: string): string => s.replace(/[^\d]/g, "");
/** "1.289" + "90" -> 1289.9; sem centavos, valor inteiro; sem a parte inteira, NaN. */
const money = (whole: string, cents: string): number => {
  if (!digits(whole)) return NaN;
  return parseBrl(digits(cents) ? `${digits(whole)},${digits(cents)}` : digits(whole));
};
const above = (listPrice: number, price: number): number | undefined =>
  Number.isFinite(listPrice) && listPrice > price ? listPrice : undefined;

export function parseMercadoLivreListing(html: string, query: string, max: number, pageUrl: string): ScrapedProduct[] {
  const out: ScrapedProduct[] = [];
  for (const [i, card] of all(".poly-card", load(html)).entries()) {
    if (out.length >= max) break;
    const title = text("a.poly-component__title", card);
    const whole = text(".poly-price__current .andes-money-amount__fraction", card);
    if (!title || !whole) continue;
    const price = money(whole, text(".poly-price__current .andes-money-amount__cents", card));
    if (!Number.isFinite(price) || price <= 0) continue;

    // preço "de" (riscado): andes-money-amount--previous
    const previous = money(
      text(".andes-money-amount--previous .andes-money-amount__fraction", card),
      text(".andes-money-amount--previous .andes-money-amount__cents", card),
    );
    const img = first("img", card);
    const url = cleanMlUrl(attr(first("a.poly-component__title", card), "href"), pageUrl);
    const id = url.match(/MLB-?(\d+)/);
    out.push({
      source: "mercadolivre",
      externalId: id ? `MLB${id[1]}` : `ml-${query}-${i}`,
      title: decodeEntities(title),
      url,
      image: attr(img, "src") || attr(img, "data-src"),
      price,
      listPrice: above(previous, price),
      query,
      imageSource: "real",
    });
  }
  return out;
}

const AMAZON_TITLES = [
  "h2 a span",
  "a.a-link-normal.a-text-normal",
  ".a-size-base-plus",
  ".a-size-medium",
  "h2",
];

export function parseAmazonListing(html: string, query: string, max: number): ScrapedProduct[] {
  const out: ScrapedProduct[] = [];
  const seen = new Set<string>();
  for (const card of all("[data-asin]", load(html))) {
    if (out.length >= max) break;
    const asin = attr(card, "data-asin");
    if (!asin || asin.length < 5 || seen.has(asin)) continue;

    let title = "";
    for (const selector of AMAZON_TITLES) {
      title = text(selector, card);
      if (title) break;
    }
    const whole = text(".a-price-whole", card);
    if (!title || !whole) continue;
    const price = money(whole, text(".a-price-fraction", card));
    if (!Number.isFinite(price) || price <= 0) continue;

    seen.add(asin);
    out.push({
      source: "amazon",
      externalId: asin,
      title: decodeEntities(title),
      // URL canônica pelo ASIN: evita a querystring gigante de tracking
      url: `https://www.amazon.com.br/dp/${asin}`,
      image: attr(first("img.s-image", card), "src"),
      price,
      // preço "de" (riscado): a-price.a-text-price > .a-offscreen
      listPrice: above(parseBrl(text(".a-price.a-text-price .a-offscreen", card)), price),
      query,
      imageSource: "real",
    });
  }
  return out;
}
