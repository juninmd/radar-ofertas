# AGENTS.md

Radar de Ofertas: crawls Brazilian stores (Mercado Livre, Amazon, Magalu and others), keeps price history, tells real discounts from inflated ones, notifies on Telegram and learns from 👍/👎. One Bun process, SQLite, no build step.

## Commands

```bash
bun install
bun run dev        # server with reload, http://localhost:3005
bun run crawl      # one crawl cycle, then exit
bun test           # whole suite; bun test test/<file> for one
bun audit          # must stay at 0
```

There is no lint or typecheck script. Tests never send messages; browser tests pass with the network blocked, so a green `test/browser.test.ts` does not prove that a store still answers.

## Map

| Path | What lives there |
|---|---|
| `src/index.ts` | entry point; `RUN_MODE` picks `SERVER` (API, dashboard, internal cycles) or `CRAWL` |
| `src/pipeline.ts`, `src/services.ts` | the cycle: evaluate everything first, then spend the message budget on the best scores |
| `src/deal.ts`, `market.ts`, `season.ts`, `tiers.ts`, `popularity.ts`, `recommend.ts` | what counts as a deal, and its score |
| `src/crawlers/` | one module per store or family; `index.ts` maps source names to them, `listing.ts` parses search pages (parse5 + css-select), `browser.ts` is the Puppeteer fallback |
| `src/repositories.ts`, `schema.ts`, `db.ts`, `clusterDb.ts` | SQLite access and additive migrations; optional Postgres mirror |
| `src/telegram.ts`, `alerts.ts`, `digest.ts`, `sourceHealth.ts` | notifications, `/alerta` price targets, daily top, store health |
| `src/publishers/`, `src/affiliate/` | extra channels (Discord, Threads, X); one affiliate linker per network, falling back to the store URL |
| `src/disclosure.ts` | affiliate notice, and what may not appear next to an Amazon link (price, discount, rating, photo) |
| `src/adviceCli.ts`, `priceAuditCli.ts`, `storeCompareCli.ts` | offline reports over the local SQLite: buying advice, inflated discounts, same product across stores |
| `src/server.ts`, `dealPages.ts`, `clicks.ts`, `adminAuth.ts` | HTTP API, `/r/:id` redirect, `/d/:id` share page, admin token |
| `src/mcp.ts`, `plugin.json`, `mcp.json` | read-only MCP endpoint and its Agent Plugin manifest |
| `public/` | dashboard (`index.html`, no build), logo and icons; `src/assets.ts` is the closed list of files the server exposes |
| `docs/` | detection rules, channels, configuration, CI |

## Rules

- New behavior comes with a test in `test/`, one file per feature, using fixture HTML instead of the network.
- New setting: add it to `src/config.ts`, `.env.example` and `docs/configuracao.md`. A few values are read straight from `process.env` in `adminAuth.ts`, `ai.ts`, `clusterDb.ts`, `browser.ts` and `server.ts`.
- New store: add a module in `src/crawlers/` and register it in `src/crawlers/index.ts`.
- MCP tools stay read-only. When one changes, bump `version` in `plugin.json` and update the README table.
- Every message with a paid link carries `disclosure(network)`; next to an Amazon affiliate link never show scraped price, discount, rating, sales or photo. Where the price stays visible, use `linkBesidePrice`.
- User-facing text is Brazilian Portuguese. Commits are Conventional Commits in English.

## Gotchas

- Read the price stats before inserting the current price; the other order lets a price dilute its own discount.
- A missing price is not zero. The crawlers return `NaN` or drop the item; keep it that way.
- Telegram sends are spaced by `TELEGRAM_MIN_INTERVAL_MS`. Leave `TELEGRAM_POLL_CALLBACKS=false` when another consumer uses the same bot, or both get HTTP 409.
- Admin routes (`POST /api/crawl`, writes on `/api/queries`) answer 403 while `ADMIN_TOKEN` is empty. That is intended.
- The dashboard keeps its icons inline in the `ICONS` table; `test/dashboard-icons.test.ts` fails when one is missing.
- `.env.example` points `CLUSTER_DATABASE_URL` at a cluster host. Empty it for local work.
- Merging to `main` publishes the Docker image (`docker.yml`); a `feat`, `fix` or `perf` commit also creates a tag and a release (`release.yml`).

<!-- base-actions-main-policy -->
## GitHub Actions — padrão obrigatório (@main)

- Referencie as actions internas sempre pelo branch, nunca por SHA:
  - `uses: juninmd/base-actions/<action>@main`
  - `uses: juninmd/base-actions/.github/workflows/<arquivo>.yml@main`
- Não fixe `@<sha>` em `juninmd/base-actions`: a atualização é centralizada no
  `main` e passa a valer no próximo run.
- PRs cujos checks não iniciam por billing/spending limit são mesclados pelo bot central
  `juninmd/base-actions/.github/workflows/auto-merge-billing-blocked.yml`.
  Para impedir o merge automático de um PR, aplique a label `do-not-merge`.

