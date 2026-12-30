import type { ResultadoBacktest } from '../core/laboratorio';

type Entrada = Pick<ResultadoBacktest, 'comEstrategias' | 'semEstrategias'>;
export interface Sinal { id: 'manter' | 'cdi' | 'queda' | 'metades'; rotulo: string; ok: boolean; com: number; ref: number; tipo: 'diferenca' | 'comparacao' }

/** Rendimento de cada metade do período (o corte é o ponto do meio da série com estratégias). */
function metades(r: Entrada): [number, number] | null {
  const com = r.comEstrategias.pontos;
  const sem = new Map(r.semEstrategias.pontos.map((p) => [p.data, p.cota]));
  if (com.length < 5) return null;
  const [a, m, f] = [com[0], com[Math.floor((com.length - 1) / 2)], com[com.length - 1]];
  const [sa, sm, sf] = [a, m, f].map((p) => sem.get(p.data));
  if (!sa || !sm || !sf || !a.cota || !m.cota) return null;
  return [m.cota / a.cota - sm / sa, f.cota / m.cota - sf / sm];
}

/** O que pesa na decisão de usar as estratégias, só com comparações do próprio teste. */
export function sinaisDoTeste(r: Entrada): Sinal[] {
  const com = r.comEstrategias.metricas;
  const sem = r.semEstrategias.metricas;
  if (!com || !sem) return [];
  const [qc, qs] = [Math.abs(com.drawdownMaximo), Math.abs(sem.drawdownMaximo)];
  const m = metades(r);
  return [
    { id: 'manter', rotulo: 'Rende mais que não mexer', ok: com.rentabilidade > sem.rentabilidade, com: com.rentabilidade, ref: sem.rentabilidade, tipo: 'diferenca' },
    { id: 'cdi', rotulo: 'Rende mais que o CDI', ok: com.rentabilidade > com.cdiPeriodo, com: com.rentabilidade, ref: com.cdiPeriodo, tipo: 'diferenca' },
    { id: 'queda', rotulo: 'Cai menos no pior momento', ok: qc < qs, com: -qc, ref: -qs, tipo: 'comparacao' },
    ...(m ? [{ id: 'metades' as const, rotulo: 'Ganha nas duas metades do período', ok: m[0] > 0 && m[1] > 0, com: m[0], ref: m[1], tipo: 'comparacao' as const }] : []),
  ];
}

/** Barras a partir do zero: posição e largura em % do quadro. */
export function barras(valores: number[]): { esquerda: number; largura: number }[] {
  const min = Math.min(0, ...valores);
  const faixa = Math.max(0, ...valores) - min || 1;
  return valores.map((v) => ({ esquerda: ((Math.min(0, v) - min) / faixa) * 100, largura: (Math.abs(v) / faixa) * 100 }));
}
