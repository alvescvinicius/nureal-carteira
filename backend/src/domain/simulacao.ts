import { calcularCarteira } from './carteira';
import { ALIQUOTAS, aliquotaDoAtivo, ApuracaoMensal, calcularIR, ConfigIR } from './imposto';
import { calcularProgressoMeta, Meta, ProgressoMeta } from './metas';
import { Ativo, Movimentacao, Posicao, ResultadoCarteira, VendaRealizada } from './types';
import { mesDe, round2 } from './util';

export interface OperacaoSimulada {
  ticker: string;
  tipo: 'COMPRA' | 'VENDA';
  quantidade: number;
  preco: number;
  data: string;
  taxas?: number;
}

export interface Cenario {
  totais: ResultadoCarteira['totais'];
  irAno: number;
  apuracaoMeses: ApuracaoMensal[];
  meta: ProgressoMeta;
  posicoes: Pick<Posicao, 'ticker' | 'quantidade' | 'precoMedio' | 'custo' | 'valorMercado' | 'lucroNaoRealizado'>[];
}

/** Venda simulada com o IR estimado da própria operação (a apuração do mês, com compensações, está em `depois`). */
export interface VendaSimulada extends VendaRealizada {
  aliquota: number;
  irEstimado: number;
  liquido: number; // valor da venda menos o IR estimado
  lucroLiquido: number;
  observacaoIR: string;
}

export interface ResultadoSimulacao {
  antes: Cenario;
  depois: Cenario;
  vendasSimuladas: VendaSimulada[];
  diferenca: {
    lucroRealizado: number;
    irAno: number;
    realizadoMeta: number;
    patrimonio: number;
  };
  avisos: string[];
}

export interface Contexto {
  movimentacoes: Movimentacao[];
  ativos: Map<string, Ativo>;
  cotacoes: Map<string, number>;
  configIR: ConfigIR;
  meta: Meta | null;
  hoje: string;
}

function cenario(ctx: Contexto, movs: Movimentacao[], ano: number, meses: string[], tickers: string[]): Cenario {
  const carteira = calcularCarteira(movs, ctx.ativos, ctx.cotacoes);
  const ir = calcularIR(carteira.vendas, carteira.proventos, ctx.configIR);
  const todas = [...carteira.posicoes, ...carteira.encerradas];
  return {
    totais: carteira.totais,
    irAno: round2(ir.meses.filter((m) => m.mes.startsWith(String(ano))).reduce((s, m) => s + m.impostoTotal, 0)),
    apuracaoMeses: ir.meses.filter((m) => meses.includes(m.mes)),
    meta: calcularProgressoMeta(ano, ctx.meta, carteira, ir, ctx.hoje),
    posicoes: tickers.map((t) => {
      const p = todas.find((x) => x.ticker === t);
      return {
        ticker: t,
        quantidade: p?.quantidade ?? 0,
        precoMedio: round2(p?.precoMedio ?? 0),
        custo: p?.custo ?? 0,
        valorMercado: p?.valorMercado ?? 0,
        lucroNaoRealizado: p?.lucroNaoRealizado ?? 0,
      };
    }),
  };
}

function detalharIR(v: VendaRealizada, apuracao: ApuracaoMensal[]): VendaSimulada {
  const mes = apuracao.find((m) => m.mes === v.mes);
  let aliquota = aliquotaDoAtivo(v.tipo, v.aliquotaIr);
  let obs = `${(aliquota * 100).toLocaleString('pt-BR')}% sobre o lucro`;
  if (v.dayTrade && v.tipo !== 'FII') {
    aliquota = ALIQUOTAS.dayTrade;
    obs = '20% (day trade)';
  } else if (v.tipo === 'ACAO' && mes?.isentoAcoes) {
    aliquota = 0;
    obs = 'isento (vendas de ações no mês até R$ 20 mil)';
  } else if (['RENDA_FIXA', 'TESOURO', 'OUTRO'].includes(v.tipo)) {
    obs = aliquota > 0 ? `${(aliquota * 100).toLocaleString('pt-BR')}% (alíquota cadastrada no ativo)` : 'alíquota não cadastrada no ativo — IR não considerado';
  }
  const irEstimado = round2(Math.max(0, v.lucro) * aliquota);
  return { ...v, aliquota, irEstimado, liquido: round2(v.valorVenda - irEstimado), lucroLiquido: round2(v.lucro - irEstimado), observacaoIR: obs + '. Estimativa por operação; o total do mês considera compensação de prejuízo.' };
}

/** Roda a carteira com e sem as operações hipotéticas e compara. Nada é gravado. */
export function simular(ctx: Contexto, operacoes: OperacaoSimulada[], ano: number): ResultadoSimulacao {
  const avisos: string[] = [];
  const simuladas: Movimentacao[] = operacoes.map((o, i) => {
    if (!ctx.ativos.has(o.ticker)) avisos.push(`${o.ticker} não está cadastrado; tratado como tipo OUTRO (sem IR).`);
    return {
      id: 1e12 + i,
      data: o.data,
      categoria: o.tipo,
      ticker: o.ticker,
      quantidade: o.quantidade,
      preco: o.preco,
      valor: o.quantidade * o.preco,
      taxas: o.taxas ?? 0,
      entradaSaida: o.tipo === 'COMPRA' ? 'CREDITO' : 'DEBITO',
      simulada: true,
    };
  });
  const meses = [...new Set(operacoes.map((o) => mesDe(o.data)))];
  const tickers = [...new Set(operacoes.map((o) => o.ticker))];
  const antes = cenario(ctx, ctx.movimentacoes, ano, meses, tickers);
  const comSim = [...ctx.movimentacoes, ...simuladas];
  const carteiraDepois = calcularCarteira(comSim, ctx.ativos, ctx.cotacoes);
  const depois = cenario(ctx, comSim, ano, meses, tickers);
  avisos.push(...carteiraDepois.avisos.filter((a) => tickers.some((t) => a.includes(t))));

  return {
    antes,
    depois,
    vendasSimuladas: carteiraDepois.vendas.filter((v) => v.simulada).map((v) => detalharIR(v, depois.apuracaoMeses)),
    diferenca: {
      lucroRealizado: round2(depois.meta.lucroRealizado - antes.meta.lucroRealizado),
      irAno: round2(depois.irAno - antes.irAno),
      realizadoMeta: round2(depois.meta.realizado - antes.meta.realizado),
      patrimonio: round2(depois.totais.valorMercado - antes.totais.valorMercado),
    },
    avisos: [...new Set(avisos)],
  };
}

