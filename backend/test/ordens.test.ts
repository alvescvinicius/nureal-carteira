import { describe, expect, it } from 'vitest';
import { CenarioDaRegra, EstrategiaDaRegra, geraOrdens, regrasAtivas, statusDaRegra } from '../src/domain/ordens';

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
