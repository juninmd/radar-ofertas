import { describe, expect, test } from "bun:test";
import { parseLimit } from "../src/query.ts";

describe("parseLimit", () => {
  test("?limit= vazio usa o padrão, não 1 (Number('') é 0)", () => {
    expect(parseLimit("", 50, 200)).toBe(50);
  });

  test("ausente, inválido e fora da faixa", () => {
    expect(parseLimit(null, 50, 200)).toBe(50);
    expect(parseLimit("abc", 50, 200)).toBe(50);
    expect(parseLimit("0", 50, 200)).toBe(1);
    expect(parseLimit("9999", 50, 200)).toBe(200);
    expect(parseLimit("12.7", 50, 200)).toBe(12);
  });
});
