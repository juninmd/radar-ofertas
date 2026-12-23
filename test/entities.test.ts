import { describe, expect, test } from "bun:test";
import { decodeEntities } from "../src/crawlers/base.ts";

describe("decodeEntities", () => {
  test("decodifica uma vez só (texto literal com &amp;lt; fica &lt;)", () => {
    expect(decodeEntities("A &amp;lt;b&amp;gt; B")).toBe("A &lt;b&gt; B");
  });
  test("acentos de títulos de loja", () => {
    expect(decodeEntities("Caf&eacute; Pil&atilde;o &Aacute;gua e A&ccedil;&uacute;car")).toBe("Café Pilão Água e Açúcar");
  });
  test("numéricas decimais e hexadecimais, emoji inteiro", () => {
    expect(decodeEntities("Kit &#x27;Pro&#39; &#128512;")).toBe("Kit 'Pro' 😀");
  });
  test("básicas continuam iguais e URLs com &amp; viram &", () => {
    expect(decodeEntities("&quot;x&quot; &lt;y&gt; a&amp;b")).toBe('"x" <y> a&b');
    expect(decodeEntities("https://l.ml/p?a=1&amp;b=2")).toBe("https://l.ml/p?a=1&b=2");
  });
  test("nome desconhecido, código inválido e chaves do prototype ficam literais", () => {
    expect(decodeEntities("&bogus; &#0; &toString; R&D")).toBe("&bogus; &#0; &toString; R&D");
  });
});
