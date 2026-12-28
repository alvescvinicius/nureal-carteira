/**
 * Adaptadores puros (sem Angular nem HTTP): respostas atuais da API → contrato de contratos.ts.
 * Ficam separados para serem testados com respostas gravadas (contratos.adaptadores.spec.ts).
 */
import type { CarteiraResp, OrdemExecutada, PosicaoPeriodo } from './models';
import type { SinalEstrategia, Sinais } from './sinais';
import type { AssetClass, OrderItem, OrderSide, PeriodMetrics, PortfolioSnapshot, PositionSnapshot } from './contratos';

const CLASSES: AssetClass[] = ['ACAO', 'FII', 'ETF', 'BDR', 'TESOURO', 'RENDA_FIXA', 'OUTRO'];
const soma = <T>(l: T[], f: (x: T) => number) => l.reduce((s, x) => s + (f(x) || 0), 0);

/**
 * Foto de hoje. Usa os campos atuais de cada posição (quantidade, valorMercado), não os do período:
 * em "Mês anterior" a API manda como "encerrada" o que foi comprado depois, e mesmo assim está na carteira hoje.
 */
export function fotoDaCarteira(r: CarteiraResp): PortfolioSnapshot {
  const abertas = [...r.posicoes, ...r.encerradas].filter((p) => p.quantidade > 0);
  const marketValue = soma(abertas, (p) => p.valorMercado);
  const costBasis = soma(abertas, (p) => p.custo);
  const unrealizedPnl = marketValue - costBasis;
  const positions: PositionSnapshot[] = abertas.map((p) => ({
    ticker: p.ticker,
    name: p.nome,
    assetClass: p.tipo,
    quantity: p.quantidade,
    avgPrice: p.precoMedio,
    lastPrice: p.cotacao,
    marketValue: p.valorMercado,
    weight: marketValue > 0 ? p.valorMercado / marketValue : 0,
  }));
  const allocation = CLASSES.map((c) => {
    const l = positions.filter((p) => p.assetClass === c);
    const value = soma(l, (p) => p.marketValue);
    return { assetClass: c, value, weight: marketValue > 0 ? value / marketValue : 0, count: l.length };
  }).filter((a) => a.count > 0);
  return { marketValue, costBasis, unrealizedPnl, unrealizedReturn: costBasis > 0 ? unrealizedPnl / costBasis : null, positions, allocation };
}

/** Em períodos parciais, só entra o ativo que estava em carteira ou teve movimento no período. */
export function noPeriodo(p: PosicaoPeriodo, total: boolean): boolean {
  return total || p.quantidadePeriodo > 0 || p.valorInicio > 0 || p.realizadoPeriodo !== 0 || p.proventosPeriodo !== 0;
}

/**
 * Resultado do período (mesma regra que a tela da Carteira já usava):
 *  - "total": resultado = não realizado + realizado; % = não realizado ÷ custo;
 *  - período: resultado = variação + realizado; % = (variação + realizado) ÷ (valor no início + compras).
 * Ativos sem histórico de cotação no período ficam fora do resultado e da base.
 */
export function metricasDoPeriodo(r: CarteiraResp): PeriodMetrics {
  const total = r.periodo.id === 'total';
  const l = [...r.posicoes, ...r.encerradas].filter((p) => noPeriodo(p, total));
  const com = l.filter((p) => !p.resultadoIndisponivel);
  const variacao = soma(com, (p) => p.resultadoPeriodo);
  const realizado = soma(l, (p) => p.realizadoPeriodo);
  const base = soma(com, (p) => p.basePeriodo);
  const byTicker: PeriodMetrics['byTicker'] = {};
  for (const p of l) {
    byTicker[p.ticker] = p.resultadoIndisponivel
      ? { pnl: p.realizadoPeriodo, return: null }
      : { pnl: p.resultadoPeriodo + p.realizadoPeriodo, return: p.rentabilidadePeriodo };
  }
  return {
    period: { id: r.periodo.id, label: r.periodo.rotulo, start: r.periodo.inicio, end: r.periodo.fim },
    pnl: variacao + realizado,
    return: base > 0 ? (variacao + (total ? 0 : soma(com, (p) => p.realizadoPeriodo))) / base : null,
    realizedPnl: realizado,
    dividends: soma(l, (p) => p.proventosPeriodo),
    byTicker,
    missingHistory: r.semHistorico,
  };
}

const LADO: Record<string, OrderSide | undefined> = { COMPRA: 'buy', VENDA: 'sell', APORTE: 'contribution' };

function deSinal(s: SinalEstrategia, previa: boolean, i: number): OrderItem {
  return {
    id: `sig:${previa ? 'p' : 'c'}:${s.cenarioId}:${i}`,
    status: 'pending_next_session',
    side: LADO[s.tipo]!,
    isPreview: previa,
    ticker: s.ticker,
    quantity: s.tipo === 'APORTE' ? null : s.quantidade,
    price: s.precoReferencia ?? null,
    amount: s.tipo === 'APORTE' ? s.valor : (s.valorEstimado ?? null),
    fees: s.taxasEstimadas ?? 0,
    saleEstimate: s.estimativaVenda,
    scenarioId: s.cenarioId,
    scenarioName: s.cenario,
    strategyLabel: s.estrategia,
    reason: s.motivo || null,
    date: null,
    quantityHeld: s.quantidadeAtual ?? 0,
    averagePrice: s.precoMedioAtual ?? null,
    positionValue: s.valorPosicaoAtual ?? 0,
    positionPercent: s.percentualPosicao ?? null,
    portfolioPercent: s.percentualCarteira ?? null,
  };
}

/** Fila do próximo pregão: confirmadas primeiro, depois a prévia de hoje. */
export function filaDeOrdens(s: Sinais): OrderItem[] {
  return [...s.confirmados.map((x, i) => deSinal(x, false, i)), ...s.previa.map((x, i) => deSinal(x, true, i))];
}

/** Histórico. Retiradas e proventos não são decisão de estratégia: ficam fora. */
export function historicoDeOrdens(l: OrdemExecutada[]): OrderItem[] {
  return l
    .filter((o) => LADO[o.tipo])
    .map((o) => ({
      id: `opv:${o.id}`,
      status: o.status === 'CANCELADA' ? 'cancelled' : 'executed',
      side: LADO[o.tipo]!,
      isPreview: false,
      ticker: o.ticker,
      quantity: o.tipo === 'APORTE' ? null : o.quantidade,
      price: o.preco,
      amount: o.valor,
      fees: o.taxas,
      scenarioId: o.cenarioId,
      scenarioName: o.cenario,
      strategyLabel: o.estrategia,
      reason: o.motivo,
      decision: o.decisao ?? null,
      date: o.data,
    }));
}
