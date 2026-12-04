// Parse de `limit` nas rotas de listagem: valor inválido cai no padrão e o
// resultado fica entre 1 e `max`.
export function parseLimit(raw: string | null, fallback: number, max: number): number {
  // "" também cai no padrão: Number("") vira 0 e derrubava o resultado para 1
  const n = raw ? Number(raw) : NaN;
  return Math.min(Math.max(Number.isFinite(n) ? Math.trunc(n) : fallback, 1), max);
}
