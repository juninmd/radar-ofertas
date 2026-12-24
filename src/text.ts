/** "Café Pilão" -> "cafe pilao": quem digita no celular raramente põe acento. */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Todos os termos aparecem no título, sem diferenciar acento nem caixa. */
export function titleMatcher(terms: string[]): (title: string) => boolean {
  const wanted = terms.map(fold);
  return (title) => {
    const t = fold(title);
    return wanted.every((w) => t.includes(w));
  };
}
