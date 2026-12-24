import { describe, expect, it } from 'vitest';
import { compraEscalonada } from '../src/domain/estrategias/catalogo/compraEscalonada';
import { vendaEscalonadaPura } from '../src/domain/estrategias/catalogo/vendaEscalonadaPura';
import type { ContextoDecisao, Memoria } from '../src/domain/estrategias/tipos';
import { camposOtimizaveis } from '../src/domain/estrategias/otimizacao';

function contexto(preco: number, caixa = 10000, quantidade = 100): ContextoDecisao {
  return { data: '2026-01-02', caixa, patrimonio: caixa + preco * quantidade, quantidade: () => quantidade,
    precoMedio: () => 100, tickersEmCarteira: () => ['WRLD11'], preco: () => preco, temPregao: () => true,
    precoEm: () => preco, fechamentos: () => [preco], rendimentoCdi: () => 0, rendimentoCdiEntre: () => 0 };
}

describe('regras escalonadas separadas', () => {
  it('compra por degrau usando apenas o caixa após a reserva', () => {
    const mem: Memoria = {};
    const p = compraEscalonada.schema.parse({ ativos: ['WRLD11'], queda: 5, percentualCaixa: 20, reserva: 1000 });
    expect(compraEscalonada.decidir(contexto(100), p, mem)).toEqual([]);
    expect(compraEscalonada.decidir(contexto(95), p, mem)).toMatchObject([{ tipo: 'COMPRA', ticker: 'WRLD11', quantidade: 18 }]);
    expect(compraEscalonada.decidir(contexto(95, 0), p, mem)).toEqual([]);
  });
  it('vende percentual da posição em degraus sem criar compras', () => {
    const mem: Memoria = {};
    const p = vendaEscalonadaPura.schema.parse({ ativos: ['WRLD11'], gatilhoInicial: 4, incremento: 2, percentualVenda: 20, reinicio: 0 });
    expect(vendaEscalonadaPura.decidir(contexto(104), p, mem)).toMatchObject([{ tipo: 'VENDA', quantidade: 20 }]);
    expect(vendaEscalonadaPura.decidir(contexto(104), p, mem)).toEqual([]);
    expect(vendaEscalonadaPura.decidir(contexto(106, 0, 80), p, mem)).toMatchObject([{ tipo: 'VENDA', quantidade: 16 }]);
  });
  it('oferece parâmetros de degrau e tamanho ao otimizador', () => {
    expect(camposOtimizaveis(compraEscalonada).map(c => c.chave)).toEqual(expect.arrayContaining(['queda', 'percentualCaixa', 'reserva']));
    expect(camposOtimizaveis(vendaEscalonadaPura).map(c => c.chave)).toEqual(expect.arrayContaining(['gatilhoInicial', 'incremento', 'percentualVenda', 'reinicio']));
  });
});
