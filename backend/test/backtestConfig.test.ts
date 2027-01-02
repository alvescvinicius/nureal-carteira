import { describe, expect, it } from 'vitest';
import { ajustesDaSimulacao, CONFIG_BACKTEST, CONFIG_BUSCA, indiceDoCorte, PADRAO_BACKTEST, resolverInicio } from '../src/domain/backtest';

describe('configuração do backtest', () => {
  it('valida e completa o pedido', () => {
    const c = CONFIG_BACKTEST.parse({ periodo: '6m', partida: 'REAL', ativos: [' bova11 '] });
    expect(c.versaoIds).toEqual([]);
    expect(c.ativos).toEqual(['BOVA11']);
    expect(CONFIG_BACKTEST.safeParse({ partida: 'REAL' }).success).toBe(false); // sem período nem data
    expect(CONFIG_BACKTEST.safeParse({ periodo: '1a', partida: 'CAPITAL', capital: 1000 }).success).toBe(false); // capital sem estratégia
    expect(CONFIG_BUSCA.safeParse({ periodo: '1a', partida: 'CAPITAL', capital: 1000 }).success).toBe(true); // na busca elas vêm à parte
    expect(CONFIG_BACKTEST.safeParse({ periodo: '1a', partida: 'REAL', fatias: { 1: { tipo: 'PCT', valor: 120 } } }).success).toBe(false);
  });

  it('ajustes: o pedido vence, depois o cenário, depois o padrão', () => {
    expect(ajustesDaSimulacao({})).toEqual({
      caixaPct: PADRAO_BACKTEST.caixaPctCdi, custoPct: PADRAO_BACKTEST.custoOperacaoPct, carencia: PADRAO_BACKTEST.carenciaVendaDias, valorMinimo: PADRAO_BACKTEST.valorMinimoOperacao, cotaResidual: 0,
    });
    expect(ajustesDaSimulacao({ valorMinimoOperacao: 0 }).valorMinimo).toBe(100);
    const cenario = { caixaPctCdi: 110, custoOperacaoPct: 0.3, carenciaVendaDias: 30, valorMinimoOperacao: 500 };
    expect(ajustesDaSimulacao({ custoOperacaoPct: 0 }, cenario)).toEqual({ caixaPct: 110, custoPct: 0, carencia: 30, valorMinimo: 500, cotaResidual: 0 });
    expect(ajustesDaSimulacao({}, { ...cenario, cotaResidual: 1 }).cotaResidual).toBe(1);
  });

  it('início pela janela ou pela data', () => {
    expect(resolverInicio({ periodo: '6m' }, '2026-12-20')).toBe('2026-06-20');
    expect(resolverInicio({ periodo: 'ano' }, '2026-12-20')).toBe('2026-01-01');
    expect(resolverInicio({ periodo: 'data', inicio: '2024-03-01' }, '2026-12-20')).toBe('2024-03-01');
    expect(() => resolverInicio({ periodo: 'data' }, '2026-12-20')).toThrow();
  });

  it('corte do período igual à conta exata (sem erro de arredondamento)', () => {
    for (let n = 1; n < 2000; n++) {
      expect(indiceDoCorte(n, [2, 3])).toBe(Math.floor((n * 2) / 3));
      expect(indiceDoCorte(n, [1, 2])).toBe(Math.floor(n / 2));
    }
  });
});
