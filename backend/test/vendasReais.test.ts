import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarIndiceCdi, MOTIVO_AJUSTE_REAL, OperacaoVirtual, reproduzir, TabelaPrecos } from '../src/domain/laboratorio';
import { DefinicaoEstrategia, executarEstrategias } from '../src/domain/estrategias';

/**
 * Backtest partindo da carteira real: as operações que a real fez depois do início (origem CLONE) entram sobre a
 * posição do cenário. Se uma estratégia já vendeu, a venda (ou o acerto de evento) da real não pode vender de novo nem
 * recriar a posição; o dinheiro tem de fechar entre caixa e ativo.
 */
const cdi = criarIndiceCdi([], 100);
const precos = (m: Record<string, number>, dias: string[]) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, p]) => [t, dias.map((data) => ({ data, preco: p }))])));
const DIAS = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13'];

/** Vende tudo do ativo quando chega o dia (decide no fechamento, executa no pregão seguinte). */
const vendeTudo = (ticker: string, dia: string, parcela = 1): DefinicaoEstrategia<unknown> => ({
  tipo: 'TESTE', nome: 'Teste', descricao: '', schema: z.unknown(), padrao: {}, campos: [], tickers: () => [ticker],
  explicar: () => ({ resumo: '', passos: [] }) as never,
  decidir: (ctx) => {
    const q = ctx.quantidade(ticker);
    return ctx.data >= dia && q > 0 ? [{ tipo: 'VENDA', ticker, quantidade: parcela === 1 ? q : Math.floor(q * parcela), motivo: `vende ${ticker}` }] : [];
  },
});

/** Vende `q` do ativo uma vez só, no pregão seguinte a `dia`. */
const vendeUmaVez = (ticker: string, dia: string, q: number): DefinicaoEstrategia<unknown> => ({
  ...vendeTudo(ticker, dia),
  decidir: (ctx) => (ctx.data === dia ? [{ tipo: 'VENDA', ticker, quantidade: q, motivo: `vende ${q} ${ticker}` }] : []),
});

const clone = (o: Omit<OperacaoVirtual, 'origem' | 'taxas'> & { taxas?: number }): OperacaoVirtual => ({ taxas: 0, origem: 'CLONE', ...o });
const foto: OperacaoVirtual[] = [
  clone({ data: '2026-03-02', tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: 1000, motivo: 'Valor da carteira real' }),
  clone({ data: '2026-03-02', tipo: 'COMPRA', ticker: 'X', quantidade: 100, preco: 10, valor: 1000 }),
];
const rodar = (ops: OperacaoVirtual[], estrategias: DefinicaoEstrategia<unknown>[]) =>
  executarEstrategias({
    estrategias: estrategias.map((d, i) => ({ id: i + 1, definicao: d, parametros: {}, memoria: null, desde: '2026-03-02' })),
    operacoes: ops.map((o, i) => ({ ...o, id: i + 1 })), cdi, precos: precos({ X: 10, Y: 5 }, DIAS),
    inicio: '2026-03-02', processadoAte: null, ate: '2026-03-13', custoOperacaoPct: 0,
  });
const final = (r: ReturnType<typeof rodar>) => reproduzir([...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: 1000 + i }))], cdi);

