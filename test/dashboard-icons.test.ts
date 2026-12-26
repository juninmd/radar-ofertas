import { describe, expect, test } from "bun:test";

const html = await Bun.file(new URL("../public/index.html", import.meta.url)).text();
const table = html.match(/const ICONS = \{([\s\S]*?)\n {6}\};/)?.[1] ?? "";
const available = new Set([...table.matchAll(/^ *"([a-z0-9-]+)":/gm)].map((m) => m[1]!));

// Nomes escritos no HTML, nas categorias, nos indicadores, nos comandos da paleta e nos avisos.
const used = new Set(
  [
    /data-lucide="([a-z0-9-]+)"/g,
    /^ {8}"?[a-z-]+"?: \["[^"]+", "([a-z0-9-]+)"\],$/gm,
    /\["k-[a-z]+", "[^"]+", "([a-z0-9-]+)"/g,
    /\bi: "([a-z0-9-]+)"/g,
    /toast\(.*"(?:signal|good|bad)", "([a-z0-9-]+)"\)/g,
    /kind === "(?:bad|good)" \? "([a-z0-9-]+)"/g,
  ].flatMap((re) => [...html.matchAll(re)].map((m) => m[1]!)),
);

describe("ícones do painel", () => {
  test("todo ícone usado está na página", () => {
    expect(used.size).toBeGreaterThan(50);
    expect([...used].filter((name) => !available.has(name))).toEqual([]);
  });

  test("a página não carrega script de terceiros", () => {
    expect(html).not.toMatch(/<script[^>]+src=["']https?:/);
  });
});
