/**
 * Parâmetros declarados uma vez só. Cada parâmetro diz o rótulo, o valor padrão, os limites e as sugestões; daqui
 * saem a validação (zod), o objeto padrão e os campos da tela, sempre em sincronia:
 *
 *   const PARAMS = parametros({
 *     ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: ['WRLD11'] }),
 *     queda: numero({ rotulo: 'Queda a partir do topo', sufixo: '%', acimaDe: 0, max: 90, padrao: 3, sugestoes: [2, 3, 5] }),
 *   });
 *   type Params = ParamsDe<typeof PARAMS>;   // { ativos: string[]; queda: number }
 *   const minha: DefinicaoEstrategia<Params> = { tipo: 'MINHA', ..., ...PARAMS, decidir(ctx, p) { ... } };
 *
 * Parâmetro novo numa estratégia que já está salva no banco: dê `seAusente` (o valor para quem não tem o campo),
 * senão as estratégias antigas deixam de validar.
 */
import { z } from 'zod';
import { Campo } from './tipos';

export interface Parametro<T> {
  schema: z.ZodType<T>;
  padrao: T;
  campo: Omit<Campo, 'chave'>;
}

interface Comum<T> {
  rotulo: string;
  ajuda?: string;
  /** O que acontece ao aumentar / diminuir o valor. */
  efeito?: string;
  /** Valor de uma estratégia nova. */
  padrao: T;
  /** Valor quando o parâmetro não vem (estratégias salvas antes de ele existir). Sem isso, é obrigatório. */
  seAusente?: T;
}

const semVazios = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const comAusente = <T>(s: z.ZodType<T>, seAusente: T | undefined): z.ZodType<T> => (seAusente === undefined ? s : (s as any).default(seAusente));

/* ---------- Esquemas comuns ---------- */

export const ticker = z.string().trim().min(1).transform((s) => s.toUpperCase());
/** Ativos e pesos: soma até 100% (o resto fica em caixa), sem ativo repetido. */
export const ALOCACAO = z
  .array(z.object({ ticker, percentual: z.number().gt(0).max(100) }))
  .min(1)
  .refine((l) => l.reduce((s, a) => s + a.percentual, 0) <= 100.0001, 'A soma das alocações não pode passar de 100%. O que faltar fica em caixa.')
  .refine((l) => new Set(l.map((a) => a.ticker)).size === l.length, 'Ativo repetido na alocação.');
/** Ao menos um ativo, sem repetir. */
export const ATIVOS = z.array(ticker).min(1).refine((l) => new Set(l).size === l.length, 'Ativo repetido.');
/** Lista de ativos em que vazia quer dizer "todos os ativos que estiverem na carteira". */
export const ATIVOS_OU_TODOS = z.array(ticker).refine((l) => new Set(l).size === l.length, 'Ativo repetido.');
export const AJUDA_TODOS = 'Vazio = todos os ativos que estiverem na carteira.';

/* ---------- Tipos de parâmetro ---------- */

export interface OpcoesNumero extends Comum<number> {
  sufixo?: string;
  inteiro?: boolean;
  /** Mínimo aceito (inclusive). */
  min?: number;
  /** Tem de ser maior que isto (exclusive): `acimaDe: 0` = positivo. */
  acimaDe?: number;
  max?: number;
  /** Valores que o "testar valores" e o otimizador experimentam. */
  sugestoes?: number[];
  /** false = fora do otimizador e do combinador (ex.: R$ que trazem dinheiro novo; ajustes finos). */
  otimizar?: false;
  /** Quanto cada toque no − / + muda. */
  passo?: number;
}

export function numero(o: OpcoesNumero): Parametro<number> {
  let s = z.number();
  if (o.inteiro) s = s.int();
  if (o.acimaDe !== undefined) s = s.gt(o.acimaDe);
  if (o.min !== undefined) s = s.min(o.min);
  if (o.max !== undefined) s = s.max(o.max);
  return {
    schema: comAusente(s, o.seAusente),
    padrao: o.padrao,
    campo: semVazios({
      rotulo: o.rotulo, tipo: 'numero' as const, sufixo: o.sufixo, ajuda: o.ajuda, efeito: o.efeito, sugestoes: o.sugestoes,
      otimizar: o.otimizar, passo: o.passo, minimo: o.min, maximo: o.max, inteiro: o.inteiro || undefined, acimaDe: o.acimaDe,
    }),
  };
}

