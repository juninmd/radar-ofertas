// Parecer de compra (CLI):
//   bun src/adviceCli.ts [--db arquivo.sqlite] [--days 90] [--limit 3] [--json] <termo...>
import { buildBuyAdvice, renderBuyAdvice, type BuyAdvice } from "./buyAdvice.ts";

export interface CliOptions {
  db: string | null;
  days: number;
  limit: number;
  json: boolean;
  terms: string[];
  help: boolean;
}

const HELP = `Uso: bun src/adviceCli.ts [opções] <termo...>

Dá um parecer de compra (comprar agora, esperar ou observar) para os produtos
cujo título contém todos os termos, usando o histórico de preços.

Opções:
  --db <arquivo>   caminho do SQLite (padrão: DB_PATH ou ./data/radar.sqlite)
  --days <n>       janela de análise em dias, 1..365 (padrão: 90)
  --limit <n>      máximo de produtos analisados, 1..20 (padrão: 3)
  --json           saída JSON
  -h, --help       mostra esta ajuda`;

const DAY_MS = 86_400_000;

function intArg(name: string, raw: string | undefined, min: number, max: number): number {
  if (raw === undefined) throw new Error(`${name} exige um valor`);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} deve ser inteiro entre ${min} e ${max}`);
  return n;
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { db: null, days: 90, limit: 3, json: false, terms: [], help: false };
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

export interface AdviceResult {
  product: { id: number; source: string; title: string; url: string; category: string };
  advice: BuyAdvice;
}

const sqliteUtc = (d: Date): string => d.toISOString().slice(0, 19).replace("T", " ");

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

  const { AdviceRepository } = await import("./adviceRepo.ts");
  const { seasonInfo } = await import("./season.ts");
  const repo = new AdviceRepository();
  const products = repo.findProducts(opts.terms, opts.limit);
  if (products.length === 0) {
    console.log(opts.json ? "[]" : `Nenhum produto encontrado para: ${opts.terms.join(" ")}`);
    return 1;
  }

  const now = new Date();
  const since = sqliteUtc(new Date(now.getTime() - opts.days * DAY_MS));
  const season = seasonInfo(now);
  const results: AdviceResult[] = [];
  for (const product of products) {
    const history = repo.history(product.id, since);
    if (history.length === 0) continue;
    const meta = repo.latestDeal(product.id);
    const advice = buildBuyAdvice({
      title: product.title,
      source: product.source,
      category: product.category,
      history,
      listPrice: meta?.list_price ?? null,
      flags: meta?.flags ? meta.flags.split(",").filter(Boolean) : [],
      season: season.active ? { active: true, label: season.label } : null,
      now,
      windowDays: opts.days,
    });
    results.push({
      product: { id: product.id, source: product.source, title: product.title, url: product.url, category: product.category },
      advice,
    });
  }

  if (results.length === 0) {
    console.log(
      opts.json
        ? "[]"
        : `Nenhum histórico de preços nos últimos ${opts.days} dias para os produtos encontrados.`,
    );
    return 1;
  }

  if (opts.json) console.log(JSON.stringify(results, null, 2));
  else console.log(results.map((r) => renderBuyAdvice(r.advice)).join("\n\n"));
  return 0;
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
