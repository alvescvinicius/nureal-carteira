/**
 * Confere cada estratégia do catálogo: o que a tela mostra, o que a validação aceita e o que o otimizador varia
 * precisam bater. Uma estratégia nova passa por aqui sem precisar de teste próprio.
 */
import { describe, expect, it } from 'vitest';
import { camposOtimizaveis, ESTRATEGIAS, gerarCombinacoes, TIPOS_OTIMIZAVEIS } from '../src/domain/estrategias';

describe('definições das estratégias', () => {
  it('tipos únicos', () => {
    expect(new Set(ESTRATEGIAS.map((d) => d.tipo)).size).toBe(ESTRATEGIAS.length);
  });

  for (const d of ESTRATEGIAS) {
    describe(d.tipo, () => {
      const padrao = d.padrao as Record<string, unknown>;

      it('o padrão é válido e cada parâmetro tem um campo na tela', () => {
        expect(d.schema.safeParse(d.padrao).success).toBe(true);
        expect(d.campos.map((c) => c.chave)).toEqual(Object.keys(padrao));
      });

      it('os valores sugeridos ficam dentro dos limites', () => {
        for (const c of d.campos) {
          for (const v of c.sugestoes ?? []) {
            if (c.minimo !== undefined) expect(v, `${c.chave}=${v}`).toBeGreaterThanOrEqual(c.minimo);
            if (c.maximo !== undefined) expect(v, `${c.chave}=${v}`).toBeLessThanOrEqual(c.maximo);
          }
        }
      });

      it('limites da tela iguais aos da validação', () => {
        for (const c of d.campos.filter((x) => x.tipo === 'numero')) {
          if (c.minimo !== undefined) expect(d.schema.safeParse({ ...padrao, [c.chave]: c.minimo - 1 }).success, `${c.chave} abaixo do mínimo`).toBe(false);
          if (c.maximo !== undefined) expect(d.schema.safeParse({ ...padrao, [c.chave]: c.maximo + 1 }).success, `${c.chave} acima do máximo`).toBe(false);
        }
      });

      it('a explicação sai com o padrão', () => {
        const e = d.explicar(d.schema.parse(d.padrao));
        expect(e.regras.length).toBeGreaterThan(0);
      });

      if (d.vendeForaDaLista) it('vende fora da lista: tem lista de ativos', () => expect(Array.isArray(padrao.ativos)).toBe(true));

      if (d.otimizacao) {
        it('otimizável: tem parâmetros para variar e gera combinações válidas', () => {
          expect(camposOtimizaveis(d).length).toBeGreaterThan(0);
          const k = gerarCombinacoes(d, padrao, 50);
          expect(k.length).toBeGreaterThan(1);
          for (const x of k) expect(d.schema.safeParse(x.parametros).success).toBe(true);
        });
      }
    });
  }

  it('o otimizador não varia parâmetros que trazem dinheiro novo', () => {
    const variados = ESTRATEGIAS.flatMap((d) => camposOtimizaveis(d).map((c) => c.chave));
    for (const k of ['aportePorCompra', 'valorMensal', 'extraValor', 'valorEntrada']) expect(variados).not.toContain(k);
    expect(TIPOS_OTIMIZAVEIS).not.toContain('APORTES');
  });
});
