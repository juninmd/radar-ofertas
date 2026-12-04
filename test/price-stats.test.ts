import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "radar-stats-")), "test.sqlite");
process.env.TELEGRAM_ENABLED = "false";
process.env.CLUSTER_DATABASE_URL = "";
process.env.SEASON_MODE = "off";

const repos = await import("../src/repositories.ts");
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-10T00:00:00Z");

function seed(name: string, rows: [number, string][]) {
  const pr = new repos.PriceRepository();
  const pid = new repos.ProductRepository().upsert(
    { source: "amazon", externalId: name, title: name, url: "https://x", price: 1, query: "q" } as any,
    "tv-audio",
  );
  const ins = (pr as any).db.query("INSERT INTO price_history (product_id, price, captured_at) VALUES ($p, $v, $t)");
  for (const [v, t] of rows) ins.run({ $p: pid, $v: v, $t: t });
  return { pr, pid };
}

describe("getStats: janela, mínimo histórico e fallback", () => {
  test("mínimo histórico vem de todo o histórico, não só da janela", () => {
    // R$ 50 há 200 dias: fora da janela de 60 dias, mas é o menor preço de todos os tempos
    const { pr, pid } = seed("old-low", [
      [50, "2026-04-01 10:00:00"],
      [100, "2026-10-20 10:00:00"],
      [102, "2026-10-25 10:00:00"],
      [101, "2026-11-01 10:00:00"],
    ]);
    const st = pr.getStats(pid, { days: 60, now: NOW });
    expect(st.count).toBe(3);
    expect(st.min).toBe(50);
    expect(st.min30d).toBe(100);
    expect(st.median).toBe(101);
  });

  test("janela com poucas leituras cai no histórico total (fallback)", () => {
    const { pr, pid } = seed("sparse", [
      [80, "2026-01-01 10:00:00"],
      [82, "2026-02-01 10:00:00"],
      [81, "2026-03-01 10:00:00"],
      [79, "2026-04-01 10:00:00"],
    ]);
    const st = pr.getStats(pid, { days: 60, now: NOW });
    expect(st.count).toBe(4);
    expect(st.min).toBe(79);
  });

  test("pré-evento lê só o intervalo pedido", () => {
    const { pr, pid } = seed("pre-event", [
      [200, "2026-08-01 10:00:00"],
      [210, "2026-08-05 10:00:00"],
      [220, "2026-08-10 10:00:00"],
      [100, "2026-10-20 10:00:00"],
      [101, "2026-10-25 10:00:00"],
      [102, "2026-10-28 10:00:00"],
    ]);
    const st = pr.getStats(pid, {
      days: 60, now: NOW,
      preEventCutoff: new Date("2026-09-01T00:00:00Z"), preEventDays: 60,
    });
    expect(st.preEventCount).toBe(3);
    expect(st.preEventMedian).toBe(210);
  });
});
