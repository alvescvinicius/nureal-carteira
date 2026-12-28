import { round2 } from './util';

export const PERIODOS = ['mes', 'mes_anterior', '3m', '6m', '12m', 'ano', 'total'] as const;
export type PeriodoId = (typeof PERIODOS)[number];

export interface Periodo {
  id: PeriodoId;
  inicio: string | null; // YYYY-MM-DD; null = desde o começo
  fim: string | null; // YYYY-MM-DD; null = até hoje
  rotulo: string;
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/**
 * Intervalos (o resultado conta a partir do fechamento da véspera de `inicio`):
 *  mes = do dia 1 do mês atual até hoje; mes_anterior = o mês passado inteiro;
 *  3m = últimos 3 meses até hoje, com a mesma base do Comparador, dos cenários e da Rentabilidade; ano = 1º de janeiro até hoje.
 */
export function resolverPeriodo(id: PeriodoId, hoje: string): Periodo {
  const y = Number(hoje.slice(0, 4));
  const m = Number(hoje.slice(5, 7)) - 1;
  switch (id) {
    case 'mes': return { id, inicio: iso(y, m, 1), fim: null, rotulo: 'Mês atual' };
    case 'mes_anterior': return { id, inicio: iso(y, m - 1, 1), fim: iso(y, m, 0), rotulo: 'Mês anterior' };
    case '3m':
    case '6m':
    case '12m': {
      const meses = Number(id.slice(0, -1));
      return { id, inicio: iso(y, m - meses, Number(hoje.slice(8, 10)) + 1), fim: null, rotulo: `Últimos ${meses} meses` };
    }
    case 'ano': return { id, inicio: iso(y, 0, 1), fim: null, rotulo: `Ano ${y}` };
    default: return { id: 'total', inicio: null, fim: null, rotulo: 'Total' };
  }
}

export const noPeriodo = (data: string, p: Periodo) => (!p.inicio || data >= p.inicio) && (!p.fim || data <= p.fim);

export function somarPorTicker<T extends { ticker: string; data: string }>(
  itens: T[], p: Periodo, valor: (i: T) => number,
): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const i of itens) if (noPeriodo(i.data, p)) mapa.set(i.ticker, round2((mapa.get(i.ticker) ?? 0) + valor(i)));
  return mapa;
}
