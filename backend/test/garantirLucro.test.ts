import { describe, expect, it } from 'vitest';
import { OperacaoVirtual } from '../src/domain/laboratorio';
import { definicao, executarEstrategias } from '../src/domain/estrategias';
import { CenarioDeTeste, DIAS, partida, rodarEstrategias, semCdi, tabela } from './kit';

const cenario = (precos: Record<string, (i: number) => number>, compras: [string, number, number][], caixa = 0, dias = 10): CenarioDeTeste => ({
  precos: tabela(precos), cdi: semCdi, inicio: DIAS[0], ate: DIAS[dias], partida: partida(DIAS[0], compras, caixa),
});
const rodar = (c: CenarioDeTeste, parametros: object, ajustes = {}) => rodarEstrategias(c, [{ tipo: 'GARANTIR_LUCRO', parametros }], ajustes).novas;
const degrau = (antes: number, depois: number, dia = 3) => (i: number) => (i < dia ? antes : depois);

describe('Garantir o lucro da carteira', () => {
  it('vende o valor do lucro quando ele chega a x% do PL e não repete sem lucro novo', () => {
    const v = rodar(cenario({ A: degrau(10, 12) }, [['A', 1000, 10]]), { lucro: 20 });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ tipo: 'VENDA', ticker: 'A', data: DIAS[4], quantidade: 166 }); // 2.000 / 12
  });

  it('o caixa entra no PL: o mesmo lucro pesa menos', () => {
    const c = cenario({ A: degrau(10, 12) }, [['A', 1000, 10]], 10_000);
    expect(rodar(c, { lucro: 11 })).toHaveLength(0);
    expect(rodar(c, { lucro: 10 })).toHaveLength(1);
  });

  it('recomeça a contagem: só vende de novo com mais x%', () => {
    const sobe = (ultimo: number) => (i: number) => (i < 3 ? 10 : i < 6 ? 12 : ultimo);
    expect(rodar(cenario({ A: sobe(13) }, [['A', 1000, 10]]), { lucro: 20 })).toHaveLength(1);
    expect(rodar(cenario({ A: sobe(15) }, [['A', 1000, 10]]), { lucro: 20 })).toHaveLength(2);
  });

  it('desconta os prejuízos e vende só de quem ganha, na proporção do ganho', () => {
    const c = cenario({ A: degrau(10, 14), B: degrau(10, 12), C: degrau(10, 9) }, [['A', 1000, 10], ['B', 1000, 10], ['C', 1000, 10]]);
    const v = rodar(c, { lucro: 10 }); // lucro 4000 + 2000 − 1000 = 5000 (16,7%)
    expect(v.map((o) => [o.ticker, o.quantidade])).toEqual([['A', 238], ['B', 138]]);
    expect(rodar(c, { lucro: 17 })).toHaveLength(0);
  });

  it('vende só a parte pedida do lucro', () => {
    expect(rodar(cenario({ A: degrau(10, 12) }, [['A', 1000, 10]]), { lucro: 20, parte: 50 })[0].quantidade).toBe(83);
  });

  it('conta desde o preço médio ou desde o início', () => {
    const c = cenario({ A: () => 12 }, [['A', 1000, 10]]);
    expect(rodar(c, { lucro: 10 })).toHaveLength(1);
    expect(rodar(c, { lucro: 10, desde: 'INICIO' })).toHaveLength(0);
  });

  it('dinheiro novo e compras não contam como lucro', () => {
    const c = cenario({ A: degrau(10, 11) }, [['A', 1000, 10]]);
    const novo: OperacaoVirtual[] = [
      { data: DIAS[5], tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: 11_000, taxas: 0, origem: 'MANUAL' },
      { data: DIAS[5], tipo: 'COMPRA', ticker: 'A', quantidade: 1000, preco: 11, valor: 11_000, taxas: 0, origem: 'MANUAL' },
    ];
    expect(rodar({ ...c, partida: [...c.partida, ...novo] }, { lucro: 10.5 })).toHaveLength(0);
  });

  it('desdobramento não vira lucro nem prejuízo', () => {
    const c = cenario({ A: (i) => (i < 4 ? 100 : i < 8 ? 10 : 11.5) }, [['A', 100, 100]], 0, 12);
    const v = rodar(c, { lucro: 14 }).filter((o) => o.motivo?.startsWith('Lucro'));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ data: DIAS[9], quantidade: 130 }); // 1.500 / 11,5
  });

  it('abaixo do valor mínimo espera, sem perder a contagem', () => {
    const c = cenario({ A: (i) => (i < 3 ? 10 : i < 6 ? 12 : 14) }, [['A', 100, 10]]);
    const v = rodar(c, { lucro: 10 }, { valorMinimoOperacao: 300 });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ data: DIAS[7], quantidade: 28 });
  });

  it('processar em partes dá o mesmo que de uma vez', () => {
    const c = cenario({ A: (i) => 10 + i * 0.3, B: (i) => 20 - i * 0.05 }, [['A', 1000, 10], ['B', 200, 20]], 1000, 80);
    const d = definicao('GARANTIR_LUCRO');
    const base = { cdi: c.cdi, precos: c.precos, inicio: c.inicio, custoOperacaoPct: 0 };
    const e = { id: 1, definicao: d, parametros: d.padrao, desde: c.inicio };
    const p1 = executarEstrategias({ ...base, estrategias: [{ ...e, memoria: null }], operacoes: c.partida, processadoAte: null, ate: DIAS[33] });
    const memoria = JSON.parse(JSON.stringify(p1.memorias.get(1)));
    const p2 = executarEstrategias({ ...base, estrategias: [{ ...e, memoria }], operacoes: [...c.partida, ...p1.novas], processadoAte: p1.processadoAte, ate: c.ate });
    const tudo = rodar(c, {});
    expect(tudo.length).toBeGreaterThan(2);
    expect([...p1.novas, ...p2.novas]).toEqual(tudo);
  });
});
