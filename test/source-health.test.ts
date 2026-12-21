import { describe, expect, test } from "bun:test";
import { recordSourceRun, SourceHealthRepository } from "../src/sourceHealth.ts";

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
