import { describe, expect, it } from 'vitest';
import { casarLiquidacoes, FONTE_NOVA, Negocio } from '../src/importer/casamento';
import { classificarAtivo, normalizarTicker, separarProduto } from '../src/domain/classificacao';

const n = (data: string, lado: 'COMPRA' | 'VENDA', ticker: string, quantidade: number, valor: number, fonte = 1): Negocio => ({ ticker, lado, data, quantidade, valor, fonte });

describe('casamento Negociação x liquidação', () => {
  it('soma os negócios do pregão e casa com a liquidação D+2', () => {
    const r = casarLiquidacoes(
      [{ id: 10, ticker: 'BBAS3', lado: 'COMPRA', data: '2026-10-29', quantidade: 300, valor: 5340 }],
      [n('2026-10-27', 'COMPRA', 'BBAS3', 100, 1780), n('2026-10-27', 'COMPRA', 'BBAS3', 200, 3560)],
    );
    expect(r.get(10)).toBe(1);
  });

  it('feriado: uma liquidação cobre dois pregões', () => {
    const r = casarLiquidacoes(
      [{ id: 1, ticker: 'VALE3', lado: 'VENDA', data: '2026-11-18', quantidade: 30, valor: 1800 }],
      [n('2026-11-13', 'VENDA', 'VALE3', 10, 600), n('2026-11-16', 'VENDA', 'VALE3', 20, 1200)],
    );
    expect(r.has(1)).toBe(true);
  });

  it('não casa quantidade diferente, lado oposto nem fora da janela', () => {
    const neg = [n('2026-10-01', 'COMPRA', 'ITSA4', 100, 1000)];
    expect(casarLiquidacoes([{ id: 1, ticker: 'ITSA4', lado: 'COMPRA', data: '2026-10-03', quantidade: 99, valor: 1000 }], neg).size).toBe(0);
    expect(casarLiquidacoes([{ id: 1, ticker: 'ITSA4', lado: 'VENDA', data: '2026-10-03', quantidade: 100, valor: 1000 }], neg).size).toBe(0);
    expect(casarLiquidacoes([{ id: 1, ticker: 'ITSA4', lado: 'COMPRA', data: '2026-10-20', quantidade: 100, valor: 1000 }], neg).size).toBe(0);
    expect(casarLiquidacoes([{ id: 1, ticker: 'ITSA4', lado: 'COMPRA', data: '2026-09-30', quantidade: 100, valor: 1000 }], neg).size).toBe(0); // liquidação antes do pregão
  });

  it('pregões idênticos em dias diferentes casam um a um, em ordem', () => {
    const r = casarLiquidacoes(
      [
        { id: 1, ticker: 'PETR4', lado: 'COMPRA', data: '2026-03-04', quantidade: 10, valor: 350 },
        { id: 2, ticker: 'PETR4', lado: 'COMPRA', data: '2026-03-11', quantidade: 10, valor: 350 },
      ],
      [n('2026-03-02', 'COMPRA', 'PETR4', 10, 350, 7), n('2026-03-09', 'COMPRA', 'PETR4', 10, 350, 8)],
    );
    expect([r.get(1), r.get(2)]).toEqual([7, 8]);
  });

  it('aceita diferença de centavos e preserva a fonte nova', () => {
    const r = casarLiquidacoes(
      [{ id: 1, ticker: 'DIRR3', lado: 'COMPRA', data: '2025-10-09', quantidade: 32, valor: 477.89 }],
      [n('2025-10-07', 'COMPRA', 'DIRR3', 32, 477.9, FONTE_NOVA)],
    );
    expect(r.get(1)).toBe(FONTE_NOVA);
  });
});

describe('ativos da B3 (casos do extrato real)', () => {
  it('sufixos F (fracionário) e L viram o ticker base', () => {
    expect(normalizarTicker('PETR4F')).toBe('PETR4');
    expect(separarProduto('DIRR3L - DIRECIONAL ENGENHARIA S/A').ticker).toBe('DIRR3');
  });
  it('CDB com e sem nome do emissor é o mesmo título', () => {
    expect(separarProduto('CDB - CDBA26BC227 - BANCO DO BRASIL S/A')).toEqual({ ticker: 'CDB - CDBA26BC227', nome: 'BANCO DO BRASIL S/A' });
    expect(separarProduto('CDB - CDBA26BC227').ticker).toBe('CDB - CDBA26BC227');
    expect(classificarAtivo('CDB - CDBA26BC227', 'BANCO DO BRASIL S/A')).toBe('RENDA_FIXA');
    expect(separarProduto('LCI - 24D02724495 - BANCO DO BRASIL S/A').ticker).toBe('LCI - 24D02724495');
  });
  it('ETFs conhecidos não são confundidos com FII', () => {
    for (const t of ['IVVB11', 'NASD11', 'WRLD11', 'HODL11', 'BOVA11']) expect(classificarAtivo(t, '')).toBe('ETF');
    expect(classificarAtivo('KNCR11', '')).toBe('FII');
  });
});
