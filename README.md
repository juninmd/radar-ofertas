<div align="center">

<img src="public/og.png" alt="Radar de Ofertas: etiqueta de preço laranja emitindo ondas de radar. Promoções reais, medidas contra o histórico de preço." width="720" />

# Radar de Ofertas

</div>

Crawler de e-commerce (**Mercado Livre, Amazon, Magazine Luiza**) que rastreia
preços, mantém **histórico**, detecta **promoções reais** (preço abaixo da média
histórica), **notifica no Telegram** e aprende com seu **feedback (👍/👎)** para
priorizar as categorias que você curte. Análise opcional via **LiteLLM**.

Stack: **Bun** + TypeScript + `bun:sqlite`, `Bun.serve`, `Bun.SQL` (Postgres) e `bun test` nativos. Dependências: parse5 + css-select (parsing), puppeteer/puppeteer-extra (fallback de browser anti-bot) e `@modelcontextprotocol/sdk` + zod (endpoint MCP).

![Dashboard do Radar de Ofertas](docs/evidence/dashboard.png)

Dashboard real servido por `public/index.html` (dados de exemplo): radar de descontos, KPIs, filtros por loja/categoria/faixa, cards com faixa histórica, sparkline, score e recomendação por feedback. Outras evidências de varredura ficam em `docs/evidence/`.

## CI e guardrails (juninmd/base-actions)

Os workflows em `.github/workflows/` usam os reusable workflows de `juninmd/base-actions@main` (nunca pinados por SHA) e seguem o baseline da frota: `permissions:` explícito no topo, `concurrency` nos fluxos de PR, `timeout-minutes` em jobs com runner (os jobs caller só têm `uses:` e não aceitam o campo) e actions de terceiros fixadas por SHA de 40 caracteres quando existirem (hoje não há actions de terceiros).

| Workflow | Reusable (`@main`) | Gatilhos | Permissões e notas |
|---|---|---|---|
| `validate.yml` | `reusable-validate.yml` | `pull_request`, `push` em `main` | `contents: read`; `concurrency` cancela runs antigos do PR. |
| `security.yml` | `reusable-security-scan.yml` | `push` em `main`, `pull_request`, `workflow_dispatch`, agenda semanal pré-existente | `contents: read`; `concurrency` nos PRs. |
| `sast.yml` | `reusable-sast.yml` | `push` em `main`/`master`, `pull_request`, `workflow_dispatch` | `contents: read`; `fail-semgrep: false` (relatório no primeiro ciclo); `concurrency` nos PRs. |
| `comments-scan.yml` | `reusable-comments-scan.yml` | `issue_comment`, `issues`, `pull_request_review`, `pull_request_review_comment` e `workflow_dispatch` (sem `schedule`/cron) | `contents: read` no topo; job com `contents: read`, `issues: read`, `pull-requests: read`. |
| `docker.yml` | `reusable-docker-build.yml` | `push` em `main`, `workflow_dispatch` | `contents: read` no topo; job com `contents: read` e `packages: write`, `GH_TOKEN` do `GITHUB_TOKEN`. |

O `comments-scan` cobre segredos em issues, PRs, reviews e comentários sem agendar varredura pesada; o restante da operação periódica fica com a automação central do `juninmd/base-actions`. Este repositório não publica releases/tags via Release Drafter, então esse guardrail não se aplica.

## Como funciona

```
crawl (ML/Amazon/Magalu) ──▶ price_history ──▶ detecção de oferta ──▶ score
                                                     │                   │
                          recomendação (feedback) ◀──┘                   ▼
                                                              IA (LiteLLM) + Telegram
```

1. **Coleta** — busca cada termo (`CRAWL_QUERIES`) em cada fonte. As fontes
   rodam **em paralelo** (`CRAWL_CONCURRENCY`), cada uma com throttle próprio;
   sites com anti-bot agressivo caem para um crawler de browser. O resultado
   passa por um filtro de sanidade (preço inválido/absurdo, título degenerado,
   duplicados) antes de virar histórico.
   - **Magalu**: `magazineluiza.com.br` é barrado pelo Akamai, então a coleta usa
     `clube.magazineluiza.com.br` (nginx puro, sem anti-bot) com
     `magazinevoce.com.br` como redundância — mesmo catálogo e mesmos preços,
     conferidos produto a produto. Os links são reescritos para o domínio canônico.
   - **zoom / buscape**: comparadores — 1 GET devolve ~30 produtos já com o menor
     preço de mercado entre as lojas parceiras.
