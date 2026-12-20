/**
 * Trava o comportamento do motor: roda cada estratégia com os parâmetros padrão e com cada valor sugerido de cada
 * parâmetro, sobre cotações sintéticas, e compara o resultado com o snapshot salvo.
 *
 * Mudou uma regra de propósito? Confira a diferença e aceite com `npx vitest run -u test/estrategias.snapshot.test.ts`.
 * Mudou só a organização do código? O snapshot tem de continuar igual.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ESTRATEGIAS, executarEstrategias, gerarCombinacoes } from '../src/domain/estrategias';
import { cenarioDeTeste, rodarEstrategias } from './kit';

const resumo = (ops: { data: string; tipo: string; ticker: string | null; quantidade: number; preco: number | null; valor: number; motivo?: string | null; estrategiaId?: number | null }[]) => {
  const linhas = ops.map((o) => [o.data, o.tipo, o.ticker ?? '', o.quantidade, o.preco ?? '', o.valor, o.estrategiaId ?? '', o.motivo ?? ''].join('|'));
  return { operacoes: ops.length, hash: createHash('sha1').update(linhas.join('\n')).digest('hex').slice(0, 16) };
};

describe('snapshot das estratégias', () => {
  const c = cenarioDeTeste();

  for (const d of ESTRATEGIAS) {
    it(`${d.tipo}: padrão e valores sugeridos`, () => {
      const casos: Record<string, unknown> = {};
      const variantes: [string, unknown][] = [['padrao', d.padrao]];
      for (const campo of d.campos) {
        for (const v of campo.sugestoes ?? []) variantes.push([`${campo.chave}=${v}`, { ...(d.padrao as object), [campo.chave]: v }]);
      }
      for (const [nome, parametros] of variantes) {
        if (!d.schema.safeParse(parametros).success) {
          casos[nome] = 'inválido';
          continue;
        }
        casos[nome] = resumo(rodarEstrategias(c, [{ tipo: d.tipo, parametros }]).novas);
      }
      expect(casos).toMatchSnapshot();
    });
  }

  it('combinações do otimizador', () => {
    const r = Object.fromEntries(ESTRATEGIAS.map((d) => [d.tipo, gerarCombinacoes(d, d.padrao as Record<string, unknown>, 50).length]));
    expect(r).toMatchSnapshot();
  });

  it('várias estratégias juntas, com custo, carência, valor mínimo, fatias e caixa estacionado', () => {
    const estrategias = [
      { tipo: 'APORTES', parametros: { valorMensal: 2000, diaDoMes: 5, destino: 'MAIS_ABAIXO', alocacao: [{ ticker: 'BOVA11', percentual: 50 }, { ticker: 'WRLD11', percentual: 50 }] } },
      { tipo: 'COMPRA_EM_QUEDAS', parametros: { ativos: ['WRLD11'], queda: 5, percentualDoCaixa: 20, caixaMinimo: 0 } },
      { tipo: 'VENDA_ESCALONADA', parametros: { ativos: ['BOVA11'], gatilhoInicial: 6, incremento: 3, percentualVenda: 20, reinicio: 0, recompraQueda: 5 } },
      { tipo: 'ESTACIONAR_CAIXA', parametros: { ativo: ['LFTS11'], aposta: [], janela: 63, margem: 0, reservaPct: 2, minimo: 500 } },
      { tipo: 'PARIDADE_RISCO', parametros: { ativos: ['IVVB11', 'GOLD11'], janela: 63, filtroMeses: 6, seguro: [], tolerancia: 2 }, fatia: { tipo: 'PCT' as const, valor: 30 } },
    ];
    const r = rodarEstrategias(c, estrategias, { custoOperacaoPct: 0.3, carenciaVendaDias: 30, valorMinimoOperacao: 300 });
    expect({ ...resumo(r.novas), avisos: r.avisos }).toMatchSnapshot();
  });

  it('o motor sem estratégias só aplica as operações', () => {
    const r = executarEstrategias({ estrategias: [], operacoes: c.partida, cdi: c.cdi, precos: c.precos, inicio: c.inicio, processadoAte: null, ate: c.ate, custoOperacaoPct: 0 });
    expect(r.novas).toEqual([]);
  });
});
