# Parecer de compra (CLI)

`src/adviceCli.ts` responde se vale **comprar agora**, **esperar** ou **observar**
um produto a partir do histórico de preços já coletado pelo radar. Não usa rede
nem IA: lê o SQLite local e aplica regras determinísticas.

```bash
bun src/adviceCli.ts [--db arquivo.sqlite] [--days 90] [--limit 3] [--json] <termo...>
```

- Busca os produtos cujo título contém **todos** os termos (até 6 termos, 60 caracteres).
- `--days` define a janela da análise (1..365, padrão 90).
- `--limit` limita quantos produtos aparecem (1..20, padrão 3).
- `--json` devolve `[{ product, advice }]` para automação.
- Saída: `0` com resultado, `1` sem produto/histórico, `2` argumento inválido.

## Como decide

- **Referência**: mediana das leituras anteriores; a leitura atual não entra na média.
- **COMPRAR AGORA**: preço no mínimo da janela (até 1%) ou desconto ≥20% vs
  mediana com mais de 85% do histórico mais caro — desde que o desconto
  anunciado não esteja inflado (diferença fantasma ≥10 p.p.) e o histórico tenha
  ao menos 4 leituras.
- **ESPERAR**: desconto anunciado inflado, preço acima da mediana, tendência de
  alta sem desconto relevante ou temporada ativa (ex.: Black Friday) fora do mínimo.
- **OBSERVAR**: histórico curto ou preço intermediário entre mínimo e mediana.
- **Alvo**: preço atual quando a indicação é comprar; mínimo da janela nos demais casos.

O relatório também mostra posição percentual no histórico, tendência (metade
recente vs. metade antiga), mínimo de 30 dias, confiança pelo tamanho da amostra
e riscos de flags como `preco-maquiado`, `preco-inflado-pre-evento` e `so-preco-de`.

```text
$ bun src/adviceCli.ts --db data/radar.sqlite whey
PARECER DE COMPRA · Whey Protein Concentrado 900g
Loja: amazon · Categoria: suplementos · Preço atual: R$ 99,90
Histórico (90 dias): 9 leituras · mediana R$ 142,40 · mínimo R$ 99,90 · máximo R$ 159,90 · mín. 30d R$ 99,90
Posição: mais barato que 100.0% do histórico · desconto vs mediana -29.8%
Tendência: caindo (-11.9%) · confiança: média
Anúncio: desconto anunciado 9.1% · abaixo da queda real
Veredito: COMPRAR AGORA
Alvo: R$ 99,90 · economia estimada vs mediana: R$ 42,50
Motivos: menor preço da janela analisada; desconto de 29.8% vs mediana e mais barato que 100% do histórico
```
