/**
 * Ponte entre o Laboratório e a carteira real: quais cenários mandam ordens e quais regras (estratégias) estão
 * valendo neles. Funções puras, testadas em test/ordens.test.ts.
 */
import type { ConfigFatia } from './fatias';
import { round2, roundQ } from './util';

export const MINIMO_OPERACAO_PADRAO = 100;
export const minimoOperacional = (configurado = 0) => Math.max(MINIMO_OPERACAO_PADRAO, configurado);

export type Bloqueio = 'sem_cotacao' | 'posicao_insuficiente' | 'abaixo_do_minimo' | 'cota_residual';

/**
 * Cota residual (0 = sem): quantas cotas de cada ativo o cenário nunca vende pelas estratégias. Devolve quanto dá para
 * vender de `pedida`. Vale igual na decisão, na execução, no backtest e no sinal para a carteira real.
 */
export const quantidadeVendavel = (pedida: number, emCarteira: number, residual = 0): number =>
  residual > 0 ? roundQ(Math.max(0, Math.min(pedida, emCarteira - residual))) : pedida;

/** Por que a ordem não serve para a carteira real (null = serve). O sinal não pode liquidar uma posição virtual como se fosse a real. */
export function bloqueioDaOrdem(tipo: 'COMPRA' | 'VENDA' | 'APORTE', quantidade: number, preco: number | null, quantidadeAtual: number, minimo: number, residual = 0): Bloqueio | null {
  if (tipo === 'APORTE') return null;
  if (preco === null || !(preco > 0)) return 'sem_cotacao';
  if (tipo === 'VENDA' && quantidade > quantidadeAtual + 1e-6) return 'posicao_insuficiente';
  if (tipo === 'VENDA' && quantidadeVendavel(quantidade, quantidadeAtual, residual) < quantidade - 1e-6) return 'cota_residual';
  const zeraPosicao = tipo === 'VENDA' && Math.abs(quantidade - quantidadeAtual) < 1e-6;
  return quantidade > 0 && (round2(quantidade * preco) >= minimo || zeraPosicao) ? null : 'abaixo_do_minimo';
}
export const ordemTemValor = (...a: Parameters<typeof bloqueioDaOrdem>): boolean => bloqueioDaOrdem(...a) === null;

/** Venda indicativa com custo médio real e tributo isolado, sem compensações ou isenções. */
export function estimarVenda(quantidade: number, preco: number, precoMedio: number, taxas: number, aliquota: number) {
  const bruto = round2(quantidade * preco);
  const custo = round2(quantidade * precoMedio);
  const lucro = round2(bruto - custo - taxas);
  const ir = round2(Math.max(0, lucro) * aliquota);
  const lucroLiquido = round2(lucro - ir);
  return { custo, lucro, ir, lucroLiquido, liquido: round2(bruto - taxas - ir), rentabilidade: custo > 0 ? lucro / custo : null, rentabilidadeLiquida: custo > 0 ? lucroLiquido / custo : null, aliquota };
}

export interface EstrategiaDaRegra {
  id: number;
  estrategiaId: number;
  nome: string;
  tipo: string;
  parametros: unknown;
  desde: string;
  ativa: boolean;
  pausadaPelaEstrategia: boolean;
  fatia: ConfigFatia | null;
}
export interface CenarioDaRegra {
  id: number;
  nome: string;
  arquivada: boolean;
  promovido: boolean;
  estrategias: EstrategiaDaRegra[];
}

export type StatusRegra = 'active' | 'paused_by_user' | 'paused_by_strategy';

/** Mesmo formato de StrategyRule no frontend (core/contratos.ts). */
export interface RegraAtiva {
  id: number;
  strategyId: number;
  name: string;
  kind: string;
  params: Record<string, unknown>;
  scenarioId: number;
  scenarioName: string;
  status: StatusRegra;
  since: string;
  slice: { type: 'pct' | 'brl'; value: number } | null;
  promoted: boolean;
}

/** Só cenários promovidos e não arquivados mandam ordens para a carteira real. */
export const geraOrdens = (c: Pick<CenarioDaRegra, 'promovido' | 'arquivada'>) => c.promovido && !c.arquivada;

export function statusDaRegra(e: Pick<EstrategiaDaRegra, 'ativa' | 'pausadaPelaEstrategia'>): StatusRegra {
  if (e.ativa) return 'active';
  return e.pausadaPelaEstrategia ? 'paused_by_strategy' : 'paused_by_user';
}

/**
 * Regras dos cenários promovidos: as ativas primeiro, depois as pausadas pela própria estratégia
 * (voltam sozinhas quando ela é reativada). As desligadas à mão no cenário ficam fora.
 */
export function regrasAtivas(cenarios: CenarioDaRegra[], codigo: (estrategiaId: number) => string): RegraAtiva[] {
  const ordem: Record<StatusRegra, number> = { active: 0, paused_by_strategy: 1, paused_by_user: 2 };
  return cenarios
    .filter(geraOrdens)
    .flatMap((c) =>
      c.estrategias
        .map((e) => ({ c, e, status: statusDaRegra(e) }))
        .filter((x) => x.status !== 'paused_by_user')
        .map(({ c, e, status }): RegraAtiva => ({
          id: e.id,
          strategyId: e.estrategiaId,
          name: `${codigo(e.estrategiaId)} ${e.nome}`,
          kind: e.tipo,
          params: (e.parametros ?? {}) as Record<string, unknown>,
          scenarioId: c.id,
          scenarioName: c.nome,
          status,
          since: e.desde,
          slice: e.fatia ? { type: e.fatia.tipo === 'PCT' ? 'pct' : 'brl', value: e.fatia.valor } : null,
          promoted: true,
        })),
    )
    .sort((a, b) => ordem[a.status] - ordem[b.status] || a.scenarioName.localeCompare(b.scenarioName) || a.name.localeCompare(b.name));
}

export interface OrdemPendente {
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  ticker: string;
  quantidade: number;
  valor?: number;
  motivo: string;
}
export interface CenarioComPendentes {
  promovido: boolean;
  arquivada: boolean;
  processadoAte: string | null;
  estrategias: { id: number; ativa: boolean; memoria: { pendentes?: OrdemPendente[] } | null }[];
}

/**
 * Ordens confirmadas (estão na fila de Ordens agora) que deixam de valer quando as estratégias `ids`
 * (ou todas, sem `ids`) param de decidir. Só contam cenários promovidos e já processados até o último pregão
 * fechado: antes disso as pendentes são antigas e nem aparecem na fila.
 */
export function ordensQueCaem(cv: CenarioComPendentes, ultimoPregao: string, ids?: number[]): { estrategiaId: number; ordem: OrdemPendente }[] {
  if (!geraOrdens(cv) || !cv.processadoAte || cv.processadoAte < ultimoPregao) return [];
  return cv.estrategias
    .filter((e) => e.ativa && (!ids || ids.includes(e.id)))
    .flatMap((e) => (e.memoria?.pendentes ?? []).map((ordem) => ({ estrategiaId: e.id, ordem })));
}
