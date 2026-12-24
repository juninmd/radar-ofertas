// Relatório de auditoria de descontos (CLI):
//   bun src/priceAuditCli.ts [--db arquivo.sqlite] [--days 30] [--store amazon] [--json] [--top 5]
import { buildPriceAudit, renderPriceAudit, toAuditDeal } from "./priceAudit.ts";

export interface CliOptions {
  db: string | null;
  days: number;
  store: string | null;
  json: boolean;
  top: number;
  help: boolean;
}

const HELP = `Uso: bun src/priceAuditCli.ts [opções]

Audita os descontos anunciados contra o desconto real verificado no histórico.

Opções:
  --db <arquivo>    caminho do SQLite (padrão: DB_PATH ou ./data/radar.sqlite)
  --days <n>        janela em dias, 1..365 (padrão: 30)
  --store <fonte>   filtra por loja (ex.: amazon, magalu, mercadolivre)
  --top <n>         quantos suspeitos listar, 1..50 (padrão: 5)
  --json            saída JSON (resumo + lojas + piores casos)
  -h, --help        mostra esta ajuda`;

function intArg(name: string, raw: string | undefined, min: number, max: number): number {
  if (raw === undefined) throw new Error(`${name} exige um valor`);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} deve ser inteiro entre ${min} e ${max}`);
  return n;
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { db: null, days: 30, store: null, json: false, top: 5, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--db") {
      const value = argv[++i]?.trim();
      if (!value) throw new Error("--db exige um caminho");
      opts.db = value;
    } else if (arg === "--days") opts.days = intArg("--days", argv[++i], 1, 365);
    else if (arg === "--top") opts.top = intArg("--top", argv[++i], 1, 50);
    else if (arg === "--store") {
      const value = argv[++i]?.trim().toLowerCase();
      if (!value) throw new Error("--store exige uma loja");
      opts.store = value;
    } else throw new Error(`opção desconhecida: ${arg}`);
  }
  return opts;
}

export async function runCli(argv: string[]): Promise<number> {
  let opts: CliOptions;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`Erro: ${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  if (opts.db) process.env.DB_PATH = opts.db;
  const { DealRepository } = await import("./repositories.ts");
  const repo = new DealRepository();
  const deals = repo
    .listSince(opts.days)
    .map(toAuditDeal)
    .filter((d) => !opts.store || d.source.toLowerCase() === opts.store);
  const report = buildPriceAudit(deals, { windowDays: opts.days });
  if (opts.json) {
    const { deals: _all, ...summary } = report;
    console.log(JSON.stringify({ ...summary, worst: report.worst.slice(0, opts.top) }, null, 2));
  } else {
    console.log(renderPriceAudit(report, { top: opts.top }));
  }
  return 0;
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
