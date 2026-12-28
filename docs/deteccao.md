# Como uma oferta é avaliada

[← README](../README.md)

## Referência de preço (anti "metade do dobro")

- **Referência robusta**: mediana do histórico (60d), calculada **sem** a leitura atual — picos não inflam a média e o preço avaliado não puxa a própria referência.
- **Subiu antes de baixar**: se a mediana recente está acima da de >14 dias, o desconto é medido no preço antigo (flag `preco-maquiado`).
- **Black Friday**: compara com o preço **antes de 1/nov** (`BF_BASELINE_CUTOFF`), ignorando a maquiagem de outubro/novembro.
- **Mercado**: o mesmo produto (casado por título + números de modelo/capacidade) mais barato em outra loja **derruba** a oferta; ser o menor entre lojas dá bônus.
- **Magalu**: a referência é o `fullPrice` (preço normal) ou o `listPrice` explícito, nunca o `price` antigo — era ele que transformava 6% de desconto real em 61%.
- **Histórico mínimo de 24h** (`MIN_HISTORY_HOURS`). Antes disso só vale o preço "de" do site, com régua mais dura (≥20%, ≥30% na temporada) e **sem notificar** salvo confirmação de mercado (`LISTPRICE_NOTIFY=market`).
- **Re-oferta**: o mesmo produto volta a alertar se **cair mais** `REDEAL_DROP_PCT`% (flag `caiu-mais`) — antes era bloqueado para sempre.
- **Queda pequena não vira mensagem**: um preço muito estável pode virar oferta com 7% de queda. Abaixo de `NOTIFY_MIN_DISCOUNT_PCT` (10) ela fica só no painel.
- **Leitura 100x maior**: preços da Amazon gravados sem os centavos (`83.90` lido como `8390`) voltam à escala certa na coleta seguinte do produto; o valor lido fica em `price_history.raw_price`. Só leituras feitas antes dessa correção podem mudar.
- **Ranking do ciclo**: avalia tudo primeiro e gasta o teto de mensagens nas maiores pontuações (não nas primeiras coletadas).

## Faixas de desconto e foco

Os descontos são agrupados em faixas fixas: **15%+, 30%+, 50%+, 60%+, 80%+,
90%+ e bug (>90%)**. A faixa ordena o ranking do ciclo e do `GET /api/top`
antes do score, e aparece no card, na gaveta, no ticker, no radar e na legenda
do Telegram. A faixa "bug" é estritamente acima de 90% (`PRICE_BUG_DISCOUNT_PCT`).

O foco editorial é **Magalu, suplementos e mercado**:

- `PRIORITY_SOURCES=magalu` — a fonte roda primeiro na fila de coleta e ganha
  desempate no ranking.
- `PRIORITY_CATEGORIES=suplementos,mercado` — categorias de compra recorrente
  desempatam o ranking (mesma faixa de desconto).
- `CRAWL_PRIORITY_QUERIES` — termos de suplementos/mercado coletados sempre,
  mesmo em instalações cujo `search_queries` já está populado.

## Mais vendidos

- `BESTSELLER_SOURCES=mercadolivre,amazon`: lê `mercadolivre.com.br/mais-vendidos` (~180 produtos ranqueados, 1 GET) e `amazon.com.br/gp/bestsellers/*` (best-effort).
- Nota, nº de avaliações, "compras no mês" e selo "Mais vendido" viram **multiplicador de popularidade** no score (nota < 3,8 penaliza). Peso em `POPULARITY_WEIGHT`.

## Black Friday

`SEASON_MODE=auto` (padrão) detecta o calendário: **Black November** (1/nov →), **semana da BF** (terça → domingo) e **Cyber Monday**.
Na temporada: coleta a cada `BF_CRAWL_INTERVAL_MIN` / `BF_PEAK_CRAWL_INTERVAL_MIN`, teto `BF_MAX_NOTIFICATIONS_PER_CYCLE`, termos extras `BF_QUERIES`, selo 🖤 no Telegram e envio espaçado (`TELEGRAM_MIN_INTERVAL_MS`, ~20 msg/min).
Ciclos nunca se sobrepõem (POST `/api/crawl` durante um ciclo → 409). `SEASON_MODE=force` testa o modo BF a qualquer momento.
