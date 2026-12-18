import { describe, expect, it } from 'vitest';
import { criarIndiceCdi, diasUteis, OperacaoVirtual, reproduzir, TabelaPrecos } from '../src/domain/laboratorio';
import { definicao, executarEstrategias } from '../src/domain/estrategias';

const semCdi = criarIndiceCdi([], 100);
const dias = diasUteis('2025-01-01', '2026-12-31');
const tabela = (m: Record<string, (i: number) => number>) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, f]) => [t, dias.map((data, i) => ({ data, preco: f(i) }))])));
const aporte = (data: string, valor: number): OperacaoVirtual => ({ data, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor, taxas: 0, origem: 'MANUAL' });

/** ETF de renda fixa: sobe ~0,05% por pregão (~13% ao ano). */
const etf = (i: number) => 100 * Math.pow(1.0005, i);
const inicio = dias[260];
const ate = dias[400];

const rodar = (estrategias: { tipo: string; parametros: unknown }[], precos: TabelaPrecos, ops: OperacaoVirtual[], custo = 0) =>
  executarEstrategias({
    estrategias: estrategias.map((e, k) => ({ id: k + 1, definicao: definicao(e.tipo), parametros: e.parametros, memoria: null, desde: inicio })),
    operacoes: ops, cdi: semCdi, precos, inicio, processadoAte: null, ate, custoOperacaoPct: custo,
  });

const estacionar = (extra: Record<string, unknown> = {}) => ({ tipo: 'ESTACIONAR_CAIXA', parametros: { ativo: ['LFTS11'], aposta: [], janela: 63, margem: 0, reservaPct: 0, minimo: 500, ...extra } });

describe('estacionar o caixa', () => {
  it('põe a sobra no ETF e resgata no mesmo pregão quando outra estratégia compra', () => {
    // AAA cai 1% por pregão a partir do 300: a compra em quedas dispara
    const aaa = (i: number) => (i < 300 ? 50 : 50 * Math.pow(0.99, i - 300));
    const precos = tabela({ AAA: aaa, LFTS11: etf });
    const quedas = { tipo: 'COMPRA_EM_QUEDAS', parametros: { ativos: ['AAA'], queda: 5, percentualDoCaixa: 20, caixaMinimo: 0, aportePorCompra: 0 } };
    const r = rodar([quedas, estacionar()], precos, [aporte(inicio, 100000)]);

    const primeira = r.novas[0];
    expect(primeira).toMatchObject({ tipo: 'COMPRA', ticker: 'LFTS11', estrategiaId: 2 });
    expect(primeira.valor).toBeGreaterThan(99000);

    const compraAAA = r.novas.find((o) => o.ticker === 'AAA' && o.tipo === 'COMPRA')!;
    expect(compraAAA).toBeTruthy();
    // a compra em quedas vê o ETF como caixa: 20% de ~R$ 100 mil
    expect(compraAAA.valor).toBeGreaterThan(19000);
    const resgate = r.novas.find((o) => o.ticker === 'LFTS11' && o.tipo === 'VENDA' && o.data === compraAAA.data)!;
    expect(resgate).toBeTruthy();
    expect(resgate.estrategiaId).toBe(2);
    expect(resgate.valor).toBeGreaterThan(compraAAA.valor - 500); // o resto vem da sobra pequena que ficou no caixa
    // o livro nunca fica com caixa negativo
    expect(reproduzir([aporte(inicio, 100000), ...r.novas], semCdi).erro).toBeNull();
  });

  it('as outras estratégias não enxergam o ETF como posição', () => {
    const precos = tabela({ AAA: () => 50, LFTS11: etf });
    const reb = { tipo: 'REBALANCEAMENTO', parametros: { alocacao: [{ ticker: 'AAA', percentual: 50 }], periodicidade: 'MENSAL', banda: 5 } };
    const r = rodar([reb, estacionar()], precos, [aporte(inicio, 100000)]);
    const aaa = r.novas.filter((o) => o.ticker === 'AAA');
    expect(aaa.length).toBeGreaterThan(0);
    // os 50% fora do AAA ficam no ETF (rebalanceamento não vende o ETF para zerá-lo)
    const { livro } = reproduzir([aporte(inicio, 100000), ...r.novas], semCdi, ate);
    expect(livro.quantidade('LFTS11') * etf(400)).toBeGreaterThan(45000);
    expect(livro.caixa).toBeLessThan(1000);
  });

  it('rende mais que o caixa parado quando o ETF sobe', () => {
    const precos = tabela({ LFTS11: etf });
    const r = rodar([estacionar({ reservaPct: 10 })], precos, [aporte(inicio, 100000)]);
    const { livro } = reproduzir([aporte(inicio, 100000), ...r.novas], semCdi, ate);
    const patrimonio = livro.patrimonio((t) => precos.em(t, ate));
    expect(livro.caixa).toBeGreaterThan(9000); // reserva de 10% preservada
    expect(patrimonio).toBeGreaterThan(105000);
  });

  it('vai para a aposta de prazo quando ela rende mais que o CDI e volta quando perde', () => {
    // FIXA11 sobe até o pregão 330 e depois cai
    const fixa = (i: number) => (i < 330 ? 100 + i * 0.1 : 133 - (i - 330) * 0.2);
    const precos = tabela({ LFTS11: etf, FIXA11: fixa });
    const r = rodar([estacionar({ aposta: ['FIXA11'], janela: 21 })], precos, [aporte(inicio, 100000)]);
    const compraFixa = r.novas.find((o) => o.ticker === 'FIXA11' && o.tipo === 'COMPRA');
    expect(compraFixa).toBeTruthy();
    const vendaFixa = r.novas.find((o) => o.ticker === 'FIXA11' && o.tipo === 'VENDA')!;
    expect(vendaFixa.data > dias[330]).toBe(true);
    const voltou = r.novas.find((o) => o.ticker === 'LFTS11' && o.tipo === 'COMPRA' && o.data === vendaFixa.data);
    expect(voltou).toBeTruthy();
  });
});