2. **Histórico** — cada execução grava um ponto na série temporal do produto.
3. **Detecção** — com ≥`MIN_HISTORY_POINTS`, compara o preço atual com média e
   desvio-padrão. É oferta se `z ≤ -Z_THRESHOLD` **ou** desconto `≥ MIN_DISCOUNT_PCT`.
4. **Recomendação** — o `score` final = força do desconto × afinidade. A
   afinidade sobe nas categorias/keywords que você **curtiu** (ex.: curtiu whey
   ⇒ próximas promoções de whey pontuam mais ⇒ mais chance de notificar).
5. **Notificação** — se `score ≥ NOTIFY_SCORE`, gera um comentário curto via
   **LiteLLM** e envia ao **Telegram** com botões 👍/👎 inline. O ciclo posta no
   máximo `MAX_NOTIFICATIONS_PER_CYCLE` mensagens, priorizando o maior desconto
   anunciado; as demais ofertas ficam gravadas no histórico e no dashboard.

## Oferta de verdade (anti "metade do dobro")

- **Referência robusta**: mediana do histórico (60d), calculada **sem** a leitura atual — picos não inflam a média e o preço avaliado não puxa a própria referência.
- **Subiu antes de baixar**: se a mediana recente está acima da de >14 dias, o desconto é medido no preço antigo (flag `preco-maquiado`).
- **Black Friday**: compara com o preço **antes de 1/nov** (`BF_BASELINE_CUTOFF`), ignorando a maquiagem de outubro/novembro.
- **Mercado**: o mesmo produto (casado por título + números de modelo/capacidade) mais barato em outra loja **derruba** a oferta; ser o menor entre lojas dá bônus.
- **Magalu**: a referência é o `fullPrice` (preço normal) ou o `listPrice` explícito, nunca o `price` antigo — era ele que transformava 6% de desconto real em 61%.
- **Histórico mínimo de 24h** (`MIN_HISTORY_HOURS`). Antes disso só vale o preço "de" do site, com régua mais dura (≥20%, ≥30% na temporada) e **sem notificar** salvo confirmação de mercado (`LISTPRICE_NOTIFY=market`).
- **Re-oferta**: o mesmo produto volta a alertar se **cair mais** `REDEAL_DROP_PCT`% (flag `caiu-mais`) — antes era bloqueado para sempre.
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

Além do Telegram, `PUBLISH_CHANNELS=discord,threads,x` liga os canais portados do amazon-site-stripe (`src/publishers/`). Canal sem credencial é ignorado com aviso no log; um canal com falha não bloqueia os outros.

### Cliques, prévia e compartilhamento

O dashboard não aponta mais direto para a loja: "Ir à loja" e "Comprar" abrem `GET /r/:id`, que resolve o link de afiliado na hora (cache de 10 min por oferta), grava o clique em `clicks` e responde 302. Sem credencial de afiliado ou em caso de erro/timeout, vai para a URL da loja. O botão de compartilhar usa `GET /d/:id`, uma página com título, preço, desconto e foto nas metas `og:` (prévia no WhatsApp e no Telegram) cujo botão passa pelo `/r/:id`. `PUBLIC_BASE_URL` fixa o endereço público nas metas; vazio usa a origem da requisição. `GET /api/sources` devolve também os cliques por loja nas últimas 24 h.

### Alerta de preço-alvo (Telegram)

Com `TELEGRAM_POLL_CALLBACKS=true`, o bot responde a conversas privadas: `/alerta 80 whey 900g` (preço e termos do título), `/alertas` e `/cancelar 3`. A cada ciclo, os preços coletados são cruzados com os alertas abertos numa consulta só; ao chegar no alvo o chat recebe o aviso (com link de afiliado) e o alerta fecha. Limite de 10 alertas abertos por chat; falha de envio mantém o alerta aberto.

### Top do dia

