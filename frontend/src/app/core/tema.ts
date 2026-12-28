import { temaAtivo } from './aparencia';

/**
 * Ponte entre os tokens do tema (src/styles/_tokens.scss e _tema-claro.scss) e o TypeScript.
 * Use só onde o CSS não alcança, como nas cores dos gráficos (Chart.js não entende variáveis CSS).
 * Toda leitura depende de `temaAtivo`: um computed que usa estas cores refaz a conta quando o tema muda.
 * Por isso leia dentro do computed; não guarde a cor numa constante do módulo.
 */
const guardadas = new Map<string, string>();
export function token(nome: string): string {
  const chave = `${temaAtivo()}|${nome}`;
  const pronto = guardadas.get(chave);
  if (pronto) return pronto;
  const v = getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
  if (v) guardadas.set(chave, v);
  else console.warn(`Token de tema não encontrado: ${nome}`);
  return v;
}

const serie = (ids: number[]) => ids.map((i) => token(`--grafico-${i}`));
/** Paleta das séries (mesma ordem em todos os gráficos). */
export const paleta = () => serie([1, 2, 3, 4, 5, 6, 7]);
/** Cores extras para quando há muitas séries (comparador). */
export const paletaExtra = () => serie([8, 9, 10, 11, 12, 13]);

/** Cores com papel fixo nos gráficos. */
export const GRAFICO = {
  get referencia() { return token('--grafico-referencia'); },
  get cdi() { return token('--grafico-cdi'); },
  get preco() { return token('--grafico-preco'); },
  get positivo() { return token('--grafico-positivo'); },
  get negativo() { return token('--grafico-negativo'); },
  get atual() { return token('--grafico-atual'); },
  get compraBorda() { return token('--grafico-compra-borda'); },
  get vendaBorda() { return token('--grafico-venda-borda'); },
  get texto() { return token('--grafico-texto'); },
  get grade() { return token('--grafico-grade'); },
};
