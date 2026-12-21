import { beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "radar-ofertas-")), "test.sqlite"); // :memory: abriria um banco por conexão
process.env.TELEGRAM_ENABLED = "false";
process.env.LITELLM_ENABLED = "false";
process.env.CLUSTER_DATABASE_URL = "";

let service: InstanceType<typeof import("../src/services.ts").DealService>;
let dealId: number;
// Lê o mesmo arquivo por conexão própria: db.ts é um singleton aberto pelo primeiro arquivo de teste do processo.
const score = () =>
  (new Database(process.env.DB_PATH!, { readonly: true }).query("SELECT COALESCE(SUM(vote), 0) s FROM feedback").get() as { s: number }).s;

beforeAll(async () => {
  service = new (await import("../src/services.ts")).DealService();
  const r = await service.processScrapedProduct({
    source: "amazon", externalId: "VOTE1", title: "Whey Protein Voto 900g", url: "https://www.amazon.com.br/dp/VOTE1",
    price: 90, listPrice: 150, query: "whey", imageSource: "real",
  });
  dealId = r.dealId!;
});

describe("voto único por votante (issue #35)", () => {
  test("o mesmo votante votando de novo troca o voto em vez de somar", () => {
    const before = score();
    for (let i = 0; i < 5; i++) service.registerVote(dealId, 1, "web:alice");
    expect(score() - before).toBe(1);
    service.registerVote(dealId, -1, "web:alice");
    expect(score() - before).toBe(-1);
  });

  test("votantes diferentes continuam somando", () => {
    const before = score();
    service.registerVote(dealId, 1, "tg:111");
    service.registerVote(dealId, 1, "tg:222");
    expect(score() - before).toBe(2);
  });

  test("voto sem identificação (legado) segue acumulando", () => {
    const before = score();
    service.registerVote(dealId, 1);
    service.registerVote(dealId, 1);
    expect(score() - before).toBe(2);
  });

  test("oferta inexistente não grava voto", () => {
    expect(service.registerVote(999_999, 1, "web:alice")).toBe(false);
  });
});
