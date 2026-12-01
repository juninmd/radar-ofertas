// Ordem de coleta: fontes prioritárias (ex.: magalu) rodam primeiro e, com
// concorrência limitada, não ficam esperando as demais. Fora da prioridade, a
// ordem configurada é preservada.
export function orderSources(sources: string[], priority: string[]): string[] {
  const rank = new Map(priority.map((s, i) => [s.toLowerCase(), i]));
  return [...sources].sort(
    (a, b) => (rank.get(a.toLowerCase()) ?? priority.length) - (rank.get(b.toLowerCase()) ?? priority.length),
  );
}
