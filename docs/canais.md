# Canais, afiliados e alertas

[← README](../README.md)

## Telegram

1. Crie o bot no @BotFather e preencha `TELEGRAM_BOT_TOKEN`.
2. Adicione o bot como **admin** do canal/grupo e preencha `TELEGRAM_CHAT_ID`.
3. Cada ciclo envia até o teto de mensagens (`MAX_NOTIFICATIONS_PER_CYCLE`, ou
   `BF_MAX_NOTIFICATIONS_PER_CYCLE` na temporada), espaçadas por `TELEGRAM_MIN_INTERVAL_MS`.
4. Os botões 👍/👎 viram feedback de recomendação via `POST /api/feedback`
   (dashboard) ou long-polling com `TELEGRAM_POLL_CALLBACKS=true`. Deixe `false`
   se o mesmo bot for usado por outro consumidor (n8n), para evitar 409.

Dashboard (`public/index.html`, sem build):

- **Radar ao vivo** — cada oferta é um ponto; quanto mais perto do centro, maior o desconto.
- **Achado do momento** rotativo, KPIs (economia somada, bugs de preço, menor preço) que viram filtro.
- Cards com faixa histórica mín–máx, sparkline, anel de score, favoritos e 👍/👎 (alimenta a recomendação).
- Gaveta de detalhe com gráfico de histórico, motivos da oferta e navegação ←/→.
- Filtros por loja, categoria, desconto mínimo, favoritos, menor preço, bug e em queda; grade ou lista.
- Paleta de comandos (`Ctrl/⌘ K`) e atalhos (`/`, `G`, `T`, `R`, `?`); tema claro/escuro; mobile.

## Alerta de preço-alvo (Telegram)

Com `TELEGRAM_POLL_CALLBACKS=true`, o bot responde a conversas privadas: `/alerta 80 whey 900g` (preço e termos do título), `/alertas` e `/cancelar 3`. A cada ciclo, os preços coletados são cruzados com os alertas abertos numa consulta só; ao chegar no alvo o chat recebe o aviso (com link de afiliado, menos na Amazon) e o alerta fecha. Limite de 10 alertas abertos por chat; falha de envio mantém o alerta aberto.

## Top do dia

`DIGEST_HOURS=8,20` envia, no primeiro ciclo depois de cada horário (fuso `DIGEST_TZ`, padrão `America/Sao_Paulo`), as `DIGEST_SIZE` (5) melhores ofertas das últimas 24 h ao `TELEGRAM_CHAT_ID`, uma vez por horário (`digest_log`). Vazio = desligado.

## Saúde das lojas

Cada coleta grava os itens por loja em `crawl_runs` (14 dias). Com `SOURCE_ALERT_AFTER=3` (0 desliga) o `TELEGRAM_ADMIN_CHAT_ID` recebe um aviso quando uma loja entrega 0 itens por 3 coletas seguidas, e outro quando volta. Sem esse chat, ou se ele for o mesmo do canal, o aviso fica só no log: o público não vê recado interno. `GET /api/sources` mostra, por loja, a última coleta, a última com dados e a sequência de vazias.

## Links de afiliado e canais

Antes de publicar, cada oferta passa por `src/affiliate/`, que troca a URL da loja pelo link de afiliado. O banco e o dashboard continuam com a URL da loja. Rede sem credencial, erro ou timeout (`AFFILIATE_TIMEOUT_MS`) => a mensagem sai com o link normal.

| Fonte | Rede | Variáveis |
|---|---|---|
| amazon | Amazon Associados (`/dp/ASIN?tag=`) | `AMAZON_AFFILIATE_TAG` |
| magalu | Parceiro Magalu (sua loja no magazinevoce) | `MAGALU_AFFILIATE_STORE` |
| casasbahia, extra, pontofrio, kabum | Awin (deeplink `cread.php`) | `AWIN_PUBLISHER_ID`, `AWIN_MERCHANTS` |
| shopee | Shopee Affiliate Open API (`generateShortLink`) | `SHOPEE_AFFILIATE_APP_ID`, `SHOPEE_AFFILIATE_SECRET` |
| aliexpress | AliExpress Open Platform (`aliexpress.affiliate.link.generate`) | `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, `ALIEXPRESS_TRACKING_ID` |

Mercado Livre não tem API pública de links e fica com o link normal.

### Aviso de afiliado e regra da Amazon

Toda mensagem com link pago abre com `#anúncio` e fecha com o aviso de comissão (`src/disclosure.ts`). Com a Amazon, o aviso é a declaração que o [contrato do Associados](https://associados.amazon.com.br/help/operating/agreement) exige, sem mudar o texto.

As [políticas da Amazon](https://associados.amazon.com.br/help/operating/policies) só aceitam preço vindo do link ou da API dela, e nota de cliente só da API. Como o radar lê a página, a mensagem com link da Amazon sai sem preço, desconto, histórico, nota, vendas e foto: traz o produto, por que ele entrou e o link. O comentário da IA também fica de fora, porque ele é escrito em cima do preço.

O painel, a página `/d/:id` e o alerta de preço-alvo mostram o preço coletado. Por isso, neles o link da Amazon vai sem a tag de afiliado; as outras redes seguem com link pago.

### Outros canais

Além do Telegram, `PUBLISH_CHANNELS=discord,threads,x` liga os canais portados do amazon-site-stripe (`src/publishers/`). Canal sem credencial é ignorado com aviso no log; um canal com falha não bloqueia os outros. Threads e X só recebem oferta com link pago (`PUBLISH_AFFILIATE_ONLY=true`) e até `PUBLISH_DAILY_LIMIT` posts por dia, espaçados: com 8, um a cada 3 h. O Discord não tem esses limites.

## Cliques, prévia e compartilhamento

O dashboard não aponta mais direto para a loja: "Ir à loja" e "Comprar" abrem `GET /r/:id`, que resolve o link de afiliado na hora (cache de 10 min por oferta), grava o clique em `clicks` e responde 302. Sem credencial de afiliado ou em caso de erro/timeout, vai para a URL da loja. O botão de compartilhar usa `GET /d/:id`, uma página com título, preço, desconto e foto nas metas `og:` (prévia no WhatsApp e no Telegram) cujo botão passa pelo `/r/:id`. `PUBLIC_BASE_URL` fixa o endereço público nas metas; vazio usa a origem da requisição. `GET /api/sources` devolve também os cliques por loja nas últimas 24 h.
