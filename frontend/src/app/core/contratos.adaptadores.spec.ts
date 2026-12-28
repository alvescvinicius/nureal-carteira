import { describe, expect, it } from 'vitest';
import type { CarteiraResp, OrdemExecutada, PosicaoPeriodo } from './models';
import type { Sinais } from './sinais';
import { filaDeOrdens, fotoDaCarteira, historicoDeOrdens, metricasDoPeriodo } from './contratos.adaptadores';
import { calcularMetaAnual } from './meta-anual';
import type { RelatorioIR } from './models';

const pos = (o: Partial<PosicaoPeriodo>): PosicaoPeriodo => ({
  ticker: 'X', nome: 'X', tipo: 'ETF', quantidade: 0, custo: 0, precoMedio: 0, cotacao: null, valorMercado: 0,
  lucroNaoRealizado: 0, rentabilidadeNaoRealizada: 0, lucroRealizado: 0, proventos: 0, resultadoTotal: 0, participacao: 0,
  aliquotaIr: 0.15, irEstimadoNaoRealizado: 0, lucroLiquidoNaoRealizado: 0,
  realizadoPeriodo: 0, proventosPeriodo: 0, quantidadePeriodo: 0, custoPeriodo: 0, valorPeriodo: 0,
  resultadoPeriodo: 0, rentabilidadePeriodo: 0, valorInicio: 0, precoAproximado: false, resultadoIndisponivel: false, basePeriodo: 0,
  ...o,
});

/** "Mês anterior": WRLD11 já estava; NASD11 foi comprado neste mês (a API manda como encerrada no período). */
const mesAnterior: CarteiraResp = {
  periodo: { id: 'mes_anterior', inicio: '2026-11-01', fim: '2026-11-30', rotulo: 'Mês anterior' },
  posicoes: [
    pos({ ticker: 'WRLD11', tipo: 'ETF', quantidade: 100, custo: 9000, precoMedio: 90, cotacao: 110, valorMercado: 11000,
      quantidadePeriodo: 100, custoPeriodo: 9000, valorPeriodo: 10500, valorInicio: 10000, resultadoPeriodo: 500, basePeriodo: 10000,
      rentabilidadePeriodo: 0.05, proventosPeriodo: 40 }),
    pos({ ticker: 'KNCR11', tipo: 'FII', quantidade: 10, custo: 1000, precoMedio: 100, cotacao: 105, valorMercado: 1050,
      quantidadePeriodo: 10, custoPeriodo: 1000, valorPeriodo: 1020, valorInicio: 1000, resultadoPeriodo: 20, basePeriodo: 1000,
      rentabilidadePeriodo: 0.02, proventosPeriodo: 10 }),
  ],
  encerradas: [
    pos({ ticker: 'NASD11', tipo: 'ETF', quantidade: 5, custo: 500, precoMedio: 100, cotacao: 90, valorMercado: 450 }),
    pos({ ticker: 'IVVB11', tipo: 'ETF', quantidade: 0, valorInicio: 300, realizadoPeriodo: 30, resultadoPeriodo: 0, basePeriodo: 300 }),
  ],
  totais: { custo: 10500, valorMercado: 12500, lucroNaoRealizado: 2000, lucroRealizado: 30, proventos: 50 },
  avisos: [],
  semHistorico: [],
};

describe('fotoDaCarteira', () => {
  it('usa os valores de hoje, inclusive do que foi comprado depois do período', () => {
    const f = fotoDaCarteira(mesAnterior);
    expect(f.marketValue).toBe(12500);
    expect(f.costBasis).toBe(10500);
    expect(f.unrealizedPnl).toBe(2000);
    expect(f.positions.map((p) => p.ticker)).toEqual(['WRLD11', 'KNCR11', 'NASD11']);
    expect(f.allocation).toEqual([
      { assetClass: 'FII', value: 1050, weight: 1050 / 12500, count: 1 },
      { assetClass: 'ETF', value: 11450, weight: 11450 / 12500, count: 2 },
    ]);
  });

  it('é a mesma em qualquer período', () => {
    const total: CarteiraResp = { ...mesAnterior, periodo: { id: 'total', inicio: null, fim: null, rotulo: 'Total' } };
    expect(fotoDaCarteira(total)).toEqual(fotoDaCarteira(mesAnterior));
  });
});

describe('metricasDoPeriodo', () => {
  it('soma variação, vendas e proventos só do período', () => {
    const m = metricasDoPeriodo(mesAnterior);
    expect(m.realizedPnl).toBe(30);
    expect(m.dividends).toBe(50);
    expect(m.pnl).toBe(550);
    expect(m.return).toBeCloseTo(550 / 11300);
    expect(m.byTicker['IVVB11']).toEqual({ pnl: 30, return: 0 });
    expect(m.byTicker['NASD11']).toBeUndefined(); // não estava em carteira no período
  });

  it('deixa fora do resultado quem não tem histórico', () => {
    const r: CarteiraResp = {
      ...mesAnterior,
      posicoes: [mesAnterior.posicoes[0], { ...mesAnterior.posicoes[1], resultadoIndisponivel: true }],
      semHistorico: ['KNCR11'],
    };
    const m = metricasDoPeriodo(r);
    expect(m.pnl).toBe(530);
    expect(m.byTicker['KNCR11'].return).toBeNull();
    expect(m.missingHistory).toEqual(['KNCR11']);
  });
});

