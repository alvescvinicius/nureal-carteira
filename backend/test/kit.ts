/**
 * Kit para testar estratégias sem banco e sem brapi: cotações sintéticas, carteira de partida e o motor.
 *
 *   const c = cenarioDeTeste();                                    // 2 anos de cotações de 7 ativos + CDI
 *   const r = rodarEstrategias(c, [{ tipo: 'MEDIA_MOVEL', parametros: { janela: 50 } }]);
 *   expect(r.novas[0].tipo).toBe('VENDA');
 *
 * Parâmetros que faltarem são completados com o padrão da estratégia.
 */
import { criarIndiceCdi, diasUteis, IndiceCdi, OperacaoVirtual, TabelaPrecos } from '../src/domain/laboratorio';
import { definicao, executarEstrategias, ResultadoExecucaoMultipla } from '../src/domain/estrategias';
import { ConfigFatia } from '../src/domain/fatias';

/** Pregões (seg–sex) de 2025 e 2026. */
export const DIAS = diasUteis('2025-01-01', '2026-12-31');
export const semCdi = criarIndiceCdi([], 100);

/** Tabela de preços: uma função (índice do pregão → preço) por ativo. */
export const tabela = (m: Record<string, (i: number) => number>, dias = DIAS) =>
  new TabelaPrecos(new Map(Object.entries(m).map(([t, f]) => [t, dias.map((data, i) => ({ data, preco: f(i) }))])));

/** Aporte do total e compras no primeiro dia: `[ticker, quantidade, preço]`. `caixa` fica sem investir. */
export const partida = (inicio: string, compras: [string, number, number][], caixa = 0): OperacaoVirtual[] => {
  const ops: OperacaoVirtual[] = compras.map(([t, q, p]) => ({ data: inicio, tipo: 'COMPRA', ticker: t, quantidade: q, preco: p, valor: q * p, taxas: 0, origem: 'MANUAL' }));
  const total = ops.reduce((s, o) => s + o.valor, 0) + caixa;
  return [{ data: inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: total, taxas: 0, origem: 'MANUAL' }, ...ops];
};

/** Formas de preço prontas (i = índice do pregão). */
export const formas = {
  /** Sobe até o pregão 300, cai 30% até o 360, volta a subir. */
  ciclo: (i: number) => (i <= 300 ? 100 + i * 0.2 : i <= 360 ? 160 - (i - 300) : 100 + (i - 360) * 0.5),
  alta: (inicio: number, passo: number) => (i: number) => inicio + i * passo,
  oscilando: (base: number, amplitude: number, periodo: number) => (i: number) => base * (1 + amplitude * Math.sin((2 * Math.PI * i) / periodo)),
  /** Rende como um título pós-fixado (~0,045% por pregão). */
  posFixado: (base: number) => (i: number) => base * Math.pow(1.00045, i),
};

export interface CenarioDeTeste {
  precos: TabelaPrecos;
  cdi: IndiceCdi;
  inicio: string;
  ate: string;
  partida: OperacaoVirtual[];
}

/**
 * Cenário padrão: BOVA11 em ciclo de alta, queda e recuperação; WRLD11 subindo com ondas; IVVB11 em alta firme;
 * GOLD11 de lado com ondas longas; DIVO11 e IMAB11 calmos; LFTS11 rendendo como o CDI. Começa no pregão 260 (~jan/2026)
 * com R$ 100 mil: BOVA11, WRLD11 e IVVB11 comprados e ~R$ 30 mil em caixa. CDI de 0,045% por dia.
 */
export function cenarioDeTeste(): CenarioDeTeste {
  const precos = tabela({
    BOVA11: (i) => formas.ciclo(i) * (1 + 0.01 * Math.sin(i / 3)),
    WRLD11: (i) => (80 + i * 0.08) * (1 + 0.06 * Math.sin(i / 17)),
    IVVB11: (i) => 300 + i * 0.4 + 8 * Math.sin(i / 5),
    GOLD11: formas.oscilando(15, 0.12, 120),
    DIVO11: (i) => 90 + 0.02 * i + 2 * Math.sin(i / 9),
    IMAB11: (i) => 100 * Math.pow(1.0003, i) + Math.sin(i / 7),
    LFTS11: formas.posFixado(140),
  });
  const cdi = criarIndiceCdi(DIAS.map((data) => ({ data, valor: 0.045 })), 100);
  const i0 = 260;
  const inicio = DIAS[i0];
  const ate = DIAS[DIAS.length - 2];
  const p = (t: string) => precos.em(t, inicio)!;
  return {
    precos, cdi, inicio, ate,
    partida: partida(inicio, [['BOVA11', 200, p('BOVA11')], ['WRLD11', 200, p('WRLD11')], ['IVVB11', 50, p('IVVB11')]], 100_000 - 200 * p('BOVA11') - 200 * p('WRLD11') - 50 * p('IVVB11')),
  };
}

export interface EstrategiaDeTeste {
  tipo: string;
  /** Completado com o padrão da estratégia. */
  parametros?: unknown;
  fatia?: ConfigFatia;
}

/** Roda as estratégias sobre o cenário, como o backtest faz (cada uma é o id i + 1). */
export function rodarEstrategias(
  c: CenarioDeTeste,
  estrategias: EstrategiaDeTeste[],
  ajustes: { custoOperacaoPct?: number; carenciaVendaDias?: number; valorMinimoOperacao?: number; ate?: string } = {},
): ResultadoExecucaoMultipla {
  return executarEstrategias({
    estrategias: estrategias.map((e, i) => {
      const d = definicao(e.tipo);
      return { id: i + 1, definicao: d, parametros: { ...(d.padrao as object), ...(e.parametros as object) }, memoria: null, desde: c.inicio };
    }),
    operacoes: c.partida, cdi: c.cdi, precos: c.precos, inicio: c.inicio, processadoAte: null, ate: ajustes.ate ?? c.ate,
    custoOperacaoPct: ajustes.custoOperacaoPct ?? 0, carenciaVendaDias: ajustes.carenciaVendaDias, valorMinimoOperacao: ajustes.valorMinimoOperacao,
    fatias: estrategias.flatMap((e, i) => (e.fatia ? [{ id: i + 1, desde: c.inicio, ...e.fatia }] : [])),
  });
}
