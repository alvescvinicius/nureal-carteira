import { describe, expect, it } from 'vitest';
import { desempenhoDoDia, desempenhoPeriodo, estadoEm, resultadoDoMes, ultimoPregao } from '../src/domain/desempenho';
import { resolverPeriodo } from '../src/domain/periodo';
import { Movimentacao, PontoHistoricoAtivo } from '../src/domain/types';

const pt = (data: string, quantidade: number, custo: number, categoria: PontoHistoricoAtivo['categoria'] = 'COMPRA'): PontoHistoricoAtivo => ({
  data, categoria, quantidade, precoMedio: quantidade ? custo / quantidade : 0, custo,
});
const compra = (data: string, q: number, p: number): Movimentacao => ({
  data, categoria: 'COMPRA', ticker: 'X', quantidade: q, preco: p, valor: q * p, taxas: 0, entradaSaida: 'CREDITO',
});

describe('desempenho no período', () => {
  const hoje = '2026-11-16';
  // 100 cotas compradas a 10 em janeiro; mais 100 a 12 em outubro
  const historico = [pt('2026-01-10', 100, 1000), pt('2026-10-05', 200, 2200)];
  const movs = [compra('2026-01-10', 100, 10), compra('2026-10-05', 100, 12)];
  const precos = [
    { data: '2026-09-30', preco: 11 },
    { data: '2026-10-31', preco: 13 },
  ];

  it('estado em uma data usa o último ponto até ela', () => {
    expect(estadoEm(historico, '2026-09-30')).toEqual({ quantidade: 100, custo: 1000 });
    expect(estadoEm(historico, '2026-12-01')).toEqual({ quantidade: 200, custo: 2200 });
    expect(estadoEm(historico, '2025-01-01')).toEqual({ quantidade: 0, custo: 0 });
  });

  it('mês anterior: usa os fechamentos de início e fim e a quantidade de cada data', () => {
    const d = desempenhoPeriodo({ tipo: 'ETF', historico, movimentacoes: movs, precos, cotacaoAtual: 15,
      realizadoPeriodo: 0, periodo: resolverPeriodo('mes_anterior', hoje), hoje });
    // início = 30/09 (100 × 11 = 1100, custo 1000 → NR 100); fim = 31/10 (200 × 13 = 2600, custo 2200 → NR 400)
    expect(d.valorInicio).toBe(1100);
    expect(d.valorFim).toBe(2600);
    expect(d.resultadoPeriodo).toBe(300);
    expect(d.comprasPeriodo).toBe(1200);
    expect(d.rentabilidadePeriodo).toBeCloseTo(300 / (1100 + 1200));
    expect(d.precoAproximado).toBe(false);
  });

  it('mês atual termina na cotação de hoje, não no histórico', () => {
    const d = desempenhoPeriodo({ tipo: 'ETF', historico, movimentacoes: movs, precos, cotacaoAtual: 15,
      realizadoPeriodo: 0, periodo: resolverPeriodo('mes', hoje), hoje });
    expect(d.valorFim).toBe(3000);
    expect(d.valorInicio).toBe(2600); // 200 × 13 (fechamento de 31/10)
    expect(d.resultadoPeriodo).toBe(400); // (3000 − 2200) − (2600 − 2200)
  });

  it('sem histórico de cotação do início, o resultado do período fica indisponível (não inventa ganho)', () => {
    const d = desempenhoPeriodo({ tipo: 'ETF', historico, movimentacoes: movs, precos: [], cotacaoAtual: 15,
      realizadoPeriodo: 0, periodo: resolverPeriodo('3m', hoje), hoje });
    expect(d.valorInicio).toBe(1000); // 100 cotas × último preço negociado até 31/08 (R$ 10)
    expect(d.precoAproximado).toBe(true);
    expect(d.resultadoIndisponivel).toBe(true);
    expect(d.resultadoPeriodo).toBe(0);
  });

  it('renda fixa vale o que foi aplicado: sem variação', () => {
    const rf = [pt('2026-01-10', 1, 5000)];
    const d = desempenhoPeriodo({ tipo: 'RENDA_FIXA', historico: rf, movimentacoes: [], precos: [], cotacaoAtual: null,
      realizadoPeriodo: 0, periodo: resolverPeriodo('ano', hoje), hoje });
    expect(d.resultadoPeriodo).toBe(0);
    expect(d.valorFim).toBe(5000);
  });
});

