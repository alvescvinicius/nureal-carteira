import { describe, expect, it } from 'vitest';
import { barras, ehFragil, sinaisDoTeste } from './veredito-backtest';

const lado = (rentabilidade: number, drawdownMaximo: number, cotas: number[]) => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metricas: { rentabilidade, drawdownMaximo, cdiPeriodo: 0.1 } as any,
  pontos: cotas.map((cota, i) => ({ data: `2026-01-0${i + 1}`, cota, valor: cota })),
});

describe('veredito do teste', () => {
  it('compara com não mexer, CDI, pior queda e as duas metades', () => {
    const s = sinaisDoTeste({ comEstrategias: lado(0.2, -0.05, [100, 105, 110, 115, 120]), semEstrategias: lado(0.12, -0.09, [100, 100, 100, 110, 112]) });
    expect(s.map((x) => [x.id, x.ok])).toEqual([['manter', true], ['cdi', true], ['queda', true], ['metades', false]]);
    expect(s[3].com).toBeCloseTo(0.1);
    expect(s[3].ref).toBeCloseTo(120 / 110 - 1.12);
  });
  it('empate não conta a favor e série curta não tem metades', () => {
    const l = lado(0.1, -0.05, [100, 110]);
    expect(sinaisDoTeste({ comEstrategias: l, semEstrategias: l }).map((x) => x.ok)).toEqual([false, false, false]);
    expect(sinaisDoTeste({ comEstrategias: { metricas: null, pontos: [] }, semEstrategias: l })).toEqual([]);
  });
  it('desconta 0,1% por operação só do que ainda não foi cobrado', () => {
    const base = { comEstrategias: lado(0.14, -0.05, [100, 114]), semEstrategias: lado(0.12, -0.05, [100, 112]) };
    const custo = (custoConfigurado: number) => sinaisDoTeste({ ...base, precisao: { foraDoCalculo: { custoConfigurado, custo01pp: 0.03 } } }).find((x) => x.id === 'custo');
    expect(custo(0)).toMatchObject({ ok: false });
    expect(custo(0)!.com).toBeCloseTo(0.11);
    expect(custo(0.05)).toMatchObject({ ok: true });
    expect(custo(0.1)).toBeUndefined();
  });
  it('marca como frágil quem perde mais da metade do ganho nos vizinhos', () => {
    expect(ehFragil({ rentabilidade: 0.3, vizinhos: 0.15 }, 0.1)).toBe(true);
    expect(ehFragil({ rentabilidade: 0.3, vizinhos: 0.25 }, 0.1)).toBe(false);
    expect(ehFragil({ rentabilidade: 0.105, vizinhos: 0.1 }, 0.1)).toBe(false);
    expect(ehFragil({ rentabilidade: 0.3, vizinhos: null }, 0.1)).toBe(false);
    expect(ehFragil({ rentabilidade: 0.05, vizinhos: 0 }, 0.1)).toBe(false);
  });
  it('desenha barras a partir do zero, com negativos à esquerda', () => {
    expect(barras([3, -1])).toEqual([{ esquerda: 25, largura: 75 }, { esquerda: 0, largura: 25 }]);
    expect(barras([0, 0])[0].largura).toBe(0);
  });
});
