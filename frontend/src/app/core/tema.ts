/**
 * Ponte entre os tokens do tema (src/styles/_tokens.scss) e o TypeScript.
 * Use só onde o CSS não alcança, como nas cores dos gráficos (Chart.js não entende variáveis CSS).
 * Para mudar uma cor, mude o token no SCSS: o gráfico acompanha.
 */
export function token(nome: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
  if (!v) console.warn(`Token de tema não encontrado: ${nome}`);
  return v;
}

/** Paleta das séries (mesma ordem em todos os gráficos). */
export const PALETA = [1, 2, 3, 4, 5, 6, 7].map((i) => token(`--grafico-${i}`));
/** Cores extras para quando há muitas séries (comparador). */
export const PALETA_EXTRA = [8, 9, 10, 11, 12, 13].map((i) => token(`--grafico-${i}`));

/** Cores com papel fixo nos gráficos. */
export const GRAFICO = {
  referencia: token('--grafico-referencia'),
  cdi: token('--grafico-cdi'),
  preco: token('--grafico-preco'),
  positivo: token('--grafico-positivo'),
  negativo: token('--grafico-negativo'),
  atual: token('--grafico-atual'),
  compraBorda: token('--grafico-compra-borda'),
  vendaBorda: token('--grafico-venda-borda'),
  texto: token('--grafico-texto'),
  grade: token('--grafico-grade'),
};
