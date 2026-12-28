// Aviso de afiliado e o que as regras da Amazon deixam publicar junto do link dela.
// https://associados.amazon.com.br/help/operating/agreement (cláusula 5)
// https://associados.amazon.com.br/help/operating/policies

/** Texto exigido pelo contrato. Não reescreva. */
export const AMAZON_STATEMENT =
  "Como participante do Programa de Associados da Amazon, sou remunerado pelas compras qualificadas efetuadas.";
export const AFFILIATE_STATEMENT = "Link de afiliado: posso receber comissão se você comprar por ele.";

/** Vai na primeira linha: Threads e X escondem o fim do post atrás de "ver mais". */
export const AD_TAG = "📢 #anúncio";

type Network = string | null | undefined;

/** Aviso do link, ou null quando ele não rende comissão. */
export function disclosure(network: Network): string | null {
  if (!network) return null;
  return network === "amazon" ? AMAZON_STATEMENT : AFFILIATE_STATEMENT;
}

/**
 * A Amazon só aceita preço vindo do link ou da API dela, e nota de cliente só da API.
 * O radar coleta da página: com o link dela, o post sai sem preço, desconto, nota, vendas e foto,
 * e sem o comentário da IA, que é escrito em cima do preço.
 */
export const hidesStoreData = (network: Network): boolean => network === "amazon";

/** Por que a oferta entrou, em texto próprio e sem número. */
export function highlight(d: { flags?: string | null; price: number; min_price?: number }): string {
  const flags = new Set((d.flags ?? "").split(","));
  if (flags.has("so-preco-de")) return "A loja anunciou uma promoção na última checagem do radar.";
  if (flags.has("menor-preco-historico") || (d.min_price && d.price <= d.min_price + 0.001))
    return "Na última checagem, estava no ponto mais baixo que o radar já viu.";
  if (flags.has("caiu-mais")) return "Baixou de novo desde a última vez que apareceu aqui.";
  return "Na última checagem, estava abaixo do habitual.";
}
