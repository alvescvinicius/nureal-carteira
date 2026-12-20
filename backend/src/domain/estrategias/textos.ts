/** Números e listas em português para as explicações e os motivos das ordens. */

/*
 * Formatadores criados uma vez: `toLocaleString` com opções monta um Intl.NumberFormat novo a cada chamada, e os motivos
 * das ordens são escritos milhares de vezes por busca (era quase metade do tempo do otimizador e do combinador).
 */
const formatos = new Map<number, Intl.NumberFormat>();
const formato = (casas: number) => {
  let f = formatos.get(casas);
  if (!f) formatos.set(casas, (f = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas })));
  return f;
};
const formatoReais = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const n = (x: number, casas = 2) => formato(casas).format(x);
export const reais = (x: number) => `R$ ${formatoReais.format(x)}`;
export const listaAtivos = (l: string[]) => (l.length ? (l.length === 1 ? l[0] : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`) : 'todos os ativos da carteira');
export const descreverAlocacao = (l: { ticker: string; percentual: number }[]) => l.map((a) => `${n(a.percentual)}% em ${a.ticker}`).join(', ');
export const plural = (v: number, um: string, varios: string) => `~${n(v, 1)} ${Math.round(v * 10) / 10 === 1 ? um : varios}`;
export const pregoesEmTempo = (x: number) => (x >= 230 ? plural(x / 252, 'ano', 'anos') : x >= 19 ? plural(x / 21, 'mês', 'meses') : plural(x / 5, 'semana', 'semanas'));
export const pctTxt = (x: number) => `${n(x * 100, 1)}%`;
export const ondeFica = (seguro: string[]) => (seguro.length ? `em ${seguro[0]}` : 'no caixa, rendendo o % do CDI do cenário');
export const pesoTxt = (x: number) => `${n(x * 100, 1)}%`;