describe('operações da carteira real sobre o que as estratégias já fizeram', () => {
  it('venda da real depois de a estratégia vender tudo não vende de novo; o dinheiro que saiu sai uma vez', () => {
    const r = rodar([
      ...foto,
      clone({ data: '2026-03-10', tipo: 'VENDA', ticker: 'X', quantidade: 100, preco: 10, valor: 1000, motivo: 'Da carteira real' }),
      clone({ data: '2026-03-10', tipo: 'RETIRADA', ticker: null, quantidade: 0, preco: null, valor: 1000, motivo: 'Dinheiro que saiu da carteira real' }),
    ], [vendeTudo('X', '2026-03-03'), vendeTudo('X', '2026-03-03')]);
    expect(r.novas.filter((o) => o.tipo === 'VENDA')).toHaveLength(1);
    expect(r.operacoes.some((o) => o.tipo === 'VENDA')).toBe(false);
    const { livro, erro } = final(r);
    expect(erro).toBeNull();
    expect(livro.quantidade('X')).toBe(0);
    expect(livro.caixa).toBeCloseTo(0, 2);
  });

  it('venda parcial da estratégia: a venda da real só vende o que sobrou', () => {
    const r = rodar([
      ...foto,
      clone({ data: '2026-03-10', tipo: 'VENDA', ticker: 'X', quantidade: 100, preco: 10, valor: 1000, taxas: 2, motivo: 'Da carteira real' }),
    ], [vendeTudo('X', '2026-03-03', 0.3)]);
    // decide 30, depois 21 (30% de 70), 14... a real vende o resto
    const vendaReal = r.operacoes.find((o) => o.tipo === 'VENDA')!;
    const vendidoPelaEstrategia = r.novas.filter((o) => o.tipo === 'VENDA' && o.data < '2026-03-10').reduce((s, o) => s + o.quantidade, 0);
    expect(vendaReal.quantidade).toBe(100 - vendidoPelaEstrategia);
    expect(vendaReal.valor).toBeCloseTo(vendaReal.quantidade * 10, 2);
    expect(vendaReal.taxas).toBeCloseTo((2 * vendaReal.quantidade) / 100, 2);
    const { livro, erro } = final(r);
    expect(erro).toBeNull();
    expect(livro.quantidade('X')).toBe(0);
    expect(r.novas.filter((o) => o.data >= '2026-03-10')).toHaveLength(0);
  });

  it('evento da B3 (desdobramento) depois de a estratégia vender tudo não recria a posição', () => {
    const r = rodar([
      ...foto,
      clone({ data: '2026-03-10', tipo: 'VENDA', ticker: 'X', quantidade: 100, preco: 10, valor: 1000, motivo: MOTIVO_AJUSTE_REAL }),
      clone({ data: '2026-03-10', tipo: 'COMPRA', ticker: 'X', quantidade: 200, preco: 5, valor: 1000, custo: 1000, motivo: MOTIVO_AJUSTE_REAL }),
    ], [vendeTudo('X', '2026-03-03'), vendeTudo('X', '2026-03-03')]);
    expect(r.novas.filter((o) => o.tipo === 'VENDA')).toHaveLength(1);
    expect(r.operacoes.filter((o) => o.data === '2026-03-10')).toHaveLength(0);
    const { livro, erro } = final(r);
    expect(erro).toBeNull();
    expect(livro.quantidade('X')).toBe(0);
    expect(livro.caixa).toBeCloseTo(1000, 2);
  });

  it('desdobramento com parte da posição vendida vale na proporção do que sobrou', () => {
    const r = rodar([
      ...foto,
      clone({ data: '2026-03-10', tipo: 'VENDA', ticker: 'X', quantidade: 100, preco: 10, valor: 1000, motivo: MOTIVO_AJUSTE_REAL }),
      clone({ data: '2026-03-10', tipo: 'COMPRA', ticker: 'X', quantidade: 200, preco: 5, valor: 1000, custo: 1000, motivo: MOTIVO_AJUSTE_REAL }),
    ], [vendeUmaVez('X', '2026-03-03', 40)]);
    const { livro, erro } = final(r);
    expect(erro).toBeNull();
    expect(livro.quantidade('X')).toBe(120); // 60 que sobraram × 2
    expect(livro.caixa).toBeCloseTo(400, 2);
  });

  it('retirada da real maior que o caixa do cenário sai até o caixa', () => {
    const r = rodar([
      ...foto,
      clone({ data: '2026-03-10', tipo: 'RETIRADA', ticker: null, quantidade: 0, preco: null, valor: 1500, motivo: 'Dinheiro que saiu da carteira real' }),
    ], [vendeUmaVez('X', '2026-03-03', 50)]);
    const ret = r.operacoes.find((o) => o.tipo === 'RETIRADA')!;
    expect(ret.valor).toBeCloseTo(500, 2);
    expect(final(r).erro).toBeNull();
  });
});
