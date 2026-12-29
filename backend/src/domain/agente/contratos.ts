/** O plano de uma pesquisa e o candidato que ela testa. Tudo o que chega da tela ou do modelo passa por aqui. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { FATIA } from '../backtest';
import { definicao, ESTRATEGIAS } from '../estrategias';
import { validarFatias } from '../fatias';
import { MINIMO_OPERACAO_PADRAO } from '../ordens';

export const VERSAO_MOTOR = '1';

const erro = (msg: string) => Object.assign(new Error(msg), { status: 400 });
export const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().startsWith(d), 'data inválida');
export const ticker = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,12}$/, 'código de ativo inválido');

/** Tipos que trazem dinheiro novo ficam de fora: a comparação exige o mesmo capital. */
export const TIPOS_PESQUISAVEIS = ESTRATEGIAS.map((e) => e.tipo).filter((t) => t !== 'APORTES');

export const PARTIDA = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('CAPITAL'), capital: z.number().min(1000).max(1e9) }),
  z.strictObject({
    tipo: z.literal('ALOCACAO'), capital: z.number().min(1000).max(1e9),
    alocacao: z.array(z.strictObject({ ticker, percentual: z.number().positive().max(100) })).min(1).max(12),
  }),
  z.strictObject({ tipo: z.literal('CENARIO'), cenarioId: z.number().int().positive() }),
  z.strictObject({ tipo: z.literal('REAL') }),
]);
export type Partida = z.output<typeof PARTIDA>;

export const POLITICAS = z.strictObject({
  valorMinimoOperacao: z.number().min(MINIMO_OPERACAO_PADRAO).max(1_000_000).default(MINIMO_OPERACAO_PADRAO),
  /** Cotas de cada ativo que nunca são vendidas. Com ela, regras de saída total deixam essas cotas. */
  cotaResidual: z.number().int().min(0).max(1_000_000).default(0),
  carenciaVendaDias: z.number().int().min(0).max(365).default(0),
  custoOperacaoPct: z.number().min(0).max(10).default(0.1),
  caixaPctCdi: z.number().min(0).max(300).default(100),
});
export type Politicas = z.output<typeof POLITICAS>;

/** O que um candidato precisa cumprir. Fica fixo antes de testar qualquer coisa. */
export const CRITERIOS = z.strictObject({
  drawdownMaximoPct: z.number().min(1).max(100).default(20),
  superarManter: z.boolean().default(true),
  superarCdi: z.boolean().default(true),
  /** Menos operações que isto em treino e validação somados é amostra pequena demais. */
  minimoOperacoes: z.number().int().min(0).max(1000).default(6),
  /** Compras e vendas por ano, em vezes o patrimônio (null = sem limite). */
  giroMaximoAnual: z.number().positive().max(100).nullable().default(null),
  pesoMaximoAtivoPct: z.number().min(1).max(100).nullable().default(null),
});
export type Criterios = z.output<typeof CRITERIOS>;

export const PLANO_PEDIDO = z.strictObject({
  universo: z.array(ticker).min(1).max(12).transform((l) => [...new Set(l)]),
  partida: PARTIDA,
  inicio: data,
  fim: data.optional(),
  /** Tipos de estratégia permitidos; vazio = todos os do catálogo, menos aportes. */
  tipos: z.array(z.enum(TIPOS_PESQUISAVEIS as [string, ...string[]])).max(40).default([]),
  politicas: POLITICAS.prefault({}),
  criterios: CRITERIOS.prefault({}),
});
export type PlanoPedido = z.output<typeof PLANO_PEDIDO>;

export const JANELAS = ['TREINO', 'VALIDACAO', 'TESTE'] as const;
export type NomeJanela = (typeof JANELAS)[number];
export interface Janela { inicio: string; fim: string; pregoes: number }

/** O plano como será executado: datas de verdade em cada janela e os limites valendo. */
export interface Plano extends Omit<PlanoPedido, 'fim'> {
  fim: string;
  janelas: Record<NomeJanela, Janela>;
  limites: { custoUsd: number; chamadas: number; simulacoes: number; experimentos: number; minutos: number };
}

/* ---------- Candidato ---------- */

export const CANDIDATO = z.strictObject({
  nome: z.string().trim().min(3).max(120),
  hipotese: z.string().trim().min(10).max(1000).describe('o que se espera e por quê, antes de ver o resultado'),
  estrategias: z.array(z.strictObject({
    tipo: z.string().describe('tipo do catálogo'),
    parametros: z.record(z.string(), z.unknown()).describe('parâmetros completos, como em consultar_catalogo'),
    fatia: FATIA.nullable().default(null).describe('parte do patrimônio só desta estratégia; null divide o caixa livre'),
  })).min(1).max(6).describe('na ordem de prioridade para usar o caixa'),
});
export interface Candidato {
  nome: string;
  hipotese: string;
  estrategias: { tipo: string; parametros: Record<string, unknown>; fatia: { tipo: 'PCT' | 'VALOR'; valor: number } | null }[];
}

/** Valida o candidato contra o catálogo e o que o plano autoriza. Devolve com os parâmetros completos. */
export function validarCandidato(bruto: unknown, plano: Pick<Plano, 'universo' | 'tipos'>): Candidato {
  const c = CANDIDATO.parse(bruto);
  const permitidos = plano.tipos.length ? plano.tipos : TIPOS_PESQUISAVEIS;
  const estrategias = c.estrategias.map((e) => {
    if (!permitidos.includes(e.tipo)) throw erro(`Tipo ${e.tipo} fora do plano. Permitidos: ${permitidos.join(', ')}.`);
    const d = definicao(e.tipo);
    const conhecidos = new Set(d.campos.map((x) => x.chave));
    const estranhos = Object.keys(e.parametros).filter((k) => !conhecidos.has(k));
    if (estranhos.length) throw erro(`${e.tipo}: parâmetros desconhecidos: ${estranhos.join(', ')}. Use: ${[...conhecidos].join(', ')}.`);
    const r = d.schema.safeParse(e.parametros);
    if (!r.success) throw erro(`${e.tipo}: ${r.error.issues.map((i) => `${i.path.join('.') || 'parâmetros'}: ${i.message}`).join('; ')}`);
    const fora = d.tickers(r.data).filter((t) => !plano.universo.includes(t));
    if (fora.length) throw erro(`${e.tipo}: ativos fora do universo do plano: ${fora.join(', ')}.`);
    return { tipo: e.tipo, parametros: r.data as Record<string, unknown>, fatia: e.fatia };
  });
  const f = validarFatias(estrategias.map((e) => e.fatia));
  if (f) throw erro(f);
  return { nome: c.nome, hipotese: c.hipotese, estrategias };
}

/* ---------- Assinaturas ---------- */

/** JSON com as chaves em ordem: o mesmo conteúdo dá sempre o mesmo texto. */
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.entries(v as object).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonico(x)}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
export const impressao = (v: unknown): string => createHash('sha256').update(canonico(v)).digest('hex');

/** Mesmo motor, dados, políticas e regras = mesmo experimento (nome e hipótese não contam). */
export const assinaturaCandidato = (c: Candidato, plano: Plano, hashDados: string): string =>
  impressao({ motor: VERSAO_MOTOR, dados: hashDados, politicas: plano.politicas, janelas: plano.janelas, estrategias: c.estrategias });
