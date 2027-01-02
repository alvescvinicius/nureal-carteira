import { describe, expect, it } from 'vitest';
import { ajustarUmAUm, Campo, definicao, Dimensao, faixaDoCampo, valoresDoCampo, vizinhosDosParametros } from '../src/domain/estrategias';

const janela: Campo = { chave: 'janela', rotulo: 'Janela', tipo: 'numero', inteiro: true, minimo: 10, maximo: 400, sugestoes: [50, 100, 200] };
const queda: Campo = { chave: 'queda', rotulo: 'Queda', tipo: 'numero', acimaDe: 0, maximo: 90, sugestoes: [2, 3, 5, 8] };

type P = { janela: number; queda: number };
const dim = (c: Campo): Dimensao<P> => ({ rotulo: c.rotulo, campo: c, valor: (x) => x[c.chave as keyof P], com: (x, v) => ({ ...x, [c.chave]: v }) });

describe('ajuste um a um', () => {
  it('varre a faixa toda, com mais pontos nos valores pequenos', () => {
    const v = valoresDoCampo(janela);
    expect(v[0]).toBe(10);
    expect(v.at(-1)).toBe(400);
    expect(v.every(Number.isInteger)).toBe(true);
    expect(v).toEqual(expect.arrayContaining([50, 100, 200]));
    const q = valoresDoCampo(queda);
    expect(q[0]).toBeGreaterThan(0);
    expect(q.at(-1)).toBe(90);
    expect(q.filter((x) => x < 10).length).toBeGreaterThan(4);
    expect(faixaDoCampo({ chave: 'x', rotulo: 'x', tipo: 'numero' })).toBeNull();
  });

  it('acha o melhor ponto de cada parâmetro, um por vez', async () => {
    let chamadas = 0;
    const nota = async (x: P) => (chamadas++, -((x.janela - 137) ** 2) / 1000 - (x.queda - 6.3) ** 2);
    const r = await ajustarUmAUm({ inicial: { janela: 200, queda: 3 }, dimensoes: [dim(janela), dim(queda)], nota });
    expect(Math.abs(r.melhor.janela - 137)).toBeLessThanOrEqual(3);
    expect(Math.abs(r.melhor.queda - 6.3)).toBeLessThan(0.3);
    expect(r.interrompida).toBe(false);
    expect(chamadas).toBeLessThan(200);
  });

  it('não troca o valor atual por um empate e respeita combinações inválidas', async () => {
    const r = await ajustarUmAUm({
      inicial: { janela: 100, queda: 5 }, dimensoes: [dim(janela), dim(queda)],
      nota: async () => 1,
    });
    expect(r.melhor).toEqual({ janela: 100, queda: 5 });
    const so = await ajustarUmAUm({
      inicial: { janela: 100, queda: 5 }, dimensoes: [{ ...dim(janela), com: (x, v) => (v > 120 ? null : { ...x, janela: v }) }],
      nota: async (x) => x.janela,
    });
    expect(so.melhor.janela).toBeLessThanOrEqual(120);
    expect(so.melhor.janela).toBeGreaterThan(110);
  });

  it('para no limite de tempo', async () => {
    let n = 0;
    const r = await ajustarUmAUm({ inicial: { janela: 100, queda: 5 }, dimensoes: [dim(janela), dim(queda)], nota: async () => n++, parar: () => n > 5 });
    expect(r.interrompida).toBe(true);
  });

  it('todo parâmetro otimizável de toda estratégia tem faixa para varrer', () => {
    for (const tipo of ['MEDIA_MOVEL', 'SEGUIR_TENDENCIA', 'VENDA_ESCALONADA', 'TENDENCIA_MESES', 'FORCA_MOVIMENTO']) {
      for (const c of definicao(tipo).campos.filter((x) => x.tipo === 'numero' && (x.sugestoes?.length ?? 0) > 1)) {
        expect(faixaDoCampo(c), `${tipo}.${c.chave}`).not.toBeNull();
        expect(valoresDoCampo(c).length, `${tipo}.${c.chave}`).toBeGreaterThan(5);
      }
    }
  });

  it('vizinhos: um parâmetro por vez, um passo acima e abaixo, todos válidos', () => {
    const d = definicao('CARNEIRO');
    const base = d.schema.parse(d.padrao) as Record<string, unknown>;
    const viz = vizinhosDosParametros(d, base);
    expect(viz.length).toBeGreaterThan(2);
    for (const v of viz) {
      expect(d.schema.safeParse(v).success).toBe(true);
      expect(Object.keys(base).filter((k) => JSON.stringify(v[k]) !== JSON.stringify(base[k]))).toHaveLength(1);
    }
  });
});
