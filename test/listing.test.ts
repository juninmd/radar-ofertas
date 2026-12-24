import { describe, expect, test } from "bun:test";
import { parseAmazonListing, parseMercadoLivreListing } from "../src/crawlers/listing.ts";

const PAGE = "https://lista.mercadolivre.com.br/creatina";

const mlCard = (o: { title?: string; href?: string; now?: string; before?: string; img?: string }) => `
  <li class="ui-search-layout__item"><div class="andes-card poly-card poly-card--grid">
    <div class="poly-card__portada">${o.img ?? '<img class="poly-component__picture" src="https://http2.mlstatic.com/a.webp">'}</div>
    <div class="poly-card__content">
      <h3><a class="poly-component__title" href="${o.href ?? "https://www.mercadolivre.com.br/creatina-300g/p/MLB19512345?searchVariation=1#polycard"}">${o.title ?? "Creatina Monohidratada 300g"}</a></h3>
      <div class="poly-component__price">${o.before ?? ""}<div class="poly-price__current">${o.now ?? amount("59", "90")}</div></div>
    </div>
  </div></li>`;
const amount = (whole: string, cents = "", extra = "") =>
  `<span class="andes-money-amount ${extra}"><span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">${whole}</span>${
    cents ? `<span>,</span><span class="andes-money-amount__cents">${cents}</span>` : ""
  }</span>`;
const previous = (whole: string, cents = "") => amount(whole, cents, "andes-money-amount--previous");
const page = (body: string) => `<!doctype html><html><head><title>x</title></head><body><ol>${body}</ol></body></html>`;

describe("parseMercadoLivreListing", () => {
  test("lê título, preço, preço riscado, foto e permalink sem tracking", () => {
    const [p] = parseMercadoLivreListing(page(mlCard({ before: previous("1.299", "50"), now: amount("1.089", "90") })), "creatina", 8, PAGE);
    expect(p).toEqual({
      source: "mercadolivre",
      externalId: "MLB19512345",
      title: "Creatina Monohidratada 300g",
      url: "https://www.mercadolivre.com.br/creatina-300g/p/MLB19512345",
      image: "https://http2.mlstatic.com/a.webp",
      price: 1089.9,
      listPrice: 1299.5,
      query: "creatina",
      imageSource: "real",
    });
  });

  test("preço sem centavos, foto lazy e anúncio patrocinado", () => {
    const [p] = parseMercadoLivreListing(
      page(mlCard({
        now: amount("2.049"),
        img: '<img data-src="https://http2.mlstatic.com/lazy.webp">',
        href: "https://click1.mercadolivre.com.br/mclics/clicks/external/MLB/count?a=1&amp;item_id=x&amp;wid=MLB4455667788",
      })),
      "tv", 8, PAGE);
    expect(p).toMatchObject({ price: 2049, image: "https://http2.mlstatic.com/lazy.webp", externalId: "MLB4455667788", url: "https://produto.mercadolivre.com.br/MLB-4455667788" });
    expect(p!.listPrice).toBeUndefined();
  });

  test("ignora card sem preço ou sem título e respeita o limite", () => {
    const html = page(
      mlCard({ now: "" }) + mlCard({ title: " " }) +
        mlCard({ href: "https://www.mercadolivre.com.br/a/p/MLB1111111" }) +
        mlCard({ href: "https://www.mercadolivre.com.br/b/p/MLB2222222" }) +
        mlCard({ href: "https://www.mercadolivre.com.br/c/p/MLB3333333" }),
    );
    expect(parseMercadoLivreListing(html, "q", 2, PAGE).map((p) => p.externalId)).toEqual(["MLB1111111", "MLB2222222"]);
  });

  test("preço riscado menor que o atual ou só com centavos não vira preço de referência", () => {
    const semInteiro = '<s class="andes-money-amount--previous"><span class="andes-money-amount__cents">90</span></s>';
    const html = page(mlCard({ before: previous("40") }) + mlCard({ before: semInteiro }));
    expect(parseMercadoLivreListing(html, "q", 8, PAGE).map((p) => p.listPrice)).toEqual([undefined, undefined]);
  });

  test("HTML quebrado não derruba a leitura", () => {
    expect(parseMercadoLivreListing("<div class='poly-card'><a class='poly-component__title'>Sem fim", "q", 8, PAGE)).toEqual([]);
    expect(parseMercadoLivreListing("", "q", 8, PAGE)).toEqual([]);
  });
});

const amazonCard = (asin: string, title: string, o: { whole?: string; fraction?: string; list?: string } = {}) => `
  <div data-asin="${asin}" data-component-type="s-search-result">
    <img class="s-image" src="https://m.media-amazon.com/images/I/${asin}.jpg">
    ${title}
    <span class="a-price"><span class="a-offscreen">R$ x</span><span aria-hidden="true"><span class="a-price-whole">${o.whole ?? "349"}<span class="a-price-decimal">,</span></span><span class="a-price-fraction">${o.fraction ?? "90"}</span></span></span>
    ${o.list ? `<span class="a-price a-text-price"><span class="a-offscreen">${o.list}</span></span>` : ""}
  </div>`;

describe("parseAmazonListing", () => {
  test("lê ASIN, título, preço e preço de lista", () => {
    const html = page(amazonCard("B0ABCDE123", "<h2><a href='/x'><span>SSD NVMe 1TB &amp;amp; dissipador</span></a></h2>", { whole: "1.349", list: "R$&nbsp;1.899,00" }));
    expect(parseAmazonListing(html, "ssd nvme", 8)).toEqual([{
      source: "amazon",
      externalId: "B0ABCDE123",
      title: "SSD NVMe 1TB & dissipador",
      url: "https://www.amazon.com.br/dp/B0ABCDE123",
      image: "https://m.media-amazon.com/images/I/B0ABCDE123.jpg",
      price: 1349.9,
      listPrice: 1899,
      query: "ssd nvme",
      imageSource: "real",
    }]);
  });

  test("usa o próximo seletor de título quando o principal falta", () => {
    const titles = [
      "<a class='a-link-normal a-text-normal'>Título A</a>",
      "<span class='a-size-base-plus'>Título B</span>",
      "<span class='a-size-medium'>Título C</span>",
      "<h2>Título D</h2>",
    ];
    const html = page(titles.map((t, i) => amazonCard(`B00000000${i}`, t)).join(""));
    expect(parseAmazonListing(html, "q", 8).map((p) => p.title)).toEqual(["Título A", "Título B", "Título C", "Título D"]);
  });

  test("descarta ASIN vazio ou repetido e card sem preço", () => {
    const h2 = "<h2><a><span>Produto</span></a></h2>";
    const html = page(
      amazonCard("", h2) + amazonCard("B0AAAAAAA1", h2, { whole: "" }) + amazonCard("B0AAAAAAA2", h2) + amazonCard("B0AAAAAAA2", h2) + amazonCard("B0AAAAAAA3", h2),
    );
    expect(parseAmazonListing(html, "q", 8).map((p) => p.externalId)).toEqual(["B0AAAAAAA2", "B0AAAAAAA3"]);
  });
});
