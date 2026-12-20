/** Números e listas em português para as explicações e os motivos das ordens. */

export const n = (x: number, casas = 2) => x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas });
export const reais = (x: number) => `R$ ${x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const listaAtivos = (l: string[]) => (l.length ? (l.length === 1 ? l[0] : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`) : 'todos os ativos da carteira');
export const descreverAlocacao = (l: { ticker: string; percentual: number }[]) => l.map((a) => `${n(a.percentual)}% em ${a.ticker}`).join(', ');
export const plural = (v: number, um: string, varios: string) => `~${n(v, 1)} ${Math.round(v * 10) / 10 === 1 ? um : varios}`;
export const pregoesEmTempo = (x: number) => (x >= 230 ? plural(x / 252, 'ano', 'anos') : x >= 19 ? plural(x / 21, 'mês', 'meses') : plural(x / 5, 'semana', 'semanas'));
export const pctTxt = (x: number) => `${n(x * 100, 1)}%`;
export const ondeFica = (seguro: string[]) => (seguro.length ? `em ${seguro[0]}` : 'no caixa, rendendo o % do CDI do cenário');
export const pesoTxt = (x: number) => `${n(x * 100, 1)}%`;