`DIGEST_HOURS=8,20` envia, no primeiro ciclo depois de cada horário (fuso `DIGEST_TZ`, padrão `America/Sao_Paulo`), as `DIGEST_SIZE` (5) melhores ofertas das últimas 24 h ao `TELEGRAM_CHAT_ID`, uma vez por horário (`digest_log`). Vazio = desligado.

### Saúde das lojas

Cada coleta grava os itens por loja em `crawl_runs` (14 dias). Com `SOURCE_ALERT_AFTER=3` (0 desliga) o Telegram avisa quando uma loja entrega 0 itens por 3 coletas seguidas, e de novo quando volta. `GET /api/sources` mostra, por loja, a última coleta, a última com dados e a sequência de vazias.

## Rodar local

```bash
bun install
cp .env.example .env   # preencha TELEGRAM_* e LITELLM_*

# job único (cron): coleta + detecta + notifica
RUN_MODE=CRAWL bun run src/index.ts

# servidor: API + dashboard em http://localhost:3005
RUN_MODE=SERVER bun run src/index.ts
```

- `RUN_MODE=CRAWL`: roda **um** ciclo e sai (bom para CronJob).
- `RUN_MODE=SERVER`: sobe API + dashboard e, se `CRAWL_INTERVAL_MIN > 0`, agenda
  ciclos internos (o intervalo é recalculado a cada ciclo e acelera na Black Friday).

### Docker

```bash
docker build -t radar-ofertas .
docker run --rm -p 3005:3005 --env-file .env -v radar-data:/data radar-ofertas
```

A imagem roda como usuário não-root (`app`), usa o Chromium do sistema para o
fallback de browser e grava o SQLite em `/data` (monte um volume).

### Telegram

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

## API

