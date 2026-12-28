import { valorDe } from './carteira';
import { Periodo } from './periodo';
import { Movimentacao, PontoHistoricoAtivo, TipoAtivo } from './types';
import { round2 } from './util';

export interface PrecoHist {
  data: string; // YYYY-MM-DD
  preco: number;
}

/** De onde veio o preço usado: cotação real (histórico/atual), último preço de negociação ou o próprio custo. */
export type FontePreco = 'cotacao' | 'negociacao' | 'custo';

export interface DesempenhoPosicao {
  quantidadeFim: number;
  custoFim: number;
  valorFim: number;
  valorInicio: number;
  comprasPeriodo: number;
  /** Variação do resultado não realizado entre o início e o fim do período. */
  resultadoPeriodo: number;
  /** (variação do não realizado + realizado no período) ÷ (valor no início + compras no período). */
  rentabilidadePeriodo: number;
  /** true se algum preço usado não é uma cotação real (falta histórico). */
  precoAproximado: boolean;
  resultadoIndisponivel: boolean;
}

const JANELA_COTACAO_DIAS = 10; // fim de semana + feriados prolongados

const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export function diaAnterior(data: string): string {
  return new Date(Date.parse(data) - 86_400_000).toISOString().slice(0, 10);
}

/** Quantidade e custo da posição ao fim do dia `data`. */
export function estadoEm(historico: PontoHistoricoAtivo[], data: string): { quantidade: number; custo: number } {
  let ultimo: PontoHistoricoAtivo | undefined;
  for (const p of historico) if (p.data <= data) ultimo = p; // histórico já vem em ordem cronológica
  return { quantidade: ultimo?.quantidade ?? 0, custo: ultimo?.custo ?? 0 };
}

const SEM_COTACAO: TipoAtivo[] = ['RENDA_FIXA', 'TESOURO'];

export function precoEm(
  data: string,
  tipo: TipoAtivo,
  estado: { quantidade: number; custo: number },
  precos: PrecoHist[],
  movs: Movimentacao[],
): { preco: number; fonte: FontePreco } {
  const pm = estado.quantidade > 0 ? estado.custo / estado.quantidade : 0;
  if (SEM_COTACAO.includes(tipo)) return { preco: pm, fonte: 'cotacao' }; // renda fixa vale o que foi aplicado
  let h: PrecoHist | undefined;
  for (const p of precos) if (p.data <= data) h = p;
  if (h && diasEntre(h.data, data) <= JANELA_COTACAO_DIAS) return { preco: h.preco, fonte: 'cotacao' };
  let negocio: Movimentacao | undefined;
  for (const m of movs) {
    if ((m.categoria === 'COMPRA' || m.categoria === 'VENDA') && m.data <= data && m.preco && m.preco > 0) negocio = m;
  }
  if (negocio) return { preco: negocio.preco!, fonte: 'negociacao' };
  return { preco: pm, fonte: 'custo' };
}

export function desempenhoPeriodo(a: {
  tipo: TipoAtivo;
  historico: PontoHistoricoAtivo[];
  movimentacoes: Movimentacao[]; // do ativo, ativas, em ordem cronológica
  precos: PrecoHist[]; // fechamentos do ativo, em ordem cronológica
  cotacaoAtual: number | null;
  realizadoPeriodo: number;
  periodo: Periodo;
  hoje: string;
}): DesempenhoPosicao {
  const fim = a.periodo.fim ?? a.hoje;
  const ini = a.periodo.inicio ? diaAnterior(a.periodo.inicio) : null;

  const eFim = estadoEm(a.historico, fim);
  let pFim = precoEm(fim, a.tipo, eFim, a.precos, a.movimentacoes);
  // Até hoje vale a cotação atual (a mesma exibida na tabela), quando existir
  if (!a.periodo.fim && a.cotacaoAtual !== null && !SEM_COTACAO.includes(a.tipo)) pFim = { preco: a.cotacaoAtual, fonte: 'cotacao' };
  const valorFim = eFim.quantidade > 0 ? eFim.quantidade * pFim.preco : 0;

  let valorInicio = 0;
  let custoInicio = 0;
  let aproximado = eFim.quantidade > 0 && pFim.fonte !== 'cotacao';
  /** Havia posição no início mas não há cotação daquela data: a variação do período não pode ser calculada. */
  let indisponivel = false;
  if (ini) {
    const eIni = estadoEm(a.historico, ini);
    custoInicio = eIni.custo;
    if (eIni.quantidade > 0) {
      const pIni = precoEm(ini, a.tipo, eIni, a.precos, a.movimentacoes);
      valorInicio = eIni.quantidade * pIni.preco;
      if (pIni.fonte !== 'cotacao') {
        aproximado = true;
        indisponivel = true;
      }
    }
  }

  const comprasPeriodo = a.movimentacoes
    .filter((m) => m.categoria === 'COMPRA' && (!a.periodo.inicio || m.data >= a.periodo.inicio) && m.data <= fim)
    .reduce((s, m) => s + (valorDe(m) ?? 0) + (m.taxas ?? 0), 0);

  const nrFim = eFim.quantidade > 0 ? valorFim - eFim.custo : 0;
  const nrIni = valorInicio - custoInicio;
  const resultado = nrFim - nrIni;
  const base = valorInicio + comprasPeriodo;
  return {
    quantidadeFim: eFim.quantidade,
    custoFim: round2(eFim.custo),
    valorFim: round2(valorFim),
    valorInicio: round2(valorInicio),
    comprasPeriodo: round2(comprasPeriodo),
    resultadoPeriodo: indisponivel ? 0 : round2(resultado),
    rentabilidadePeriodo: !indisponivel && base > 0 ? (resultado + a.realizadoPeriodo) / base : 0,
    resultadoIndisponivel: indisponivel,
    precoAproximado: aproximado,
  };
}

