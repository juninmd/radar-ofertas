// Comparador de lojas (CLI):
//   bun src/storeCompareCli.ts [--db arquivo.sqlite] [--days 30] [--limit 5] [--json] <termo...>
import { buildStoreComparison, renderStoreComparison } from "./storeCompare.ts";

export interface CliOptions {
  db: string | null;
  days: number;
  limit: number;
  json: boolean;
  terms: string[];
  help: boolean;
}

const HELP = `Uso: bun src/storeCompareCli.ts [opções] <termo...>

Compara o preço do mesmo produto entre as lojas monitoradas, usando a última
leitura de cada produto no histórico.

Opções:
  --db <arquivo>   caminho do SQLite (padrão: DB_PATH ou ./data/radar.sqlite)
  --days <n>       janela em dias, 1..365 (padrão: 30)
  --limit <n>      máximo de grupos exibidos, 1..20 (padrão: 5)
  --json           saída JSON
  -h, --help       mostra esta ajuda`;

function intArg(name: string, raw: string | undefined, min: number, max: number): number {
  if (raw === undefined) throw new Error(`${name} exige um valor`);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} deve ser inteiro entre ${min} e ${max}`);
  return n;
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { db: null, days: 30, limit: 5, json: false, terms: [], help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--db") {
      const value = argv[++i]?.trim();
      if (!value) throw new Error("--db exige um caminho");
      opts.db = value;
    } else if (arg === "--days") opts.days = intArg("--days", argv[++i], 1, 365);
    else if (arg === "--limit") opts.limit = intArg("--limit", argv[++i], 1, 20);
    else if (arg.startsWith("-")) throw new Error(`opção desconhecida: ${arg}`);
    else opts.terms.push(arg.trim());
  }
  if (opts.terms.length > 6) throw new Error("use no máximo 6 termos");
  if (opts.terms.some((t) => !t)) throw new Error("termo vazio");
  if (opts.terms.some((t) => t.length > 60)) throw new Error("termo longo demais (máx. 60 caracteres)");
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
  if (opts.terms.length === 0) {
    console.error(`Erro: informe ao menos um termo de busca.\n\n${HELP}`);
    return 2;
  }
  if (opts.db) process.env.DB_PATH = opts.db;

  const { StoreCompareRepository } = await import("./storeCompareRepo.ts");
  const offers = new StoreCompareRepository().findOffers(opts.terms, opts.days);
  const report = buildStoreComparison(offers, { windowDays: opts.days });

  if (opts.json) {
    console.log(JSON.stringify({ ...report, items: report.items.slice(0, opts.limit) }, null, 2));
  } else if (offers.length === 0) {
    console.log(`Nenhuma oferta encontrada para: ${opts.terms.join(" ")}`);
  } else {
    console.log(renderStoreComparison(report, { limit: opts.limit }));
  }
  return offers.length === 0 ? 1 : 0;
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
