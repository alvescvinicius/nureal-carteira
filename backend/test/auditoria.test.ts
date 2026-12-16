/** Casos reais encontrados na auditoria com os extratos da B3. */
import { describe, expect, it } from 'vitest';
import { calcularCarteira } from '../src/domain/carteira';
import { Ativo, Movimentacao } from '../src/domain/types';

const ativos = new Map<string, Ativo>([
  ['JBSS3', { ticker: 'JBSS3', nome: '', tipo: 'ACAO' }],
  ['JBSS32', { ticker: 'JBSS32', nome: '', tipo: 'BDR' }],
  ['J8BS11', { ticker: 'J8BS11', nome: '', tipo: 'OUTRO' }],
  ['PETR4', { ticker: 'PETR4', nome: '', tipo: 'ACAO' }],
  ['PETR3', { ticker: 'PETR3', nome: '', tipo: 'ACAO' }],
  ['CDB - X', { ticker: 'CDB - X', nome: '', tipo: 'RENDA_FIXA' }],
]);
let id = 1;
const m = (data: string, categoria: Movimentacao['categoria'], ticker: string, quantidade: number, preco: number | null, extra: Partial<Movimentacao> = {}): Movimentacao => ({
  id: id++, data, categoria, ticker, quantidade, preco, valor: preco === null ? null : quantidade * preco, taxas: 0,
  entradaSaida: categoria === 'VENDA' || categoria === 'RESGATE' ? 'DEBITO' : 'CREDITO', ...extra,
});
const outro = (data: string, ticker: string, q: number, descricao: string) =>
  m(data, 'OUTRO', ticker, q, null, { descricaoOriginal: descricao, entradaSaida: 'CREDITO' });

describe('auditoria com extratos reais', () => {
  it('conversão JBSS3 -> JBSS32: custo transferido, sem posição fantasma e venda com lucro real', () => {
    const r = calcularCarteira(
      [
        m('2025-05-26', 'COMPRA', 'JBSS3', 24, 39.0975),
        outro('2025-06-10', 'J8BS11', 12, 'Incorporação'),
        outro('2025-06-10', 'JBSS32', 12, 'Atualização'),
        m('2025-06-30', 'VENDA', 'JBSS32', 12, 70),
      ],
      ativos, new Map(),
    );
    expect(r.posicoes).toHaveLength(0);
    const venda = r.vendas.find((v) => v.ticker === 'JBSS32')!;
    expect(venda.custo).toBeCloseTo(938.34, 2);
    expect(venda.lucro).toBeCloseTo(840 - 938.34, 2);
    expect(r.avisos.join(' ')).toMatch(/conversão detectada/);
    expect(r.avisos.join(' ')).not.toMatch(/faltam/);
  });

  it('"Atualização" é só fotografia da posição: não soma quantidade', () => {
    const r = calcularCarteira(
      [m('2025-03-06', 'COMPRA', 'PETR4', 190, 34.28), outro('2025-03-17', 'PETR4', 190, 'Atualização')],
      ativos, new Map(),
    );
    expect(r.posicoes[0].quantidade).toBe(190);
  });

  it('sem Incorporação no dia, uma Atualização maior não converte nada', () => {
    const r = calcularCarteira(
      [m('2025-03-06', 'COMPRA', 'PETR3', 10, 30), outro('2025-03-17', 'PETR4', 50, 'Atualização')],
      ativos, new Map(),
    );
    expect(r.posicoes.map((p) => [p.ticker, p.quantidade])).toEqual([['PETR3', 10]]);
  });

  it('renda fixa sem cotação vale pelo último PU (resgate) × quantidade', () => {
    const r = calcularCarteira(
      [m('2026-01-05', 'COMPRA', 'CDB - X', 100000, 0.01), m('2026-02-05', 'RESGATE', 'CDB - X', 40000, 0.0102)],
      ativos, new Map(),
    );
    const p = r.posicoes[0];
    expect(p.quantidade).toBe(60000);
    expect(p.custo).toBeCloseTo(600);
    expect(p.valorMercado).toBeCloseTo(612);
    expect(r.vendas[0].lucro).toBeCloseTo(8); // 408 resgatado − 400 de custo
  });

  it('várias saídas sem entrada no extrato geram um único aviso por ativo', () => {
    const r = calcularCarteira(
      [m('2026-02-20', 'RESGATE', 'CDB - X', 100, 0.01), m('2026-02-25', 'RESGATE', 'CDB - X', 200, 0.01), m('2026-03-01', 'RESGATE', 'CDB - X', 300, 0.01)],
      ativos, new Map(),
    );
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatch(/3 vendas\/resgates entre 2026-02-20 e 2026-03-01.*faltam 600/);
    expect(r.totais.lucroRealizado).toBe(0);
  });
});
