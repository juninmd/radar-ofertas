# Comparador de lojas (CLI)

`src/storeCompareCli.ts` compara o preço do **mesmo produto entre as lojas
monitoradas** a partir da última leitura de cada produto no SQLite local.
Não usa rede nem IA: agrupa títulos parecidos, escolhe a oferta mais barata de
cada loja e calcula a diferença em reais e porcentagem.

```bash
bun src/storeCompareCli.ts [--db arquivo.sqlite] [--days 30] [--limit 5] [--json] <termo...>
```

- Busca os produtos cujo título contém **todos** os termos (até 6 termos, 60 caracteres).
- `--days` define a janela da última leitura (1..365, padrão 30).
- `--limit` limita quantos grupos aparecem na saída (1..20, padrão 5).
- `--json` devolve `{ windowDays, offers, groups, multiStoreGroups, maxSavings, items }`.
- Saída: `0` com resultado, `1` sem oferta na janela, `2` argumento inválido.

## Como agrupa

Reusa a tokenização de `src/market.ts` (sem acentos, minúsculas, unidades
coladas como `1tb`/`128gb`). Dois anúncios só são comparados quando:

- compartilham ao menos 3 tokens e a sobreposição é ≥ 75%;
- os **números de modelo/capacidade são idênticos** (`55 4K` ≠ `65 4K`, `1TB` ≠ `2TB`);
- os preços estão numa faixa plausível (até 2× de diferença), evitando casar
  uma capa com a TV.

Na mesma loja vale a oferta mais barata do grupo. A saída mostra a loja mais
barata, a diferença de cada concorrente, a economia contra a mais cara e o link
da melhor oferta. Grupos com mais de uma loja aparecem primeiro, ordenados pela
maior economia.

```text
$ bun src/storeCompareCli.ts --db data/radar.sqlite smart tv
COMPARADOR DE LOJAS · RADAR DE OFERTAS
Janela: últimos 30 dias · Ofertas: 3 · Grupos: 2 · Comparáveis: 1
Maior economia entre lojas: R$ 400,00

1. Smart TV 55 4K Samsung
   LOJA          PREÇO            DIFERENÇA
   ------  -----------  -------------------
   magalu  R$ 2.799,00          mais barato
   amazon  R$ 3.199,00  +R$ 400,00 (+14.3%)
   Melhor: magalu · economize R$ 400,00 (12.5%) vs amazon
   https://www.magazineluiza.com.br/...
```
