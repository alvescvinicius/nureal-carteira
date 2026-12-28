import { describe, expect, it } from 'vitest';
import { descontarAcatadas, OrdemAcatada } from '../src/domain/acatadas';
import { MOTIVO_AJUSTE_REAL, OperacaoVirtual } from '../src/domain/laboratorio';

const op = (origem: 'CLONE' | 'ESTRATEGIA', data: string, tipo: OperacaoVirtual['tipo'], quantidade: number, valor: number, extra: Partial<OperacaoVirtual> = {}): OperacaoVirtual =>
  ({ origem, data, tipo, ticker: quantidade ? 'NASD11' : null, quantidade, preco: quantidade ? valor / quantidade : null, valor, taxas: 0, ...extra });
const acatada = (tipo: 'COMPRA' | 'VENDA', quantidade: number, pregao = '2026-12-28'): OrdemAcatada => ({ pregao, tipo, ticker: 'NASD11', quantidade });
const resumo = (l: OperacaoVirtual[]) => l.map((o) => [o.data, o.tipo, o.quantidade, o.valor]);

describe('ordem acatada e executada conta uma vez só no cenário', () => {
  const venda = [op('CLONE', '2026-12-28', 'VENDA', 60, 1400, { taxas: 2 }), op('CLONE', '2026-12-28', 'RETIRADA', 0, 1398)];
  const simulada = [op('ESTRATEGIA', '2026-12-28', 'VENDA', 60, 1390)];

  it('sem ordem acatada, ou sem simulação, nada muda', () => {
    expect(descontarAcatadas(venda, simulada, [])).toEqual(venda);
    expect(descontarAcatadas(venda, [], [acatada('VENDA', 60)])).toEqual(venda);
  });
  it('venda: sai a operação do extrato e o dinheiro dela', () => {
    expect(descontarAcatadas(venda, simulada, [acatada('VENDA', 60)])).toEqual([]);
  });
  it('compra: sai a operação e o dinheiro novo; renda fixa do mesmo dia fica', () => {
    const compra = [op('CLONE', '2026-12-28', 'APORTE', 0, 1501), op('CLONE', '2026-12-28', 'COMPRA', 20, 500, { taxas: 1 })];
    expect(resumo(descontarAcatadas(compra, [op('ESTRATEGIA', '2026-12-28', 'COMPRA', 20, 505)], [acatada('COMPRA', 20)]))).toEqual([['2026-12-28', 'APORTE', 0, 1000]]);
  });
  it('a pessoa vendeu mais que a ordem: a diferença continua entrando', () => {
    const r = descontarAcatadas([op('CLONE', '2026-12-28', 'VENDA', 100, 2000), op('CLONE', '2026-12-28', 'RETIRADA', 0, 2000)], simulada, [acatada('VENDA', 60)]);
    expect(resumo(r)).toEqual([['2026-12-28', 'VENDA', 40, 800], ['2026-12-28', 'RETIRADA', 0, 800]]);
  });
  it('execução em partes e com a data da liquidação', () => {
    const partes = [op('CLONE', '2026-12-29', 'VENDA', 25, 500), op('CLONE', '2026-12-30', 'VENDA', 35, 700)];
    expect(descontarAcatadas(partes, simulada, [acatada('VENDA', 60)])).toEqual([]);
  });
  it('não alcança operação de antes do pregão nem de muito depois, nem de outro ativo ou lado', () => {
    const outras = [op('CLONE', '2026-12-23', 'VENDA', 60, 1), op('CLONE', '2027-01-20', 'VENDA', 60, 1), op('CLONE', '2026-12-28', 'COMPRA', 60, 1), op('CLONE', '2026-12-28', 'VENDA', 60, 1, { ticker: 'IVVB11' })];
    expect(descontarAcatadas(outras, simulada, [acatada('VENDA', 60)])).toEqual(outras);
  });
  it('duas ordens seguidas do mesmo ativo descontam cada uma a sua', () => {
    const reais = [op('CLONE', '2026-12-28', 'VENDA', 60, 600), op('CLONE', '2026-12-29', 'VENDA', 30, 300)];
    const sims = [...simulada, op('ESTRATEGIA', '2026-12-29', 'VENDA', 30, 300)];
    expect(descontarAcatadas(reais, sims, [acatada('VENDA', 60), acatada('VENDA', 30, '2026-12-29')])).toEqual([]);
    expect(resumo(descontarAcatadas(reais, sims, [acatada('VENDA', 60)]))).toEqual([['2026-12-29', 'VENDA', 30, 300]]);
  });
  it('acerto de evento da B3 não é execução de ordem', () => {
    const ajuste = [op('CLONE', '2026-12-28', 'VENDA', 60, 600, { motivo: MOTIVO_AJUSTE_REAL })];
    expect(descontarAcatadas(ajuste, simulada, [acatada('VENDA', 60)])).toEqual(ajuste);
  });
});
