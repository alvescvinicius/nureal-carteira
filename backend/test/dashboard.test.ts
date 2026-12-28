import { describe, expect, it } from 'vitest';
import { classificarAtivo, separarProduto } from '../src/domain/classificacao';
import { resolverPeriodo } from '../src/domain/periodo';

describe('classes e períodos do dashboard', () => {
  it('identifica RDBs e Tesouro sem confundir com ativos da bolsa', () => {
    expect(classificarAtivo('RDB 100% CDI - NUBANK', '')).toBe('RENDA_FIXA');
    expect(classificarAtivo('RDB 120% CDI - NUBANK', '')).toBe('RENDA_FIXA');
    expect(classificarAtivo('TESOURO SELIC', '')).toBe('TESOURO');
    expect(classificarAtivo('WRLD11', '')).toBe('ETF');
    expect(separarProduto('RDB - RDB123 - BANCO').ticker).toBe('RDB - RDB123');
  });
  it('oferece períodos de seis e doze meses segundo a data-base anterior', () => {
    expect(resolverPeriodo('6m', '2026-12-15').inicio).toBe('2026-06-16');
    expect(resolverPeriodo('12m', '2026-12-15').inicio).toBe('2025-12-16');
  });
});