describe('desempenho no dia', () => {
  // sexta 13/11 e segunda 16/11 de 2026
  const historico = [pt('2026-01-10', 100, 1000)];
  const movs = [compra('2026-01-10', 100, 10)];
  const precos = [{ data: '2026-11-12', preco: 20 }, { data: '2026-11-13', preco: 21 }];
  const base = { tipo: 'ACAO' as const, historico, movimentacoes: movs, realizadoNoDia: 0 };

  it('compara a cotação com o fechamento anterior', () => {
    const d = desempenhoDoDia({ ...base, precos: [...precos, { data: '2026-11-16', preco: 22 }], cotacaoAtual: 22, pregao: '2026-11-16', hoje: '2026-11-16' });
    expect(d?.resultado).toBe(100);
    expect(d?.variacao).toBeCloseTo(1 / 21);
  });

  it('no fim de semana mostra a variação de sexta, mesmo com cotação regravada no domingo', () => {
    const comDomingo = [...precos, { data: '2026-11-15', preco: 21 }];
    expect(ultimoPregao(comDomingo, '2026-11-15')).toBe('2026-11-13');
    const d = desempenhoDoDia({ ...base, precos: comDomingo, cotacaoAtual: 21, pregao: '2026-11-13', hoje: '2026-11-15' });
    expect(d?.variacao).toBeCloseTo(0.05);
  });

  it('compra do dia só conta o que rendeu depois de comprada', () => {
    const d = desempenhoDoDia({ ...base, historico: [...historico, pt('2026-11-16', 200, 3200)], movimentacoes: [...movs, compra('2026-11-16', 100, 22)],
      precos: [...precos, { data: '2026-11-16', preco: 23 }], cotacaoAtual: 23, pregao: '2026-11-16', hoje: '2026-11-16' });
    expect(d?.resultado).toBe(300); // 100 × (23 − 21) + 100 × (23 − 22)
  });

  it('sem cotação do pregão não inventa variação zero', () => {
    expect(desempenhoDoDia({ ...base, precos, cotacaoAtual: 21, pregao: '2026-11-16', hoje: '2026-11-16' })).toBeNull();
    expect(desempenhoDoDia({ ...base, precos: [], cotacaoAtual: null, pregao: '2026-11-16', hoje: '2026-11-16' })).toBeNull();
  });
});

describe('resultado da carteira no mês', () => {
  const p = (resultadoPeriodo: number, realizadoPeriodo = 0, resultadoIndisponivel = false) =>
    ({ resultadoPeriodo, realizadoPeriodo, resultadoIndisponivel, valorInicio: 1000, comprasPeriodo: 0 });

  it('soma a variação e as vendas, e usa a rentabilidade por cotas quando existe', () => {
    expect(resultadoDoMes([p(100), p(-40, 20)], 0.05)).toEqual({ resultado: 80, variacao: 0.05, semCotacao: 0 });
    expect(resultadoDoMes([p(100), p(-40, 20)], null)?.variacao).toBeCloseTo(0.04);
  });

  it('avisa quantos ativos ficaram sem cotação do início do mês e não inventa número sem nenhum', () => {
    expect(resultadoDoMes([p(100), p(0, 0, true)], null)).toEqual({ resultado: 100, variacao: 0.1, semCotacao: 1 });
    expect(resultadoDoMes([p(0, 0, true)], null)).toBeNull();
  });
});