/** Escolha entre valores fixos: `opcoes: { SIM: 'Sim', NAO: 'Não' }` (a ordem é a da tela). */
export function opcao<const T extends string>(o: Comum<NoInfer<T>> & { opcoes: Record<T, string> }): Parametro<T> {
  const valores = Object.keys(o.opcoes) as [T, ...T[]];
  return {
    schema: comAusente(z.enum(valores) as unknown as z.ZodType<T>, o.seAusente),
    padrao: o.padrao,
    campo: semVazios({ rotulo: o.rotulo, tipo: 'opcao' as const, ajuda: o.ajuda, efeito: o.efeito, opcoes: valores.map((valor) => ({ valor, rotulo: o.opcoes[valor] })) }),
  };
}

/** Lista de ativos. Por padrão vazia = todos os da carteira; passe `schema` para outras regras (ex.: `ATIVOS`). */
export function listaDeAtivos(o: Comum<string[]> & { schema?: z.ZodType<string[]> }): Parametro<string[]> {
  return {
    schema: comAusente(o.schema ?? ATIVOS_OU_TODOS, o.seAusente),
    padrao: o.padrao,
    campo: semVazios({ rotulo: o.rotulo, tipo: 'ativos' as const, ajuda: o.ajuda, efeito: o.efeito }),
  };
}

export type ItemAlocacao = { ticker: string; percentual: number };

/** Ativos com % do patrimônio (por padrão `ALOCACAO`: ao menos um, soma até 100%). */
export function alocacao(o: Comum<ItemAlocacao[]> & { schema?: z.ZodType<ItemAlocacao[]> }): Parametro<ItemAlocacao[]> {
  return {
    schema: comAusente(o.schema ?? ALOCACAO, o.seAusente),
    padrao: o.padrao,
    campo: semVazios({ rotulo: o.rotulo, tipo: 'alocacao' as const, ajuda: o.ajuda, efeito: o.efeito }),
  };
}

/** Data AAAA-MM-DD ('' = sem data). */
export function data(o: Comum<string>): Parametro<string> {
  return {
    schema: comAusente(z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Data no formato AAAA-MM-DD'), o.seAusente),
    padrao: o.padrao,
    campo: semVazios({ rotulo: o.rotulo, tipo: 'data' as const, ajuda: o.ajuda, efeito: o.efeito }),
  };
}

/* ---------- Juntando ---------- */

export type ValoresDe<D> = { [K in keyof D]: D[K] extends Parametro<infer T> ? T : never };
/** Tipo dos parâmetros de uma estratégia: `ParamsDe<typeof PARAMS>`. */
export type ParamsDe<X> = X extends { padrao: infer P } ? P : never;

/**
 * Junta os parâmetros (na ordem em que aparecem na tela) em `{ schema, padrao, campos }`. `regras` valida combinações
 * (ex.: a média curta menor que a longa).
 */
export function parametros<const D extends Record<string, Parametro<any>>>( // eslint-disable-line @typescript-eslint/no-explicit-any
  defs: D,
  regras?: (s: z.ZodType<ValoresDe<D>>) => z.ZodType<ValoresDe<D>>,
): { schema: z.ZodType<ValoresDe<D>>; padrao: ValoresDe<D>; campos: Campo[] } {
  const lista = Object.entries(defs);
  const objeto = z.object(Object.fromEntries(lista.map(([k, p]) => [k, p.schema]))) as unknown as z.ZodType<ValoresDe<D>>;
  return {
    schema: regras ? regras(objeto) : objeto,
    padrao: Object.fromEntries(lista.map(([k, p]) => [k, p.padrao])) as ValoresDe<D>,
    campos: lista.map(([chave, p]) => ({ chave, ...p.campo })),
  };
}

/* ---------- Comuns aos alocadores mensais ---------- */

/** Onde fica o dinheiro fora do risco: vazio = caixa do cenário; ou um ETF de renda fixa. */
export const seguro = () =>
  listaDeAtivos({
    rotulo: 'Fora do risco, onde ficar', padrao: [], seAusente: [],
    ajuda: 'Vazio = no caixa do cenário, rendendo o % do CDI. Ou um ETF de renda fixa (LFTS11, Tesouro Selic; IMAB11, IPCA+).',
    schema: ATIVOS_OU_TODOS.refine((l) => l.length <= 1, 'No máximo um ativo seguro.'),
  });

/** Só mexe no que se afastou mais que isto do alvo. */
export const tolerancia = () =>
  numero({
    rotulo: 'Só ajusta o que se afastar mais de', sufixo: 'p.p. do capital', min: 0, max: 20, padrao: 2, seAusente: 2,
    efeito: 'Maior = menos operações pequenas (menos custo), a carteira fica um pouco mais longe do alvo.', sugestoes: [1, 2, 5],
  });