const ehDiaUtil = (data: string) => {
  const dow = new Date(`${data}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6;
};

/** Último dia útil (seg–sex) com preço gravado até `hoje`: no fim de semana, a variação mostrada é a de sexta-feira. */
export function ultimoPregao(precos: PrecoHist[], hoje: string): string | null {
  let ultimo: string | null = null;
  for (const p of precos) if (p.data <= hoje && ehDiaUtil(p.data) && (!ultimo || p.data > ultimo)) ultimo = p.data;
  return ultimo;
}

export interface DesempenhoDia {
  /** Ganho ou perda da posição no pregão `data`, já sem o dinheiro que entrou ou saiu nele. */
  resultado: number;
  /** resultado ÷ (valor no fechamento anterior + compras do dia). Sem operação no dia é a variação da cotação. */
  variacao: number;
  base: number;
}

/**
 * Desempenho da posição no pregão `pregao`: cotação atual contra o fechamento anterior.
 * Devolve null quando não dá para saber (sem cotação do próprio pregão ou sem fechamento anterior).
 */
export function desempenhoDoDia(a: {
  tipo: TipoAtivo;
  historico: PontoHistoricoAtivo[];
  movimentacoes: Movimentacao[];
  precos: PrecoHist[];
  cotacaoAtual: number | null;
  realizadoNoDia: number;
  pregao: string;
  hoje: string;
}): DesempenhoDia | null {
  if (!SEM_COTACAO.includes(a.tipo) && (a.cotacaoAtual === null || ultimoPregao(a.precos, a.hoje) !== a.pregao)) return null;
  const d = desempenhoPeriodo({
    tipo: a.tipo, historico: a.historico, movimentacoes: a.movimentacoes, precos: a.precos, cotacaoAtual: a.cotacaoAtual,
    realizadoPeriodo: a.realizadoNoDia, periodo: { inicio: a.pregao, fim: null } as Periodo, hoje: a.hoje,
  });
  if (d.resultadoIndisponivel) return null;
  const base = d.valorInicio + d.comprasPeriodo;
  if (base <= 0) return null;
  return { resultado: round2(d.resultadoPeriodo + a.realizadoNoDia), variacao: d.rentabilidadePeriodo, base: round2(base) };
}

/**
 * Resultado da carteira no mês: variação do não realizado + lucro das vendas. Quem não tem cotação do início do mês
 * fica fora da variação e é contado em `semCotacao`. `cota` é a rentabilidade por cotas; sem ela, resultado ÷ base.
 */
export function resultadoDoMes(
  posicoes: (Pick<DesempenhoPosicao, 'resultadoPeriodo' | 'valorInicio' | 'comprasPeriodo' | 'resultadoIndisponivel'> & { realizadoPeriodo: number })[],
  cota: number | null,
): { resultado: number; variacao: number; semCotacao: number } | null {
  const com = posicoes.filter((p) => !p.resultadoIndisponivel);
  const base = com.reduce((s, p) => s + p.valorInicio + p.comprasPeriodo, 0);
  if (base <= 0) return null;
  const resultado = round2(com.reduce((s, p) => s + p.resultadoPeriodo, 0) + posicoes.reduce((s, p) => s + p.realizadoPeriodo, 0));
  return { resultado, variacao: cota ?? resultado / base, semCotacao: posicoes.length - com.length };
}
