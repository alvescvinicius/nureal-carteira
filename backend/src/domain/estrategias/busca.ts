/**
 * Ajuste um a um: procura o melhor valor de cada parâmetro, um por vez, mantendo os outros no melhor achado até ali.
 *
 *   1. Para cada parâmetro, testa a faixa inteira que ele aceita (pontos espalhados, mais denso perto dos valores
 *      pequenos, mais os valores sugeridos) e fica com o melhor.
 *   2. Refina em volta do melhor: testa os pontos do meio até os vizinhos, chegando cada vez mais perto do melhor ponto.
 *   3. Passa para o próximo parâmetro. Terminada a volta, começa outra (o melhor de um pode mudar o do outro) até
 *      nenhuma volta melhorar ou acabar o limite de voltas.
 *
 * Serve para uma estratégia sozinha e para uma combinação (as dimensões são os parâmetros de todas elas).
 */
import { Campo } from './tipos';

/** Tamanho da busca um a um. Mais pontos e voltas = mais perto do melhor ponto, mais demorado. */
export const BUSCA_UM_A_UM = {
  /** Pontos da varredura de cada parâmetro (a faixa em passos iguais e a escala que cresce aos poucos, cada uma). */
  pontosPorParametro: 12,
  /** Quantas vezes refina em volta do melhor valor de um parâmetro (cada vez, metade da distância até os vizinhos). */
  refinos: 4,
  /** Voltas por todos os parâmetros (para quando uma volta não melhora nada). */
  voltas: 3,
};

/** Um parâmetro que a busca move: como ler o valor atual e como montar a variação (null = inválida). */
export interface Dimensao<X> {
  rotulo: string;
  campo: Campo;
  valor(x: X): number;
  com(x: X, v: number): X | null;
}

/** Inteiro, no passo dos botões da tela ou com 2 casas: valores que dá para digitar e ler. */
const arred = (c: Campo, v: number) => {
  if (c.inteiro) return Math.round(v);
  const passo = c.passo ?? 0.01;
  return Math.round(Math.round(v / passo) * passo * 100) / 100;
};

/** Limites da busca para um parâmetro: os da validação; sem eles, os valores sugeridos (com folga). */
export function faixaDoCampo(c: Campo): [number, number] | null {
  const sug = c.sugestoes ?? [];
  let hi = c.maximo ?? (sug.length ? Math.max(...sug) * 2 : undefined);
  let lo = c.minimo ?? (c.acimaDe !== undefined ? undefined : sug.length ? Math.min(...sug) : undefined);
  if (hi === undefined) return null;
  if (lo === undefined) {
    // "maior que acimaDe": começa logo acima (1 para inteiros; um milésimo da faixa para decimais)
    const base = c.acimaDe ?? 0;
    lo = c.inteiro ? Math.floor(base) + 1 : base + (hi - base) / 1000;
  }
  if (!(hi > lo)) return null;
  return [lo, hi];
}

/**
 * Valores testados na varredura de um parâmetro: a faixa toda em passos iguais, uma escala que cresce aos poucos
 * (mais pontos nos valores pequenos, onde costuma estar o que importa: 2%, 3%, 5%…), os sugeridos e os `extras`
 * (ex.: o valor atual). Ordenados e sem repetição.
 */
export function valoresDoCampo(c: Campo, extras: number[] = [], pontos = BUSCA_UM_A_UM.pontosPorParametro): number[] {
  const f = faixaDoCampo(c);
  const vals = new Set<number>([...(c.sugestoes ?? []), ...extras]);
  if (f) {
    const [lo, hi] = f;
    for (let i = 0; i < pontos; i++) vals.add(lo + ((hi - lo) * i) / (pontos - 1));
    // escala geométrica a partir do primeiro valor positivo
    const g0 = lo > 0 ? lo : Math.min(hi, c.inteiro ? 1 : (hi - lo) / 1000);
    if (hi / g0 > 4) for (let i = 0; i < pontos; i++) vals.add(g0 * Math.pow(hi / g0, i / (pontos - 1)));
  }
  return [...new Set([...vals].map((v) => arred(c, v)))]
    .filter((v) => (!f || (v >= f[0] - 1e-9 && v <= f[1] + 1e-9)) && (c.acimaDe === undefined || v > c.acimaDe))
    .sort((a, b) => a - b);
}

export interface ResultadoUmAUm<X> {
  melhor: X;
  nota: number;
  /** Pontos avaliados nesta busca (os repetidos vêm do cache de quem chamou). */
  testados: number;
  voltas: number;
  /** Parou pelo limite de tempo. */
  interrompida: boolean;
}

/**
 * Ajusta os parâmetros um a um a partir de `inicial`. `nota` diz o quanto um conjunto é bom (maior = melhor; null =
 * não deu para simular) e deve guardar o que já calculou (a busca repete pontos). Empate fica com o valor atual.
 */
export async function ajustarUmAUm<X>(a: {
  inicial: X;
  dimensoes: Dimensao<X>[];
  nota(x: X): Promise<number | null>;
  voltas?: number;
  refinos?: number;
  parar?(): boolean;
}): Promise<ResultadoUmAUm<X>> {
  const voltas = a.voltas ?? BUSCA_UM_A_UM.voltas;
  const refinos = a.refinos ?? BUSCA_UM_A_UM.refinos;
  let melhor = a.inicial;
  let nb = (await a.nota(melhor)) ?? -Infinity;
  let testados = 1;
  let v = 0;
  for (; v < voltas; v++) {
    let mudou = false;
    for (const d of a.dimensoes) {
      if (a.parar?.()) return { melhor, nota: nb, testados, voltas: v + 1, interrompida: true };
      const atual = d.valor(melhor);
      // 1) varredura da faixa
      const notas = new Map<number, number>([[atual, nb]]);
      const testar = async (valor: number) => {
        const x = d.com(melhor, valor);
        if (!x) return null;
        testados++;
        const n = await a.nota(x);
        if (n !== null) notas.set(valor, n);
        return n;
      };
      for (const valor of valoresDoCampo(d.campo, [atual])) if (valor !== atual && !a.parar?.()) await testar(valor);
      // 2) refino em volta do melhor da varredura
      for (let r = 0; r < refinos && !a.parar?.(); r++) {
        const ordem = [...notas.keys()].sort((x, y) => x - y);
        const ix = ordem.indexOf(melhorValor(notas, atual));
        let achou = false;
        for (const viz of [ordem[ix - 1], ordem[ix + 1]]) {
          if (viz === undefined) continue;
          const meio = arred(d.campo, (ordem[ix] + viz) / 2);
          if (notas.has(meio)) continue;
          await testar(meio);
          achou = true;
        }
        if (!achou) break;
      }
      const escolhido = melhorValor(notas, atual);
      if (escolhido !== atual && notas.get(escolhido)! > nb + 1e-12) {
        melhor = d.com(melhor, escolhido)!;
        nb = notas.get(escolhido)!;
        mudou = true;
      }
    }
    if (!mudou) { v++; break; }
  }
  return { melhor, nota: nb, testados, voltas: v, interrompida: false };
}

/** O valor de maior nota; empate fica com o atual (e depois com o menor valor). */
function melhorValor(notas: Map<number, number>, atual: number): number {
  let melhor = atual;
  let nb = notas.get(atual) ?? -Infinity;
  for (const [v, n] of [...notas].sort((x, y) => x[0] - y[0])) if (n > nb + 1e-12) { melhor = v; nb = n; }
  return melhor;
}
