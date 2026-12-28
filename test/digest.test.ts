import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { config, parseHours } from "../src/config.ts";
import { buildDigest, DigestLogRepository, dueSlot, maybeSendDigest, type DigestDeal } from "../src/digest.ts";

const TZ = "America/Sao_Paulo";
const deal = (n: number): DigestDeal => ({ title: `Produto <b>${n}</b>`, source: "amazon", url: "https://l.exemplo/p", price: 10 * n, discount_pct: 30 + n });
const mutable = config.digest as { hours: number[]; tz: string; size: number };
const original = [...mutable.hours];
afterEach(() => { mutable.hours = original; });

describe("parseHours", () => {
  test("vazio desliga o resumo (não vira meia-noite)", () => {
    expect(parseHours("")).toEqual([]);
    expect(parseHours(" ")).toEqual([]);
  });
  test("entradas vazias no meio da lista não viram 0", () => {
    expect(parseHours("8,,20")).toEqual([8, 20]);
    expect(parseHours("8, ")).toEqual([8]);
  });
  test("0 explícito continua valendo; fora de 0..23 e repetidos saem", () => {
    expect(parseHours("20,0,8,8,24,-1,x")).toEqual([0, 8, 20]);
  });
});

describe("dueSlot", () => {
  test("usa a hora local do fuso, não UTC", () => {
    expect(dueSlot(new Date("2026-12-21T10:59:00Z"), [8], TZ)).toBeNull(); // 07:59 local
    expect(dueSlot(new Date("2026-12-21T11:00:00Z"), [8], TZ)).toBe("2026-12-21@08");
  });
  test("escolhe o último horário vencido", () => {
    expect(dueSlot(new Date("2026-12-21T23:30:00Z"), [8, 20], TZ)).toBe("2026-12-21@20");
    expect(dueSlot(new Date("2026-12-21T15:00:00Z"), [8, 20], TZ)).toBe("2026-12-21@08");
  });
  test("fuso inválido cai em UTC sem lançar", () => {
    expect(dueSlot(new Date("2026-12-21T09:00:00Z"), [8], "Nao/Existe")).toBe("2026-12-21@08");
  });
});

describe("maybeSendDigest", () => {
  beforeAll(() => { mutable.tz = TZ; });
  const opts = (sent: string[], ok = true) => ({
    repo: new DigestLogRepository(),
    send: async (h: string) => (sent.push(h), ok),
    link: async (_s: string, u: string) => ({ url: u, network: null }),
  });

  test("desligado sem DIGEST_HOURS", async () => {
    mutable.hours = [];
    const sent: string[] = [];
    expect(await maybeSendDigest(() => [deal(1)], { ...opts(sent), now: new Date("2026-12-22T15:00:00Z") })).toBe(false);
    expect(sent).toHaveLength(0);
  });

  test("envia uma vez por horário e não reenvia no ciclo seguinte", async () => {
    mutable.hours = [8];
    const sent: string[] = [];
    const now = new Date("2026-12-23T12:00:00Z");
    expect(await maybeSendDigest(() => [deal(1), deal(2)], { ...opts(sent), now })).toBe(true);
    expect(await maybeSendDigest(() => [deal(1)], { ...opts(sent), now })).toBe(false);
    expect(sent).toHaveLength(1);
  });

  test("falha de envio não registra o horário: o próximo ciclo tenta de novo", async () => {
    mutable.hours = [8];
    const sent: string[] = [];
    const now = new Date("2026-12-24T12:00:00Z");
    expect(await maybeSendDigest(() => [deal(1)], { ...opts(sent, false), now })).toBe(false);
    expect(await maybeSendDigest(() => [deal(1)], { ...opts(sent, true), now })).toBe(true);
  });

  test("dia sem ofertas não envia nem insiste", async () => {
    mutable.hours = [8];
    const sent: string[] = [];
    const now = new Date("2026-12-25T12:00:00Z");
    expect(await maybeSendDigest(() => [], { ...opts(sent), now })).toBe(false);
    expect(await maybeSendDigest(() => [deal(1)], { ...opts(sent), now })).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

test("buildDigest escapa HTML do título", () => {
  const html = buildDigest([{ deal: deal(1), link: { url: "https://l.exemplo/p?a=1&b=2", network: null } }]);
  expect(html).toContain("&lt;b&gt;1&lt;/b&gt;");
  expect(html).toContain("a=1&amp;b=2");
  expect(html).toContain("Top 1 de hoje");
});
