import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "radar-ofertas-")), "test.sqlite"); // :memory: abriria um banco por conexão
process.env.TELEGRAM_ENABLED = "false";
process.env.LITELLM_ENABLED = "false";
process.env.CLUSTER_DATABASE_URL = "";

let mod: typeof import("../src/alerts.ts");
let repo: InstanceType<typeof import("../src/alerts.ts").PriceAlertRepository>;

beforeAll(async () => {
  mod = await import("../src/alerts.ts");
  repo = new mod.PriceAlertRepository();
  const service = new (await import("../src/services.ts")).DealService();
  const limite = Array.from({ length: 11 }, (_, i) => [`L${i}`, `Item Limite ${i} Exemplo`, 100] as const);
  for (const [id, title, price] of [["A1", "Whey Protein Alerta 900g", 100], ["A2", "Creatina Alerta 300g", 60], ["A3", "Café Pilão Torrado e Moído 500g", 25], ["A4", "FEIJÃO CARIOCA 1KG", 9], ...limite] as const) {
    await service.processScrapedProduct({ source: "amazon", externalId: id, title, url: `https://www.amazon.com.br/dp/${id}`, price, query: "x", imageSource: "real" });
  }
});

describe("parsePrice", () => {
  test.each([["80", 80], ["79,90", 79.9], ["R$ 1.299,90", 1299.9], ["1.299", 1299], ["0", null], ["abc", null], ["-5", null]])("%s", (raw, want) => {
    expect(mod.parsePrice(raw)).toBe(want);
  });
});

describe("comandos do Telegram", () => {
  test("/alerta cria o alerta e /alertas lista", () => {
    const r = mod.handleCommand("chat1", "/alerta 80 whey 900g", repo)!;
    expect(r).toContain("Alerta #");
    expect(mod.handleCommand("chat1", "/alertas", repo)).toContain("Whey Protein Alerta 900g");
    expect(mod.handleCommand("chat2", "/alertas", repo)).toContain("não tem alertas");
  });

  test("alvo igual ou acima do preço atual é recusado (não haveria o que esperar)", () => {
    expect(mod.handleCommand("chat3", "/alerta 150 creatina", repo)).toContain("Já está em");
  });

  test("produto desconhecido, uso errado e texto comum", () => {
    expect(mod.handleCommand("c", "/alerta 10 produto-que-nao-existe", repo)).toContain("Não achei");
    expect(mod.handleCommand("c", "/alerta whey", repo)).toContain("Use:");
    expect(mod.handleCommand("c", "oi", repo)).toBeNull();
  });

  test("termos com % e _ não viram curinga", () => {
    expect(mod.handleCommand("c", "/alerta 10 %", repo)).toContain("Não achei");
  });

  test("acento e caixa não importam: no celular quase ninguém digita acento", () => {
    for (const texto of ["/alerta 20 cafe pilao", "/alerta 20 CAFÉ pilão", "/alerta 20 Cafe Pila\u0303o moido"]) {
      expect(mod.handleCommand("acento", texto, repo)).toContain("Café Pilão Torrado e Moído 500g");
    }
    expect(mod.handleCommand("acento", "/alerta 5 feijão", repo)).toContain("FEIJÃO CARIOCA 1KG");
    expect(mod.handleCommand("acento", "/alerta 20 cafe melitta", repo)).toContain("Não achei");
  });

  test("repetir o comando para o mesmo produto troca o alvo em vez de duplicar", () => {
    mod.handleCommand("dup", "/alerta 70 whey 900g", repo);
    mod.handleCommand("dup", "/alerta 65 whey 900g", repo);
    const rows = repo.listOpen("dup");
    expect(rows).toHaveLength(1);
    expect(rows[0].target).toBe(65);
  });

  test("/cancelar só remove alerta do próprio chat", () => {
    const id = Number(/#(\d+)/.exec(mod.handleCommand("chat4", "/alerta 50 creatina", repo)!)![1]);
    expect(mod.handleCommand("outro", `/cancelar ${id}`, repo)).toContain("Não encontrei");
    expect(mod.handleCommand("chat4", `/cancelar ${id}`, repo)).toContain("removido");
  });

  test("limite de alertas por chat", () => {
    for (let i = 0; i < mod.MAX_ALERTS_PER_CHAT; i++) mod.handleCommand("cheio", `/alerta 40 item limite ${i} exemplo`, repo);
    expect(mod.handleCommand("cheio", "/alerta 30 item limite 10 exemplo", repo)).toContain("Limite");
    expect(mod.handleCommand("cheio", "/alerta 35 item limite 0 exemplo", repo)).toContain("Alerta #"); // trocar o alvo não conta
  });
});

describe("disparo no ciclo", () => {
  test("avisa só quando o preço coletado chega ao alvo, uma vez, e mantém aberto se o envio falha", async () => {
    mod.handleCommand("disp", "/alerta 70 whey 900g", repo);
    const sent: string[] = [];
    const link = async (_s: string, u: string) => ({ url: u, network: null });
    const ok = async (c: string, h: string) => (sent.push(`${c}|${h}`), true);

    expect(await mod.fireDueAlerts(new Map([["amazon:A1", 85]]), repo, ok, link)).toBe(0);
    expect(await mod.fireDueAlerts(new Map([["amazon:A1", 69]]), repo, async () => false, link)).toBe(0);
    // alvos 80 (chat1) e 70 (disp) estão abertos para o mesmo produto: ambos disparam
    expect(await mod.fireDueAlerts(new Map([["amazon:A1", 69]]), repo, ok, link)).toBe(2);
    const mine = sent.find((m) => m.startsWith("disp|"))!;
    expect(mine).toContain("Whey Protein Alerta 900g");
    expect(mine).toContain("69,00");
    // só sobrou o alerta de alvo 65 do teste de repetição; depois de disparar, nada reabre
    expect(await mod.fireDueAlerts(new Map([["amazon:A1", 60]]), repo, ok, link)).toBe(1);
    expect(await mod.fireDueAlerts(new Map([["amazon:A1", 60]]), repo, ok, link)).toBe(0);
  });
});
