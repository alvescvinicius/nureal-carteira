import { describe, expect, it } from 'vitest';
import { congelarConfig, resumirSimulacao, type ResultadoParaSalvar } from '../src/domain/simulacao';

const serie = (cotas: number[]) => cotas.map((cota, i) => ({ data: `2026-01-0${i + 1}`, cota, valor: cota }));
const r = (com: number[], sem: number[]): ResultadoParaSalvar<{ rentabilidade: number }> => ({
  inicio: '2026-01-01', fim: '2026-01-05', capitalInicial: 100, patrimonioFinal: 120,
  comEstrategias: { metricas: { rentabilidade: 0.2 }, pontos: serie(com) }, semEstrategias: { metricas: { rentabilidade: 0.1 }, pontos: serie(sem) },
  estrategias: [{ versaoId: 7, codigo: 'E3', nome: 'Queda', nomeTipo: 'Compra', parametros: { queda: 4 }, fatia: { tipo: 'PCT', valor: 30 }, compras: 3, vendas: 1 }],
  precisao: { foraDoCalculo: { custoConfigurado: 0, custo01pp: 0.01 } },
});

describe('simulação salva', () => {
  it('resume com começo, meio e fim nas mesmas datas', () => {
    const x = resumirSimulacao(r([100, 105, 110, 115, 120], [100, 101, 102, 103, 104]));
    expect(x.comEstrategias.pontos.map((p) => p.cota)).toEqual([100, 110, 120]);
    expect(x.semEstrategias.pontos.map((p) => p.cota)).toEqual([100, 102, 104]);
    expect([x.compras, x.vendas]).toEqual([3, 1]);
    expect(resumirSimulacao(r([100, 110], [100, 101])).comEstrategias.pontos).toEqual([]);
  });
  it('congela os parâmetros e as fatias que rodaram', () => {
    const c = congelarConfig({ periodo: '1a', partida: 'REAL', versaoIds: [5], ativos: ['BOVA11'] }, r([100], [100]).estrategias);
    expect(c).toMatchObject({ periodo: '1a', versaoIds: [7], parametros: { 7: { queda: 4 } }, fatias: { 7: { tipo: 'PCT', valor: 30 } } });
    expect(c.ativos).toBeUndefined();
  });
});
