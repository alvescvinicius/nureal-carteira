import { describe, expect, it } from 'vitest';
import { definicao, executarEstrategias } from '../src/domain/estrategias';
import { CenarioDeTeste, DIAS, partida, rodarEstrategias, semCdi, tabela } from './kit';

const cenario = (precos: Record<string, (i: number) => number>, compras: [string, number, number][], caixa = 100_000, dias = 20): CenarioDeTeste => ({
  precos: tabela(precos), cdi: semCdi, inicio: DIAS[0], ate: DIAS[dias], partida: partida(DIAS[0], compras, caixa),
});
const rodar = (c: CenarioDeTeste, parametros: object, ajustes = {}) =>
  rodarEstrategias(c, [{ tipo: 'CARNEIRO', parametros: { queda: 10, subida: 25, agua: 9, ...parametros } }], ajustes).novas;
/** Preço por trechos: cada valor dura 3 pregões. */
const passos = (...v: number[]) => (i: number) => v[Math.min(v.length - 1, Math.floor(i / 3))];
const resumo = (l: { tipo: string; ticker: string | null; quantidade: number }[]) => l.map((o) => `${o.tipo} ${o.ticker} ${o.quantidade}`);

describe("Carneiro d'água", () => {
  it('compra na queda, vende só o que devolve o dinheiro e guarda o resto', () => {
    const v = rodar(cenario({ A: passos(100, 80, 100) }, []), { ativos: ['A'] });
    expect(resumo(v)).toEqual(['COMPRA A 112', 'VENDA A 90']); // 9.000/80 = 112; 8.960/100 = 90; guarda 22
    expect(v.map((o) => o.data)).toEqual([DIAS[4], DIAS[7]]); // sempre no pregão seguinte ao gatilho
    expect(v[1].valor).toBeGreaterThanOrEqual(v[0].valor);
  });

  it('repete com o mesmo dinheiro e nunca vende as cotas guardadas', () => {
    const v = rodar(cenario({ A: passos(100, 80, 100, 80, 100, 170) }, []), { ativos: ['A'] });
    expect(v.map((o) => o.tipo)).toEqual(['COMPRA', 'VENDA', 'COMPRA', 'VENDA']);
    expect(v.some((o) => o.tipo === 'APORTE')).toBe(false);
    expect(v.reduce((s, o) => s + (o.tipo === 'COMPRA' ? o.quantidade : -o.quantidade), 0)).toBeGreaterThan(40);
  });

  it('não vende o que você já tinha', () => {
    expect(rodar(cenario({ A: passos(100, 170) }, [['A', 100, 100]]), {})).toHaveLength(0);
  });

  it('em queda longa abre uma batida por degrau, até o limite', () => {
    const c = cenario({ A: passos(100, 89, 79, 70, 60, 50) }, []);
    expect(rodar(c, { ativos: ['A'], abertas: 2 })).toHaveLength(2);
    expect(rodar(c, { ativos: ['A'], abertas: 4 })).toHaveLength(4);
  });

  it('sem caixa não opera; com pouco caixa a maior queda vem primeiro', () => {
    expect(rodar(cenario({ A: passos(100, 80) }, [['A', 100, 100]], 0), {})).toHaveLength(0);
    const v = rodar(cenario({ A: passos(100, 88), B: passos(100, 70) }, [['A', 500, 100], ['B', 500, 100]], 1000), { agua: 50 });
    expect(v[0].ticker).toBe('B');
  });

  it('só fecha quando sobra ao menos uma cota', () => {
    const c = cenario({ A: passos(100, 80, 100, 170) }, [], 4000); // agua 9% → 4 cotas = 320; a 100 sobraria 0
    expect(resumo(rodar(c, { ativos: ['A'] }))).toEqual(['COMPRA A 4', 'VENDA A 2']);
    expect(rodar(c, { ativos: ['A'] })[1].preco).toBe(170);
  });

  it('desdobramento não abre nem fecha batida, e as cotas acompanham', () => {
    const c = cenario({ A: passos(100, 80, 8, 10) }, []);
    const v = rodar(c, { ativos: ['A'] }).filter((o) => o.motivo?.includes('carneiro'));
    expect(resumo(v)).toEqual(['COMPRA A 112', 'VENDA A 896']); // 1.120 cotas; 8.960/10 = 896
  });

  it('respeita o valor mínimo por operação', () => {
    expect(rodar(cenario({ A: passos(100, 80) }, []), { ativos: ['A'] }, { valorMinimoOperacao: 10_000 })).toHaveLength(0);
  });

  it('processar em partes dá o mesmo que de uma vez', () => {
    const c = cenario({ A: (i) => 100 + 20 * Math.sin(i / 6), B: (i) => 50 + 8 * Math.cos(i / 9) }, [['A', 100, 100]], 50_000, 200);
    const d = definicao('CARNEIRO');
    const base = { cdi: c.cdi, precos: c.precos, inicio: c.inicio, custoOperacaoPct: 0 };
    const parametros = { ...(d.padrao as object), ativos: ['A', 'B'] };
    const e = { id: 1, definicao: d, parametros, desde: c.inicio };
    let memoria = null, ate: string | null = null;
    const novas: ReturnType<typeof rodar> = [];
    for (let i = 1; i <= 200; i += 7) {
      const r = executarEstrategias({ ...base, estrategias: [{ ...e, memoria }], operacoes: [...c.partida, ...novas], processadoAte: ate, ate: DIAS[Math.min(i + 6, 200)] });
      novas.push(...r.novas);
      memoria = JSON.parse(JSON.stringify(r.memorias.get(1)));
      ate = r.processadoAte;
    }
    const tudo = rodarEstrategias(c, [{ tipo: 'CARNEIRO', parametros }]).novas;
    expect(tudo.length).toBeGreaterThan(8);
    expect(novas).toEqual(tudo);
  });
});