export interface SugestaoVenda {
  ticker: string;
  tipo: string;
  quantidadeEmCarteira: number;
  precoMedio: number;
  cotacao: number;
  lucroPorUnidade: number;
  ganhoPercentual: number;
  aliquota: number;
  /** Ações: quantidade máxima vendável no mês sem perder a isenção de R$ 20 mil */
  quantidadeMaxIsenta: number | null;
  lucroMaxIsento: number | null;
  /** Quantidade necessária para cobrir o que falta da meta (lucro líquido de IR) */
  quantidadeParaMeta: number | null;
}

export interface PlanoMeta {
  faltante: number;
  margemIsencaoMes: number;
  vendasAcoesMes: number;
  sugestoes: SugestaoVenda[];
  planoIsento: { ticker: string; quantidade: number; valorVenda: number; lucro: number }[];
  lucroPlanoIsento: number;
  faltanteAposPlano: number;
}

/**
 * Sugere vendas para aproximar a meta: prioriza lucro em ações dentro da margem de isenção
 * do mês corrente (greedy pelo maior ganho percentual), depois mostra o custo tributário das demais.
 */
export function planejarMeta(
  carteira: ResultadoCarteira,
  vendasAcoesMes: number,
  faltante: number,
  configIR: ConfigIR,
): PlanoMeta {
  const margem = Math.max(0, configIR.limiteIsencaoAcoes - vendasAcoesMes);
  const lucroExato = new Map<string, number>();
  const sugestoes: SugestaoVenda[] = carteira.posicoes
    .filter((p) => ['ACAO', 'FII', 'ETF', 'BDR'].includes(p.tipo) && p.cotacao !== null && p.cotacao > p.precoMedio)
    .map((p) => {
      const cot = p.cotacao!;
      const lucroUnit = cot - p.precoMedio;
      lucroExato.set(p.ticker, lucroUnit);
      const aliquota = p.tipo === 'FII' ? ALIQUOTAS.fii : ALIQUOTAS.comum;
      const qMaxIsenta = p.tipo === 'ACAO' ? Math.min(Math.floor(p.quantidade), Math.floor(margem / cot)) : null;
      const liquidoUnit = p.tipo === 'ACAO' && qMaxIsenta !== null ? lucroUnit : lucroUnit * (1 - aliquota);
      const qMeta = faltante > 0 ? Math.ceil(faltante / liquidoUnit) : 0;
      return {
        ticker: p.ticker,
        tipo: p.tipo,
        quantidadeEmCarteira: p.quantidade,
        precoMedio: round2(p.precoMedio),
        cotacao: cot,
        lucroPorUnidade: round2(lucroUnit),
        ganhoPercentual: p.precoMedio > 0 ? lucroUnit / p.precoMedio : 0,
        aliquota: p.tipo === 'ACAO' ? 0 : aliquota,
        quantidadeMaxIsenta: qMaxIsenta,
        lucroMaxIsento: qMaxIsenta !== null ? round2(qMaxIsenta * lucroUnit) : null,
        quantidadeParaMeta: qMeta <= p.quantidade ? qMeta : null,
      };
    })
    .sort((a, b) => b.ganhoPercentual - a.ganhoPercentual);

  // Greedy: maior lucro por real vendido primeiro, respeitando a margem de isenção e o faltante
  const plano: PlanoMeta['planoIsento'] = [];
  let margemRestante = margem;
  let falta = faltante;
  for (const s of sugestoes.filter((x) => x.tipo === 'ACAO')) {
    if (margemRestante < s.cotacao || falta <= 0) continue;
    const qPorMargem = Math.min(Math.floor(s.quantidadeEmCarteira), Math.floor(margemRestante / s.cotacao));
    const lucroUnit = lucroExato.get(s.ticker)!;
    const qPorMeta = Math.ceil(falta / lucroUnit);
    const q = Math.min(qPorMargem, qPorMeta);
    if (q <= 0) continue;
    const lucro = q * lucroUnit;
    plano.push({ ticker: s.ticker, quantidade: q, valorVenda: round2(q * s.cotacao), lucro: round2(lucro) });
    margemRestante -= q * s.cotacao;
    falta -= lucro;
  }
  const lucroPlano = plano.reduce((s, p) => s + p.lucro, 0);
  return {
    faltante: round2(faltante),
    margemIsencaoMes: round2(margem),
    vendasAcoesMes: round2(vendasAcoesMes),
    sugestoes,
    planoIsento: plano,
    lucroPlanoIsento: round2(lucroPlano),
    faltanteAposPlano: round2(Math.max(0, faltante - lucroPlano)),
  };
}