describe('meta operacional anual', () => {
  it('separa renda fixa e proventos e desconta IR sem duplicar a retenção', () => {
    const carteira: CarteiraResp = { ...mesAnterior, periodo: { id: 'ano', inicio: '2026-01-01', fim: null, rotulo: 'Ano' },
      posicoes: [pos({ ticker: 'ETF', tipo: 'ETF', quantidade: 1, cotacao: 120, resultadoPeriodo: 3000, realizadoPeriodo: 1000, irEstimadoNaoRealizado: 150, proventosPeriodo: 900 }),
        pos({ ticker: 'RDB', tipo: 'RENDA_FIXA', quantidade: 1, resultadoPeriodo: 8000, realizadoPeriodo: 500 })], encerradas: [] };
    const ir = { meses: [{ impostoComum: 100, impostoFII: 50, impostoDayTrade: 25, irrf: 30 }] } as RelatorioIR;
    const m = calcularMetaAnual(carteira, ir);
    expect(m.bruto).toBe(4000);
    expect(m.impostoRealizado).toBe(175);
    expect(m.impostoHipotetico).toBe(150);
    expect(m.liquido).toBe(3675);
    expect(m.faltantes).toEqual([]);
  });

  it('identifica histórico ausente inclusive em posições encerradas', () => {
    const carteira: CarteiraResp = { ...mesAnterior, posicoes: [], encerradas: [pos({ ticker: 'X', resultadoIndisponivel: true })] };
    expect(calcularMetaAnual(carteira, { meses: [] } as unknown as RelatorioIR).faltantes).toEqual(['X']);
  });
});

describe('ordens', () => {
  const sinais: Sinais = {
    pregaoAberto: false,
    cotacoesDe: null,
    confirmados: [
      { cenarioId: 1, cenario: 'Plano', estrategiaId: 1, estrategia: 'E1 Rebalanceio', tipo: 'COMPRA', ticker: 'IVVB11', quantidade: 3, valor: null, motivo: 'abaixo do alvo' },
      { cenarioId: 1, cenario: 'Plano', estrategiaId: 1, estrategia: 'E1 Rebalanceio', tipo: 'APORTE', ticker: null, quantidade: 0, valor: 1000, motivo: '' },
    ],
    previa: [{ cenarioId: 2, cenario: 'Teste', estrategiaId: 1, estrategia: 'E2 Momento', tipo: 'VENDA', ticker: 'NASD11', quantidade: 5, valor: null, motivo: 'queda' }],
  };

  it('monta a fila com confirmadas antes da prévia', () => {
    const f = filaDeOrdens(sinais);
    expect(f.map((o) => [o.side, o.isPreview, o.status])).toEqual([
      ['buy', false, 'pending_next_session'],
      ['contribution', false, 'pending_next_session'],
      ['sell', true, 'pending_next_session'],
    ]);
    expect(f[1].quantity).toBeNull();
    expect(f[1].amount).toBe(1000);
    expect(f[1].reason).toBeNull();
    expect(new Set(f.map((o) => o.id)).size).toBe(3);
  });

  it('preserva a estimativa financeira recebida para a venda', () => {
    const estimativaVenda = { custo: 1468.32, lucro: 373.64, ir: 56.05, lucroLiquido: 317.59,
      liquido: 1785.91, rentabilidade: 373.64 / 1468.32, rentabilidadeLiquida: 317.59 / 1468.32, aliquota: 0.15 };
    const [o] = filaDeOrdens({ ...sinais, confirmados: [], previa: [
      { ...sinais.previa[0], quantidade: 84, quantidadeAtual: 337, precoMedioAtual: 17.48, precoReferencia: 21.94,
        valorEstimado: 1842.96, taxasEstimadas: 1, estimativaVenda, percentualPosicao: 84 / 337 },
    ] });
    expect(o).toMatchObject({ fees: 1, saleEstimate: estimativaVenda, averagePrice: 17.48, quantity: 84, positionPercent: 84 / 337 });
  });

  it('histórico deixa de fora retiradas e proventos e marca canceladas', () => {
    const base: OrdemExecutada = { id: 1, cenarioId: 1, cenario: 'Plano', estrategia: 'E1', data: '2026-12-18', tipo: 'COMPRA', ticker: 'WRLD11', quantidade: 2, preco: 110, valor: 220, taxas: 0.1, motivo: null };
    const h = historicoDeOrdens([
      base,
      { ...base, id: 2, tipo: 'PROVENTO' },
      { ...base, id: 3, tipo: 'RETIRADA' },
      { ...base, id: 4, tipo: 'VENDA', status: 'CANCELADA' },
    ]);
    expect(h.map((o) => [o.id, o.side, o.status])).toEqual([
      ['opv:1', 'buy', 'executed'],
      ['opv:4', 'sell', 'cancelled'],
    ]);
  });
});
