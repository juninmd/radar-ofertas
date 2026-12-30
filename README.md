<div align="center">

<img src="public/icon.svg" alt="" width="96" height="96" />

# Radar de Ofertas

**Encontra promoções de verdade no Mercado Livre, Amazon, Magalu e outras lojas, medindo cada preço contra o próprio histórico.**<br/>
Desconto calculado pela mediana dos últimos 60 dias, não pelo preço "de" que a loja anuncia.

[![Validate](https://img.shields.io/github/actions/workflow/status/juninmd/radar-ofertas/validate.yml?branch=main&style=flat-square&label=validate)](https://github.com/juninmd/radar-ofertas/actions/workflows/validate.yml)
[![Security](https://img.shields.io/github/actions/workflow/status/juninmd/radar-ofertas/security.yml?branch=main&style=flat-square&label=security)](https://github.com/juninmd/radar-ofertas/actions/workflows/security.yml)
[![Bun](https://img.shields.io/badge/Bun-1.3+-000?style=flat-square&logo=bun)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![MCP](https://img.shields.io/badge/MCP-somente_leitura-0f766e?style=flat-square)](#agent-plugin-mcp)

[Telas](#telas) · [Rodar local](#rodar-local) · [Como funciona](#como-funciona) · [API](#api) · [MCP](#agent-plugin-mcp) · [Documentação](#documentação)

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/screenshots/home-claro.png" />
  <img src=".github/assets/screenshots/home.png" alt="Painel com o radar de descontos por loja, o achado do momento e os indicadores de ofertas ativas, maior desconto e economia somada" width="860" />
</picture>

</div>

> Coleta preços de tempos em tempos, guarda o histórico, separa promoção real de preço maquiado e avisa no Telegram. Seus 👍 e 👎 ensinam o que vale notificar.

## Por que usar

- **Pega preço maquiado.** Se a loja subiu o preço antes de "baixar", o desconto é medido no preço antigo.
- **Compara lojas.** O mesmo produto mais barato em outra loja derruba a oferta.
- **Black Friday sem ilusão.** Em novembro, a referência é o preço de antes de 1º de novembro.
- **Não enche o celular.** Há um teto de mensagens por ciclo, gasto nas maiores pontuações.
- **Leve e instalável (PWA).** Bun e SQLite num processo só, respostas com gzip, painel sem etapa de build, Service Worker para abrir offline e micro-animações que respeitam `prefers-reduced-motion`.

## Telas

<p align="center">
  <img src=".github/assets/screenshots/demo.gif" alt="Tour animado pelo Radar de Ofertas: tema escuro, tema claro, grade de ofertas, histórico de preço, paleta de comandos e versão mobile" width="860" />
</p>

<table>
<tr>
<td width="50%"><img src=".github/assets/screenshots/ofertas.png" alt="Cartões de oferta com foto, preço, faixa histórica, selos e nota da oferta" /><br/><b>Ofertas</b>: faixa de preço histórica, tendência e o motivo da nota em cada cartão. <kbd>G</kbd> troca entre grade e lista.</td>
<td width="50%"><img src=".github/assets/screenshots/historico.png" alt="Gaveta do produto com preço atual, mínimo, média, queda real e gráfico de histórico" /><br/><b>Histórico</b>: preço atual, mínimo, média e queda real, com o gráfico das leituras. <kbd>←</kbd> <kbd>→</kbd> navegam.</td>
</tr>
<tr>
<td width="50%"><img src=".github/assets/screenshots/paleta.png" alt="Paleta de comandos com a busca por whey" /><br/><b>Paleta de comandos</b>: <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>K</kbd> acha uma oferta ou executa um comando.</td>
<td width="50%" align="center"><img src=".github/assets/screenshots/celular-ofertas.png" alt="No celular, a lista de ofertas com busca e botão Filtros" width="190" /> <img src=".github/assets/screenshots/celular-filtros.png" alt="Folha de filtros no celular, com lojas, categorias e desconto" width="190" /><br/><b>Celular</b>: a lista vem primeiro e os filtros abrem numa folha.</td>
</tr>
</table>

<sub>Telas e GIF do app rodando com produtos e preços de exemplo.</sub>

## Rodar local

Precisa de [Bun](https://bun.sh) 1.3 ou mais novo.

```bash
git clone https://github.com/juninmd/radar-ofertas.git && cd radar-ofertas
bun install
cp .env.example .env   # deixe CLUSTER_DATABASE_URL= vazio para usar só o SQLite

bun run crawl          # um ciclo: coleta, detecta e notifica
bun run start          # API e painel em http://localhost:3005
```

Sem token do Telegram, o ciclo roda em modo de teste e só escreve no log o que enviaria. Sem chave do LiteLLM, as ofertas ficam sem o comentário da IA.

> [!NOTE]
> `RUN_MODE=SERVER` (padrão) sobe a API, o painel e os ciclos internos a cada `CRAWL_INTERVAL_MIN` minutos. `RUN_MODE=CRAWL` faz um ciclo e sai, bom para CronJob.

### Docker

```bash
docker build -t radar-ofertas .
docker run --rm -p 3005:3005 --env-file .env -v radar-data:/data radar-ofertas
```

A imagem roda como usuário não-root, usa o Chromium do sistema quando a loja exige navegador e grava o SQLite em `/data`.

## Como funciona

```mermaid
flowchart LR
  L["Lojas e comparadores<br/>src/crawlers/"] --> P["Ciclo<br/>src/pipeline.ts"]
  P --> H[("SQLite<br/>price_history")]
  H --> D["Oferta de verdade?<br/>src/deal.ts · market.ts"]
  D --> R["Nota e ranking<br/>src/recommend.ts · tiers.ts"]
  R --> T["Telegram, Discord, Threads, X<br/>src/telegram.ts · publishers/"]
  R --> W["Painel, API e MCP<br/>src/server.ts · mcp.ts"]
  T -- "👍 👎" --> R
  W -- "👍 👎" --> R
```

1. **Coleta.** Cada termo é buscado em cada loja, em paralelo e com pausa por site. Loja com proteção forte cai para um navegador. Preço absurdo, título quebrado e duplicado saem antes de virar histórico.
   - **Magalu:** `magazineluiza.com.br` bloqueia robôs, então a coleta usa `clube.magazineluiza.com.br`, com `magazinevoce.com.br` de reserva. É o mesmo catálogo, e os links voltam para o domínio oficial.
   - **Zoom e Buscapé:** uma página devolve cerca de 30 produtos já com o menor preço entre as lojas parceiras.
2. **Histórico.** Cada leitura vira um ponto na série do produto.
3. **Detecção.** Com pontos suficientes, é oferta quando o preço fica bem abaixo do normal (`Z_THRESHOLD`) ou o desconto passa de `MIN_DISCOUNT_PCT`. As regras completas estão em [docs/deteccao.md](docs/deteccao.md).
4. **Nota.** Força do desconto × popularidade × o que você curtiu.
5. **Aviso.** Acima de `NOTIFY_SCORE`, a oferta ganha um comentário curto da IA e vai para o Telegram com botões 👍 e 👎.

No Telegram, `/alerta 80 whey 900g` avisa quando o produto chegar a R$ 80. Mais em [docs/canais.md](docs/canais.md).

## API

| Método | Rota | Descrição |
|---|---|---|
| GET | `/` | dashboard estático (`public/index.html`, sem build, servido com gzip) |
| GET | `/manifest.webmanifest` | manifesto PWA (nome, ícones e modo standalone) |
| GET | `/sw.js` | service worker PWA (`no-cache`, offline shell e fallback de APIs de leitura) |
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

## Desenvolver

```bash
bun install            # dependências, pelo bun.lock
bun run dev            # servidor com recarga ao salvar
bun test               # detecção, recomendação, leitura das lojas, canais e MCP
bun audit              # falhas conhecidas nas dependências
```

Os testes não enviam mensagens. Os de navegador toleram rede bloqueada ou falta do Chromium. Commits seguem [Conventional Commits](https://www.conventionalcommits.org/pt-br/), e as regras do código estão no [AGENTS.md](AGENTS.md).

## Documentação

| Documento | O que tem |
|---|---|
| [Detecção](docs/deteccao.md) | referência de preço, faixas de desconto, mais vendidos e Black Friday |
| [Canais e alertas](docs/canais.md) | Telegram, preço-alvo, resumo do dia, saúde das lojas, afiliados e cliques |
| [Parecer de compra](docs/parecer-compra.md) | comprar agora, esperar ou observar, pelo histórico já coletado (linha de comando) |
| [Comparador de lojas](docs/comparador-lojas.md) | o mesmo produto entre as lojas monitoradas (linha de comando) |
| [Configuração](docs/configuracao.md) | todas as variáveis de ambiente, por grupo |
| [CI](docs/ci.md) | workflows, permissões e guardrails |

## Deploy

A `main` publica `ghcr.io/juninmd/radar-ofertas:latest` e, quando entra um commit `feat`, `fix` ou `perf`, também uma tag e uma release. Os manifests ficam em `app-charts/radar-ofertas/` (Deployment, Service, Ingress, CronJob de coleta, ExternalSecret e PVC), aplicados pelo ArgoCD num cluster k3s.

## Limitações

- As lojas mudam a página ou bloqueiam o robô sem aviso. `GET /api/sources` mostra qual delas parou de responder.
- Casas Bahia, Ponto e Extra só respondem a partir de um IP residencial.
- Nas primeiras 24 horas de um produto não há histórico, e a régua é mais dura.
- Mercado Livre não tem API pública de links de afiliado, então esses links vão sem afiliação.
- Preço e estoque mudam depois da coleta. Confira na loja antes de comprar.
