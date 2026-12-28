import { describe, expect, it } from 'vitest';
import { diaCurto, explicarCausa, resumoExecucao, totaisDoDia } from './ordens-dia';
import type { SinalEstrategia, SituacaoCenarioOrdens } from './sinais';

const s = (o: Partial<SinalEstrategia>): SinalEstrategia => ({ cenarioId: 1, estrategiaId: 2, cenario: 'C', estrategia: 'E1', tipo: 'COMPRA', ticker: 'X', quantidade: 1, valor: null, motivo: '', valorEstimado: 100, ...o });
const c = (o: Partial<SituacaoCenarioOrdens>): SituacaoCenarioOrdens => ({ id: 1, nome: 'C', enviaOrdens: true, estrategias: 1, processadoAte: '2026-12-23', dataInicio: '2026-12-01', situacao: 'em_dia', ordensGeradas: 0, ...o });

describe('ordens do dia', () => {
  it('ignorada sai da soma e conta como decidida', () => {
    const t = totaisDoDia([s({}), s({ decisao: 'IGNORADA' }), s({ tipo: 'VENDA', valorEstimado: 50, decisao: 'ACATADA' })]);
    expect(t).toMatchObject({ compras: 100, vendas: 50, nCompras: 1, nVendas: 1, semDecisao: 1, lucroVendas: null });
  });
  it('data curta', () => expect(diaCurto('2026-12-28')).toBe('seg, 28/12'));
  it('diz se as regras rodaram', () => {
    expect(resumoExecucao([c({}), c({ enviaOrdens: false, situacao: 'atrasado' })], '2026-12-23')).toEqual({ ok: true, texto: '1 cenário em dia, fechamento de qua, 23/12' });
    expect(resumoExecucao([c({}), c({ situacao: 'atrasado' })], '2026-12-23').ok).toBe(false);
    expect(resumoExecucao([], '2026-12-23').ok).toBe(false);
  });
  it('explica a ordem fora da fila', () => {
    expect(explicarCausa({ ...s({ quantidadeAtual: 0 }), previa: false, causa: 'posicao_insuficiente' })).toMatch(/não tem este ativo/);
  });
});
