import { describe, expect, it } from 'vitest';
import { emCarteira, linhasOperacoes, motivoBr, OpBacktest, resumoVendas, tracoAcumulado } from './operacoes-backtest';

const op = (id: number, data: string, tipo: 'COMPRA' | 'VENDA' | 'APORTE', quantidade: number, preco: number, lucro: number | null = null, taxas = 0): OpBacktest => ({
  id, data, tipo, ticker: tipo === 'APORTE' ? null : 'GOLD11', quantidade, preco, valor: quantidade * preco, taxas, estrategia: 'E1 Teste', lucro, motivo: null,
});
// Vem do servidor da mais nova para a mais antiga
const ops = [op(4, '2026-10-16', 'VENDA', 100, 9, -110, 10), op(3, '2026-10-06', 'COMPRA', 100, 10), op(2, '2026-09-21', 'VENDA', 100, 12, 200), op(1, '2026-09-01', 'COMPRA', 100, 10)];

describe('operações do backtest', () => {
  it('mostra preço de compra, % e acumulado de cada venda, em ordem cronológica', () => {
    const l = linhasOperacoes(ops);
    expect(l.map((x) => x.op.id)).toEqual([1, 2, 3, 4]);
    expect(l[0]).toMatchObject({ precoCompra: null, percentual: null, acumulado: 0 });
    expect(l[1]).toMatchObject({ precoCompra: 10, percentual: 0.2, acumulado: 200, ultimaCompra: '2026-09-01' });
    expect(l[3]).toMatchObject({ precoCompra: 10, percentual: -0.11, acumulado: 90, ultimaCompra: '2026-10-06' });
  });
  it('resume acertos e médias só das vendas', () => {
    expect(resumoVendas(linhasOperacoes(ops))).toEqual({ total: 90, vendas: 2, comLucro: 1, acerto: 0.5, ganhoMedio: 200, perdaMedia: -110 });
    expect(resumoVendas([])).toMatchObject({ total: 0, acerto: null, ganhoMedio: null, perdaMedia: null });
  });
  it('mostra o que continua em carteira só dos ativos operados', () => {
    const p = (ticker: string) => ({ ticker, quantidade: 10, precoMedio: 10, valor: 110, peso: 1 });
    expect(emCarteira([p('GOLD11'), p('PETR4')], ops)).toEqual([{ ticker: 'GOLD11', quantidade: 10, precoMedio: 10, precoAtual: 11, resultado: 10, percentual: 0.1 }]);
  });
  it('desenha o acumulado a partir do zero', () => {
    expect(tracoAcumulado(linhasOperacoes(ops), 100, 24)).toEqual({ d: 'M0 22 L50 2 L100 13', zero: 22 });
    expect(tracoAcumulado(linhasOperacoes(ops.slice(2)), 100, 24)).toBeNull();
  });
  it('troca o ponto decimal dos motivos sem mexer em milhares e datas', () => {
    expect(motivoBr('Queda de 8.4% desde 23.39')).toBe('Queda de 8,4% desde 23,39');
    expect(motivoBr('Degrau 1: alta de 1.0% (gatilho 0.55%)')).toBe('Degrau 1: alta de 1,0% (gatilho 0,55%)');
    expect(motivoBr('caiu do pico (R$ 1.234,50 → R$ 12.000)')).toBe('caiu do pico (R$ 1.234,50 → R$ 12.000)');
  });
});
