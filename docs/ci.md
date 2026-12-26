# CI e guardrails

[← README](../README.md)

Os workflows em `.github/workflows/` usam os reusable workflows de `juninmd/base-actions@main` (nunca pinados por SHA) e seguem o baseline da frota: `permissions:` explícito no topo, `concurrency` nos fluxos de PR, `timeout-minutes` em jobs com runner (os jobs caller só têm `uses:` e não aceitam o campo) e actions de terceiros fixadas por SHA de 40 caracteres quando existirem.

| Workflow | Reusable (`@main`) | Gatilhos | Permissões e notas |
|---|---|---|---|
| `validate.yml` | `reusable-validate.yml` | `pull_request`, `push` em `main` | `contents: read`; `concurrency` cancela runs antigos do PR. |
| `security.yml` | `reusable-security-scan.yml` | `push` em `main`, `pull_request`, `workflow_dispatch`, agenda semanal pré-existente | `contents: read`; `concurrency` nos PRs. |
| `sast.yml` | `reusable-sast.yml` | `push` em `main`/`master`, `pull_request`, `workflow_dispatch` | `contents: read`; `fail-semgrep: false` (relatório no primeiro ciclo); `concurrency` nos PRs. |
| `comments-scan.yml` | `reusable-comments-scan.yml` | `issue_comment`, `issues`, `pull_request_review`, `pull_request_review_comment` e `workflow_dispatch` (sem `schedule`/cron) | `contents: read` no topo; job com `contents: read`, `issues: read`, `pull-requests: read`. |
| `docker.yml` | `reusable-docker-build.yml` | `push` em `main`, `workflow_dispatch` | `contents: read` no topo; job com `contents: read` e `packages: write`, `GH_TOKEN` do `GITHUB_TOKEN`. |
| `release.yml` | próprio, sem reusable | `push` em `main`, `workflow_dispatch` | `contents: read` no topo; job com `contents: write`. Calcula a versão pelos commits convencionais e cria a tag e a release; sem `feat`, `fix`, `perf` ou quebra, não publica. |

O `comments-scan` cobre segredos em issues, PRs, reviews e comentários sem agendar varredura pesada; o restante da operação periódica fica com a automação central do `juninmd/base-actions`. As releases saem do `release.yml`, e não do Release Drafter.
