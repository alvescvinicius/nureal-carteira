import { describe, expect, it } from 'vitest';
import { CenarioComPendentes, CenarioDaRegra, EstrategiaDaRegra, geraOrdens, ordensQueCaem, regrasAtivas, statusDaRegra, ordemTemValor, minimoOperacional, estimarVenda } from '../src/domain/ordens';

const est = (o: Partial<EstrategiaDaRegra>): EstrategiaDaRegra => ({
  id: 1, estrategiaId: 1, nome: 'Rebalanceio', tipo: 'rebalanceamento', parametros: { alvo: 1 }, desde: '2026-01-02',
  ativa: true, pausadaPelaEstrategia: false, fatia: null, ...o,
});
const cen = (o: Partial<CenarioDaRegra>): CenarioDaRegra => ({ id: 1, nome: 'Plano', arquivada: false, promovido: true, estrategias: [], ...o });
const codigo = (id: number) => `E${id}`;

describe('cenários que geram ordens', () => {
  it('só promovidos e não arquivados', () => {
    expect(geraOrdens({ promovido: true, arquivada: false })).toBe(true);
    expect(geraOrdens({ promovido: false, arquivada: false })).toBe(false);
    expect(geraOrdens({ promovido: true, arquivada: true })).toBe(false);
  });
});

describe('regras ativas', () => {
  it('status da regra', () => {
    expect(statusDaRegra({ ativa: true, pausadaPelaEstrategia: false })).toBe('active');
    expect(statusDaRegra({ ativa: false, pausadaPelaEstrategia: true })).toBe('paused_by_strategy');
    expect(statusDaRegra({ ativa: false, pausadaPelaEstrategia: false })).toBe('paused_by_user');
  });

  it('lista só cenários promovidos, ativas antes das pausadas, sem as desligadas à mão', () => {
    const r = regrasAtivas(
      [
        cen({ id: 1, nome: 'Plano', estrategias: [
          est({ id: 10, estrategiaId: 3, nome: 'Paridade de risco', ativa: false, pausadaPelaEstrategia: true }),
          est({ id: 11, estrategiaId: 5, nome: 'Momento', fatia: { tipo: 'PCT', valor: 40 } }),
          est({ id: 12, estrategiaId: 7, nome: 'Desligada', ativa: false }),
        ] }),
        cen({ id: 2, nome: 'Teste', promovido: false, estrategias: [est({ id: 20 })] }),
        cen({ id: 3, nome: 'Arquivado', arquivada: true, estrategias: [est({ id: 30 })] }),
      ],
      codigo,
    );
    expect(r.map((x) => [x.id, x.name, x.status])).toEqual([
      [11, 'E5 Momento', 'active'],
      [10, 'E3 Paridade de risco', 'paused_by_strategy'],
    ]);
    expect(r[0].slice).toEqual({ type: 'pct', value: 40 });
    expect(r[0]).toMatchObject({ scenarioId: 1, scenarioName: 'Plano', promoted: true, since: '2026-01-02' });
  });

  it('vários cenários promovidos ao mesmo tempo', () => {
    const r = regrasAtivas([cen({ id: 1, nome: 'B', estrategias: [est({ id: 1 })] }), cen({ id: 2, nome: 'A', estrategias: [est({ id: 2 })] })], codigo);
    expect(r.map((x) => x.scenarioName)).toEqual(['A', 'B']);
  });
});

describe('ordens canceladas', () => {
  const pend = (ticker: string) => ({ tipo: 'COMPRA' as const, ticker, quantidade: 2, motivo: 'abaixo do alvo' });
  const cv = (o: Partial<CenarioComPendentes> = {}): CenarioComPendentes => ({
    promovido: true, arquivada: false, processadoAte: '2026-12-18',
    estrategias: [
      { id: 1, ativa: true, memoria: { pendentes: [pend('WRLD11')] } },
      { id: 2, ativa: true, memoria: { pendentes: [pend('IVVB11'), pend('NASD11')] } },
      { id: 3, ativa: false, memoria: { pendentes: [pend('KNCR11')] } },
    ],
    ...o,
  });

  it('pega as confirmadas das estratégias que param', () => {
    expect(ordensQueCaem(cv(), '2026-12-18', [2]).map((x) => x.ordem.ticker)).toEqual(['IVVB11', 'NASD11']);
    expect(ordensQueCaem(cv(), '2026-12-18').map((x) => [x.estrategiaId, x.ordem.ticker])).toEqual([[1, 'WRLD11'], [2, 'IVVB11'], [2, 'NASD11']]);
  });

  it('ignora cenário não promovido, arquivado ou com pendentes antigas', () => {
    expect(ordensQueCaem(cv({ promovido: false }), '2026-12-18')).toEqual([]);
    expect(ordensQueCaem(cv({ arquivada: true }), '2026-12-18')).toEqual([]);
    expect(ordensQueCaem(cv({ processadoAte: '2026-12-17' }), '2026-12-18')).toEqual([]);
    expect(ordensQueCaem(cv({ processadoAte: null }), '2026-12-18')).toEqual([]);
  });
});

describe('proteção financeira das ordens reais', () => {
  it('bloqueia a venda irrelevante do NASD11 mesmo com cenário em liquidação', () => {
    const minimo = minimoOperacional(0);
    expect(minimo).toBe(100);
    expect(minimoOperacional(500)).toBe(500);
    expect(ordemTemValor('VENDA', 1, 21.94, 337, minimo)).toBe(false);
    expect(ordemTemValor('VENDA', 5, 21.94, 337, minimo)).toBe(true);
    expect(ordemTemValor('VENDA', 1, 21.94, 1, minimo)).toBe(true);
    expect(ordemTemValor('VENDA', 338, 21.94, 337, minimo)).toBe(false);
    expect(ordemTemValor('VENDA', 1, null, 1, minimo)).toBe(false);
    expect(ordemTemValor('COMPRA', 1, 21.94, 337, minimo)).toBe(false);
    expect(ordemTemValor('APORTE', 0, null, 0, minimo)).toBe(true);
  });

  it('calcula lucro, IR indicativo, taxas e líquido usando preço médio real', () => {
    expect(estimarVenda(84, 21.94, 17.48, 1, 0.15)).toEqual({
      custo: 1468.32, lucro: 373.64, ir: 56.05, lucroLiquido: 317.59,
      liquido: 1785.91, rentabilidade: 373.64 / 1468.32,
      rentabilidadeLiquida: 317.59 / 1468.32, aliquota: 0.15,
    });
    expect(estimarVenda(10, 10, 12, 1, 0.2)).toMatchObject({ lucro: -21, ir: 0, lucroLiquido: -21, liquido: 99 });
  });
});
