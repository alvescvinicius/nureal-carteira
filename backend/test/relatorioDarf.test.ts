import { describe, expect, it } from 'vitest';
import { calcularCarteira } from '../src/domain/carteira';
import { calcularIR } from '../src/domain/imposto';
import { avisosIR, montarDarfs } from '../src/domain/relatorioDarf';
import { Ativo, Categoria, Movimentacao } from '../src/domain/types';

const mov = (data: string, categoria: Categoria, ticker: string, quantidade: number, preco: number, extra: Partial<Movimentacao> = {}): Movimentacao =>
  ({ data, categoria, ticker, quantidade, preco, valor: null, taxas: 0, entradaSaida: null, ...extra });
const ativos = new Map<string, Ativo>([
  ['PETR4', { ticker: 'PETR4', nome: 'PETROBRAS', tipo: 'ACAO' }],
  ['HGLG11', { ticker: 'HGLG11', nome: 'CGHG LOGISTICA FII', tipo: 'FII' }],
  ['KDIF11', { ticker: 'KDIF11', nome: 'KINEA INFRA', tipo: 'FII' }],
  ['PETRA30', { ticker: 'PETRA30', nome: '', tipo: 'OUTRO' }],
]);
const apurar = (movs: Movimentacao[]) => {
  const c = calcularCarteira(movs, ativos, new Map());
  return { c, meses: calcularIR(c.vendas, c.proventos).meses };
};

describe('regras do IR', () => {
  it('retenção de até R$ 1,00 no mês é dispensada e não abate o DARF', () => {
    const base = mov('2026-01-05', 'COMPRA', 'HGLG11', 1000, 100);
    const ate = apurar([base, mov('2026-02-10', 'VENDA', 'HGLG11', 160, 125)]).meses[0]; // 20.000 -> R$ 1,00
    expect(ate.irrf).toBe(0);
    expect(ate.darf).toBe(800);
    const acima = apurar([base, mov('2026-02-10', 'VENDA', 'HGLG11', 200, 125)]).meses[0]; // 25.000 -> R$ 1,25
    expect(acima.irrf).toBe(1.25);
    expect(acima.darf).toBe(998.75);
  });

  it('o limite de R$ 20 mil olha o valor bruto, sem descontar taxas', () => {
    const compra = mov('2026-01-05', 'COMPRA', 'PETR4', 1000, 10);
    const acima = apurar([compra, mov('2026-02-10', 'VENDA', 'PETR4', 1000, 20.01, { taxas: 15 })]).meses[0]; // líquido 19.995
    expect(acima.isentoAcoes).toBe(false);
    expect(acima.vendasAcoes).toBe(20010);
    expect(acima.baseComum).toBe(9995); // a taxa continua reduzindo o lucro
    expect(apurar([compra, mov('2026-02-10', 'VENDA', 'PETR4', 1000, 20)]).meses[0].isentoAcoes).toBe(true); // exatos 20.000
  });

  it('comprar numa corretora e vender em outra no mesmo dia não é day trade', () => {
    const dia = (a?: string, b?: string) => apurar([
      mov('2026-01-05', 'COMPRA', 'PETR4', 100, 10, { instituicao: 'A' }),
      mov('2026-02-10', 'COMPRA', 'PETR4', 100, 20, { instituicao: a }),
      mov('2026-02-10', 'VENDA', 'PETR4', 100, 30, { instituicao: b }),
    ]);
    const outra = dia('A', 'B');
    expect(outra.c.vendas.map((v) => [v.dayTrade, v.lucro])).toEqual([[false, 1500]]); // preço médio 15
    expect(outra.c.posicoes[0]).toMatchObject({ quantidade: 100, custo: 1500 });
    expect(dia('A', 'A').c.vendas.map((v) => [v.dayTrade, v.lucro])).toEqual([[true, 1000]]);
    expect(dia('A', undefined).c.vendas[0].dayTrade).toBe(true); // sem a corretora, não dá para separar
  });
});

describe('relatório dos DARFs', () => {
  it('traz período, vencimento, saldo anterior e situação', () => {
    const { meses } = apurar([
      mov('2026-01-05', 'COMPRA', 'HGLG11', 100, 100),
      mov('2026-02-10', 'VENDA', 'HGLG11', 1, 120), // R$ 4,00: acumula
      mov('2026-03-10', 'VENDA', 'HGLG11', 2, 130), // + R$ 12,00
      mov('2026-11-10', 'VENDA', 'HGLG11', 10, 150),
      mov('2026-12-10', 'VENDA', 'HGLG11', 10, 150),
    ]);
    const d = montarDarfs(meses, '2026-12-28');
    expect(d.map((x) => [x.mes, x.valor, x.situacao])).toEqual([
      ['2026-03', 16, 'PRAZO_ENCERRADO'], ['2026-11', 100, 'A_VENCER'], ['2026-12', 100, 'EM_APURACAO'],
    ]);
    expect(d[0]).toMatchObject({ codigo: '6015', periodoApuracao: '2026-03-31', vencimento: '2026-04-30', saldoAnterior: 4, impostoFII: 12 });
  });

  it('avisa sobre custo ausente, tipo suspeito, ativo fora do DARF e venda liquidada na virada do mês', () => {
    const movs = [
      mov('2026-02-10', 'VENDA', 'PETR4', 10, 30),
      mov('2026-02-11', 'COMPRA', 'KDIF11', 10, 100), mov('2026-02-12', 'VENDA', 'KDIF11', 10, 110),
      mov('2026-02-11', 'COMPRA', 'PETRA30', 10, 1), mov('2026-02-12', 'VENDA', 'PETRA30', 10, 2),
      mov('2026-02-11', 'COMPRA', 'HGLG11', 10, 100),
      mov('2026-03-02', 'VENDA', 'HGLG11', 5, 110, { descricaoOriginal: 'Transferência - Liquidação' }),
      mov('2026-03-20', 'VENDA', 'HGLG11', 5, 110, { descricaoOriginal: 'Transferência - Liquidação' }),
    ];
    const a = avisosIR(calcularCarteira(movs, ativos, new Map()).vendas, movs, ativos);
    expect(a.map((x) => `${x.mes} ${x.ticker}`)).toEqual(['2026-02 KDIF11', '2026-02 PETR4', '2026-02 PETRA30', '2026-03 HGLG11']);
  });
});
