import { hojeISO } from '../shared/formatos';

/** Períodos do app. O padrão de toda tela é o mês atual; o do backtest, 12 meses. */
export type PeriodoTela = 'mes' | '3m' | '6m' | '12m' | 'ano' | 'tudo';
export const PERIODO_PADRAO: PeriodoTela = 'mes';
export const MESES_BACKTEST = 12;

export interface Opcao<T extends string = string> { id: T; rotulo: string; }

export const PERIODOS_TELA: Opcao<PeriodoTela>[] = [
  { id: 'mes', rotulo: 'Mês' }, { id: '3m', rotulo: '3M' }, { id: '6m', rotulo: '6M' }, { id: '12m', rotulo: '12M' }, { id: 'ano', rotulo: 'Ano' }, { id: 'tudo', rotulo: 'Tudo' },
];
export const NOME_PERIODO: Record<PeriodoTela, string> = {
  mes: 'neste mês', '3m': 'em 3 meses', '6m': 'em 6 meses', '12m': 'em 12 meses', ano: 'neste ano', tudo: 'desde o início',
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

export const mesAtual = () => hojeISO().slice(0, 7);

export function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split('-').map(Number);
  return iso(new Date(Date.UTC(a, m - 1 + n, 1))).slice(0, 7);
}

/** Dia de referência do período: o resultado conta a partir do fechamento dele. Vazio = desde o início. */
export function baseDoPeriodo(p: PeriodoTela, hoje = hojeISO()): string {
  const [a, m, d] = hoje.split('-').map(Number);
  if (p === 'tudo') return '';
  if (p === 'mes') return iso(new Date(Date.UTC(a, m - 1, 0)));
  if (p === 'ano') return `${a - 1}-12-31`;
  return iso(new Date(Date.UTC(a, m - 1 - { '3m': 3, '6m': 6, '12m': 12 }[p], d)));
}

/** Último dia de pregão até a data (fim de semana volta para sexta; 31/12 não tem pregão). */
export function diaDePregao(data: string): string {
  if (!data) return '';
  const d = new Date(`${data}T12:00:00Z`);
  if (data.endsWith('-12-31')) d.setUTCDate(30);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return iso(d);
}