| Método | Rota | Descrição |
|---|---|---|
| GET | `/` | dashboard estático (`public/index.html`, sem build) |
| GET | `/health` | healthcheck |
| GET | `/api/deals?limit=N` | ofertas recentes (limite até 200) |
| GET | `/api/top?hours=24&limit=20` | melhores ofertas (1 por produto), por faixa de desconto, foco e score |
| GET | `/r/:id` | registra o clique e redireciona (302) para a loja pelo link de afiliado |
| GET | `/d/:id` | página da oferta com prévia (`og:`) para compartilhar |
| GET | `/api/sources` | saúde de cada loja e cliques por loja nas últimas 24 h |
| GET | `/api/season` | fase da temporada (Black Friday) e ajustes ativos |
| GET | `/api/queries` | termos de busca do crawler |
| POST / DELETE | `/api/queries` | `{ "query": "whey" }` adiciona (até 120 caracteres) / remove um termo (404 se não existir); exige `ADMIN_TOKEN` |
| GET | `/api/system/metrics` | uptime, memória e estatísticas do cache |
| POST | `/api/feedback` | `{ "dealId": 1, "vote": 1 \| -1, "voter": "id-do-navegador" }`; um voto por votante e oferta (votar de novo troca o voto; sem `voter` vale o IP) |
| POST | `/api/crawl` | dispara um ciclo manualmente (409 se já houver um rodando); exige `ADMIN_TOKEN` (sem ele configurado, responde 403) |
| POST | `/mcp` | servidor MCP somente leitura: ver [Agent plugin (MCP)](#agent-plugin-mcp) |

## Agent plugin (MCP)

Este repositório é um [Agent Plugin](https://agent-plugins.org): `plugin.json` descreve o pacote e `mcp.json` aponta para o servidor MCP que o próprio app expõe em `/mcp` (Streamable HTTP, somente leitura).

| Ferramenta | O que responde |
|---|---|
| `list_deals` | ofertas mais recentes, com preço, desconto real e loja |
| `top_deals` | melhores ofertas numa janela de horas, uma por produto |
| `season_status` | temporada de compras, intervalo do crawler e se há um ciclo rodando |
| `list_search_queries` | termos que o crawler monitora |
| `system_metrics` | uptime, memória e cache do servidor |

**No servidor.** `MCP_ALLOWED_GITHUB_LOGINS` (logins do GitHub, separados por vírgula) liga o `/mcp`. Sem ela, o endpoint não existe.

**No Brain.** Em **Plugins**, cole `juninmd/radar-ofertas`, revise e instale. O Brain usa o endereço interno do cluster e envia a identidade GitHub; não há token para configurar no plugin.

**Em outros clientes.** O servidor pede `Authorization: Bearer <token GitHub>` de um login da lista. Use um token fine-grained **sem nenhuma permissão**, porque ele só prova quem você é. No Claude Code:

```bash
claude mcp add --transport http radar-ofertas https://radar-ofertas.antonio-code.duckdns.org/mcp \
  --header "Authorization: Bearer $TOKEN_DE_IDENTIDADE"
```

Ao mudar ferramentas ou endereço, suba a `version` do `plugin.json`. O Brain só troca de versão depois de uma nova revisão.

## Testes

```bash
bun test   # detecção, recomendação, parsers (fixtures), ciclo Black Friday e smoke dos crawlers de browser (Chromium; tolera bloqueio de rede)
```

## Deploy (cluster k3s via app-charts / ArgoCD)

- Imagem `ghcr.io/juninmd/radar-ofertas:latest` construída por GitHub Actions.
- Manifests em `app-charts/radar-ofertas/` (Deployment + Service + Ingress +
  CronJob de coleta + ExternalSecret + PVC). LiteLLM interno em
  `http://litellm.ai.svc.cluster.local:4000/v1`.

## Variáveis principais

Todas estão comentadas em `.env.example`. Resumo por grupo:

| Grupo | Variáveis |
|---|---|
| Execução | `RUN_MODE`, `PORT`, `DB_PATH`, `LOG_LEVEL`, `CRAWL_INTERVAL_MIN` |
| Coleta | `CRAWL_SOURCES`, `CRAWL_QUERIES`, `CRAWL_PRIORITY_QUERIES`, `PRIORITY_SOURCES`, `PRIORITY_CATEGORIES`, `MAX_PER_QUERY`, `CRAWL_CONCURRENCY`, `CRAWL_TIMEOUT_MS`, `BESTSELLER_SOURCES` |
| Detecção | `PRICE_HISTORY_DAYS`, `MIN_HISTORY_POINTS`, `MIN_HISTORY_HOURS`, `Z_THRESHOLD`, `MIN_DISCOUNT_PCT`, `NOTIFY_SCORE`, `PRICE_BUG_DISCOUNT_PCT`, `LISTPRICE_MIN_DISCOUNT_PCT`, `LISTPRICE_NOTIFY`, `REDEAL_DROP_PCT`, `MARKET_TOLERANCE_PCT`, `POPULARITY_WEIGHT`, `AI_SKIP_PASS` |
| Envio | `MAX_NOTIFICATIONS_PER_CYCLE`, `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_POLL_CALLBACKS`, `TELEGRAM_MIN_INTERVAL_MS`, `PUBLISH_CHANNELS`, `DISCORD_WEBHOOK_URL`, `THREADS_ACCESS_TOKEN`, `TWITTER_API_KEY`, `TWITTER_API_SECRET`, `TWITTER_ACCESS_TOKEN`, `TWITTER_ACCESS_SECRET` |
| Afiliados | `AMAZON_AFFILIATE_TAG`, `MAGALU_AFFILIATE_STORE`, `AWIN_PUBLISHER_ID`, `AWIN_MERCHANTS`, `SHOPEE_AFFILIATE_APP_ID`, `SHOPEE_AFFILIATE_SECRET`, `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, `ALIEXPRESS_TRACKING_ID`, `AFFILIATE_TIMEOUT_MS` |
| Black Friday | `SEASON_MODE` (`auto`/`off`/`force`), `BF_BASELINE_CUTOFF`, `BF_CRAWL_INTERVAL_MIN`, `BF_PEAK_CRAWL_INTERVAL_MIN`, `BF_MAX_NOTIFICATIONS_PER_CYCLE`, `BF_QUERIES` |
| IA / banco / admin | `LITELLM_ENABLED`, `LITELLM_API_BASE`, `LITELLM_API_KEY`, `LITELLM_MODEL`, `LITELLM_TIMEOUT_MS`, `CLUSTER_DATABASE_URL`, `ADMIN_TOKEN`, `MCP_ALLOWED_GITHUB_LOGINS` |
