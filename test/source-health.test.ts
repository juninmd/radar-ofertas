import { afterEach, describe, expect, test } from "bun:test";
import { config } from "../src/config.ts";
import { notifyAdmin, recordSourceRun, SourceHealthRepository } from "../src/sourceHealth.ts";

describe("saúde das fontes", () => {
  test("avisa uma vez ao chegar no limite de coletas vazias e de novo quando a loja volta", async () => {
    const repo = new SourceHealthRepository();
    const msgs: string[] = [];
    const notify = async (h: string) => (msgs.push(h), true);
    const run = (n: number) => recordSourceRun("lojab-teste", n, repo, notify, 3);

    await run(5);
    await run(0); await run(0);
    expect(msgs).toHaveLength(0);
    await run(0);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("sem dados há 3");
    await run(0); await run(0);
    expect(msgs).toHaveLength(1); // não repete a cada coleta
    await run(4);
    expect(msgs).toHaveLength(2);
    expect(msgs[1]).toContain("voltou");
    expect(repo.emptyStreak("lojab-teste")).toBe(0);
  });

  test("limite 0 desliga o aviso, mas continua gravando", async () => {
    const repo = new SourceHealthRepository();
    const msgs: string[] = [];
    for (let i = 0; i < 5; i++) await recordSourceRun("lojac-teste", 0, repo, async (h) => (msgs.push(h), true), 0);
    expect(msgs).toHaveLength(0);
    expect(repo.emptyStreak("lojac-teste")).toBe(5);
  });

  test("status resume a última coleta e a última com dados", async () => {
    const repo = new SourceHealthRepository();
    await recordSourceRun("lojad-teste", 7, repo, async () => true, 3);
    await recordSourceRun("lojad-teste", 0, repo, async () => true, 3);
    const s = repo.status().find((x) => x.source === "lojad-teste")!;
    expect(s.lastItems).toBe(0);
    expect(s.emptyStreak).toBe(1);
    expect(s.lastOkAt).not.toBeNull();
  });
});

describe("aviso interno não vai para o canal das ofertas", () => {
  const mutable = config.telegram as { chatId: string; adminChatId: string; botToken: string; enabled: boolean };
  const original = { ...mutable };
  afterEach(() => { Object.assign(mutable, original); });
  const sentTo = async (adminChatId: string) => {
    Object.assign(mutable, { chatId: "@canal", adminChatId });
    const chats: string[] = [];
    await notifyAdmin("<b>Loja sem dados</b>", async (chat) => (chats.push(chat), true));
    return chats;
  };

  test("vai ao chat de administração quando ele existe", async () => {
    expect(await sentTo("123")).toEqual(["123"]);
  });
  test("a coleta usa esse caminho: o canal não recebe nada", async () => {
    Object.assign(mutable, { chatId: "@canal", adminChatId: "123", botToken: "FAKE", enabled: true });
    const saved = { fetch: globalThis.fetch, env: process.env.TELEGRAM_ENABLED };
    process.env.TELEGRAM_ENABLED = "true";
    const chats: string[] = [];
    globalThis.fetch = (async (_u: string, init: RequestInit) => (chats.push(JSON.parse(String(init.body)).chat_id), new Response("{}"))) as unknown as typeof fetch;
    try {
      for (let i = 0; i < 3; i++) await recordSourceRun("lojae-teste", 0, undefined, undefined, 3);
    } finally {
      globalThis.fetch = saved.fetch;
      process.env.TELEGRAM_ENABLED = saved.env;
    }
    expect(chats).toEqual(["123"]);
  });
  test("sem chat de administração, ou com o próprio canal nele, só log", async () => {
    expect(await sentTo("")).toEqual([]);
    expect(await sentTo(" @Canal")).toEqual([]);
  });
});
