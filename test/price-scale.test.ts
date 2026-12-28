import { beforeEach, describe, expect, test } from "bun:test";
import { parseAmazonProducts } from "../src/crawlers/sites.ts";
import { DealRepository, PriceRepository, ProductRepository, BaseRepository } from "../src/repositories.ts";
import { DealService } from "../src/services.ts";

process.env.TELEGRAM_ENABLED = "false";
process.env.LITELLM_ENABLED = "false";

const card = (price: string) =>
  `<div data-asin="B0CPYDJLH2"><h2><a href="/dp/B0CPYDJLH2"><span>Óleo 10 em 1 Absolut Repair 90ml</span></a></h2>${price}</div>`;
const read = (price: string) => parseAmazonProducts(card(price), "oleo", 5)[0]?.price;

describe("preço da Amazon não sai 100x maior", () => {
  test("atributo em formato US mantém os centavos", () => {
    expect(read(`<span data-a-price="83.90"></span>`)).toBe(83.9);
    expect(read(`<script>{"price":"92.70"}</script>`)).toBe(92.7);
    expect(read(`<script>{"price":49.00}</script>`)).toBe(49);
  });
  test("separador decimal num span próprio não derruba a leitura principal", () => {
    expect(read(`<span class="a-price-whole">1.289<span class="a-price-decimal">,</span></span><span class="a-price-fraction">90</span>`)).toBe(1289.9);
  });
  test("inteiro e milhar com vírgula continuam", () => {
    expect(read(`<span data-a-price="1299"></span>`)).toBe(1299);
    expect(read(`<script>{"price":"1.299,50"}</script>`)).toBe(1299.5);
  });
});

class History extends BaseRepository {
  seed(source: string, externalId: string, prices: number[]) {
    const id = new ProductRepository().upsert({ source, externalId, title: `Óleo capilar ${externalId}`, url: "https://loja.exemplo/p", price: 1, query: "t" }, "geral");
    prices.forEach((price, i) =>
      this.db.query("INSERT INTO price_history (product_id, price, captured_at) VALUES ($id, $p, datetime('now', $age))").run({ $id: id, $p: price, $age: `-${(prices.length - i) * 12} hours` }),
    );
    return id;
  }
  rows(id: number) {
    return this.db.query("SELECT price, raw_price FROM price_history WHERE product_id = $id ORDER BY captured_at, id").all({ $id: id }) as { price: number; raw_price: number | null }[];
  }
}

describe("histórico já gravado com preço 100x maior", () => {
  const history = new History();
  let n = 0;
  let asin = "";
  beforeEach(() => { asin = `ESCALA${n++}`; });
  const evaluate = (source: string, price: number) =>
    new DealService().evaluateAndStore({ source, externalId: asin, title: `Óleo capilar ${asin}`, url: "https://loja.exemplo/p", price, query: "t" });

  test("a referência volta à escala certa e o -99% falso some", async () => {
    const id = history.seed("amazon", asin, [8390, 9270, 53.99, 8390, 8390, 9270]);
    const { dealId } = await evaluate("amazon", 69.9);
    const deal = new DealRepository().getById(dealId!)!;
    expect(deal.avg_price).toBe(83.9);
    expect(deal.discount_pct).toBeLessThan(20);
    expect(deal.max_price).toBe(92.7);
    expect(history.rows(id).map((r) => r.raw_price)).toEqual([8390, 9270, null, 8390, 8390, 9270, 69.9]);
  });

  test("erro de preço de verdade continua detectado", async () => {
    history.seed("amazon", asin, [3999.9, 3999.9, 3999.9, 3999.9]);
    const { dealId } = await evaluate("amazon", 100);
    expect(new DealRepository().getById(dealId!)!.discount_pct).toBeGreaterThan(90);
  });

  test("leitura nova nunca é reescrita, mesmo com a assinatura", () => {
    const id = history.seed("amazon", asin, []);
    const repo = new PriceRepository();
    for (let i = 0; i < 3; i++) repo.insert(id, 3999);
    expect(repo.repairScale(id, 39.99)).toBe(0);
    expect(history.rows(id).map((r) => r.price)).toEqual([3999, 3999, 3999]);
  });

  test("oferta já gravada sobre a referência errada sai do topo e não vira 'caiu mais'", async () => {
    const id = history.seed("amazon", asin, [8390, 8390, 8390]);
    const deals = new DealRepository();
    const old = deals.insert({ productId: id, price: 8000, avg: 9270, discountPct: 99, zscore: 0, score: 1, reasons: "", aiComment: null, notified: true });
    const { dealId } = await evaluate("amazon", 69.9);
    expect(deals.getById(old)).toMatchObject({ score: 0, price: 80, avg_price: 92.7 });
    expect(deals.getById(old)!.discount_pct).toBeCloseTo(13.7, 1);
    expect(deals.getById(dealId!)!.reasons).not.toContain("-99");
  });

  test("queda dentro da mesma escala e outras lojas não são tocadas", () => {
    const repo = new PriceRepository();
    expect(repo.repairScale(history.seed("amazon", asin, [4000, 4000, 3500]), 2000)).toBe(0);
    const other = history.seed("magalu", asin, [8390, 8390, 8390, 8390]);
    return evaluate("magalu", 83.9).then(() => expect(history.rows(other)[0]!.price).toBe(8390));
  });
});
