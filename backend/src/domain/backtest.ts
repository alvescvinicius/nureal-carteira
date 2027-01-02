/**
 * Configuração de uma simulação (backtest, otimizador e combinador): o formato, os valores padrão e os limites das
 * buscas, num lugar só. A rota valida com `CONFIG_BACKTEST`, o serviço completa com `ajustesDaSimulacao` e a tela
 * usa o mesmo formato.
 */
import { z } from 'zod';
import { minimoOperacional, MINIMO_OPERACAO_PADRAO } from './ordens';

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const tickerB3 = z.string().trim().toUpperCase().min(2).max(20);

/** Fatia do patrimônio de uma estratégia: % do patrimônio ou valor fixo em R$. */
export const FATIA = z.object({ tipo: z.enum(['PCT', 'VALOR']), valor: z.number().positive() }).refine((f) => f.tipo !== 'PCT' || f.valor <= 100, {
  message: 'a fatia em % vai até 100', path: ['valor'],
});

/** Janela até o último pregão; 'data' usa `inicio`. */
export const PERIODOS = ['1m', '3m', '6m', 'ano', '1a', '2a', '3a', '5a', 'data'] as const;
/**
 * De onde a simulação parte: a carteira real na data, as posições atuais de um cenário, só capital em caixa ou uma
 * carteira montada (% por ativo).
 */
export const PARTIDAS = ['REAL', 'CENARIO', 'CAPITAL', 'ALOCACAO'] as const;
export type PeriodoBacktest = (typeof PERIODOS)[number];
export type PartidaBacktest = (typeof PARTIDAS)[number];

/**
 * Ajustes da simulação quando não vêm no pedido (com partida num cenário, valem os do cenário). Mudar aqui muda o
 * padrão de todas as simulações.
 */
export const PADRAO_BACKTEST = {
  /** O caixa rende este % do CDI. */
  caixaPctCdi: 100,
  /** Custo de cada compra ou venda, em % do valor. */
  custoOperacaoPct: 0,
  /** Dias corridos que o dinheiro de uma venda fica preso depois do D+2. */
  carenciaVendaDias: 0,
  /** Compras e vendas das estratégias menores que isto (R$) são descartadas. */
  valorMinimoOperacao: MINIMO_OPERACAO_PADRAO,
  /** Cotas de cada ativo que as estratégias nunca vendem. */
  cotaResidual: 0,
  /** Janela usada no backtest do cartão do cenário quando ele não tem configuração salva. */
  periodo: '1a' as PeriodoBacktest,
};

/** Configuração de uma simulação (é o que fica salvo, ver `CONFIG_BACKTEST`). O fim é sempre o último pregão. */
const CAMPOS_CONFIG = z
  .object({
    /** Janela até hoje (ex.: '6m'); 'data' usa `inicio`. Salvo como janela, a simulação "anda" junto com o tempo. */
    periodo: z.enum(PERIODOS).optional(),
    inicio: data.optional(),
    /** Estratégias (versões). Pode ser vazio: só mantém a carteira de partida. */
    versaoIds: z.array(z.number().int().positive()).max(20).default([]),
    partida: z.enum(PARTIDAS),
    cenarioId: z.number().int().positive().optional(),
    capital: z.number().positive().optional(),
    alocacao: z.array(z.object({ ticker: tickerB3, percentual: z.number().positive().max(100) })).max(40).optional(),
    caixaPctCdi: z.number().min(0).max(300).optional(),
    custoOperacaoPct: z.number().min(0).max(10).optional(),
    /** Carência do dinheiro das vendas (dias após D+2). Com partida em cenário, padrão = a do cenário. */
    carenciaVendaDias: z.number().int().min(0).max(365).optional(),
    /** Valor mínimo (R$) de cada compra ou venda das estratégias. Com partida em cenário, padrão = o do cenário. */
    valorMinimoOperacao: z.number().min(0).max(1_000_000).optional(),
    /** Cotas de cada ativo que as estratégias nunca vendem. Com partida em cenário, padrão = a do cenário. */
    cotaResidual: z.number().int().min(0).max(1_000_000).optional(),
    /** Parâmetros ajustados só nesta simulação, por id (versaoId) da estratégia; a estratégia salva não muda. */
    parametros: z.record(z.string(), z.unknown()).optional(),
    /** Fatia do patrimônio de cada estratégia, por id (versaoId); sem entrada = divide a parte livre. */
    fatias: z.record(z.string(), FATIA.nullable()).optional(),
    /**
     * Ativos em que TODAS as estratégias com lista de ativos podem comprar (substitui a lista de cada uma só nesta
     * simulação). Vazio = cada estratégia usa a sua. Os outros ativos da carteira continuam entrando nas regras de venda.
     */
    ativos: z.array(tickerB3).max(60).optional(),
  });
/** Base das buscas (otimizador e combinador): as estratégias vêm à parte, então a partida só em caixa vale sem nenhuma. */
export const CONFIG_BUSCA = CAMPOS_CONFIG
  .refine((c) => (c.periodo && c.periodo !== 'data') || c.inicio, { message: 'informe a data de início', path: ['inicio'] });
export const CONFIG_BACKTEST = CONFIG_BUSCA
  .refine((c) => c.partida !== 'CAPITAL' || c.versaoIds.length > 0, { message: 'com capital só em caixa, escolha ao menos uma estratégia', path: ['versaoIds'] });

export type ConfigBacktest = z.output<typeof CONFIG_BACKTEST>;
export type PedidoBacktest = ConfigBacktest & { inicio: string };

/** Ajustes que a simulação usa, já com os padrões (ou os do cenário de partida). */
export interface AjustesSimulacao {
  caixaPct: number;
  custoPct: number;
  carencia: number;
  valorMinimo: number;
  cotaResidual: number;
}

type AjustesCenario = Pick<ConfigBacktest, 'caixaPctCdi' | 'custoOperacaoPct' | 'carenciaVendaDias' | 'valorMinimoOperacao' | 'cotaResidual'>;

/** O que o pedido trouxer vale; o que faltar vem do cenário de partida (se houver) ou de `PADRAO_BACKTEST`. */
export function ajustesDaSimulacao(c: AjustesCenario, cenario?: Required<Omit<AjustesCenario, 'cotaResidual'>> & Pick<AjustesCenario, 'cotaResidual'>): AjustesSimulacao {
  const base = cenario ? { ...cenario, cotaResidual: cenario.cotaResidual ?? 0 } : PADRAO_BACKTEST;
  return {
    caixaPct: c.caixaPctCdi ?? base.caixaPctCdi,
    custoPct: c.custoOperacaoPct ?? base.custoOperacaoPct,
    carencia: c.carenciaVendaDias ?? base.carenciaVendaDias,
    valorMinimo: minimoOperacional(c.valorMinimoOperacao ?? base.valorMinimoOperacao),
    cotaResidual: c.cotaResidual ?? base.cotaResidual,
  };
}

const MESES_PERIODO: Record<Exclude<PeriodoBacktest, 'data' | 'ano'>, number> = { '1m': 1, '3m': 3, '6m': 6, '1a': 12, '2a': 24, '3a': 36, '5a': 60 };

/** Data de início da simulação: a data escolhida ou hoje menos a janela. */
export function resolverInicio(c: Pick<ConfigBacktest, 'periodo' | 'inicio'>, hoje: string): string {
  if (!c.periodo || c.periodo === 'data') {
    if (!c.inicio) throw Object.assign(new Error('Informe a data de início.'), { status: 400 });
    return c.inicio;
  }
  if (c.periodo === 'ano') return `${hoje.slice(0, 4)}-01-01`; // este ano, desde 1º de janeiro
  const d = new Date(`${hoje}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - MESES_PERIODO[c.periodo]);
  return d.toISOString().slice(0, 10);
}

/**
 * Limites e grades das buscas (otimizador e combinador). Mais = buscas mais completas e mais demoradas.
 */
export const BUSCA = {
  /** Otimizador: combinações de parâmetros testadas por tipo de estratégia. */
  combinacoesPorTipo: 400,
  /** Combinador: até quantas estratégias entram de uma vez (2^10 − 1 = 1.023 combinações). */
  maximoCombinar: 10,
  /** Combinador com parâmetros: variações testadas por estratégia na 1ª etapa. */
  variacoesPorEstrategia: 60,
  /** Combinador com parâmetros: melhores variações de cada estratégia que seguem para a 2ª etapa. */
  finalistasPorEstrategia: 3,
  /** Quantos conjuntos rentáveis recebem ajuste fino de todos os parâmetros. */
  conjuntosAjusteFino: 20,
  /** Quantos resultados finais recebem cálculo de sensibilidade dos vizinhos. */
  conjuntosSensibilidade: 10,
  /** Intervalo de cedência do event loop enquanto avalia candidatos em lotes. */
  loteSimulacoes: 8,
  /** Combinador: acima disto, troca a grade exaustiva por teste de pares e expansão progressiva. */
  maximoExaustivo: 4000,
  /** Quando a grade completa é grande: quantos pares e conjuntos de cada tamanho seguem para expansão. */
  larguraBuscaProgressiva: 16,
  /**
   * Combinador: a busca para e devolve o que achou depois disto. O ajuste um a um de todos os parâmetros leva ~15 s por
   * combinação de 5 a 7 estratégias: 20 min cobrem ~80 combinações (todas, com até 6 estratégias).
   */
  limiteMs: 20 * 60_000,
  /** Otimizador: idem (a tela espera a resposta; o servidor corta pedidos de mais de 5 minutos). */
  limiteOtimizadorMs: 4 * 60_000,
  /** Otimizador: de quantos pontos de partida (o padrão e os melhores da grade) sai o ajuste um a um de cada tipo. */
  partidasUmAUm: 3,
  /** Combinador com "ajustar o cenário": R$ mínimos por operação testados. */
  valoresMinimos: [MINIMO_OPERACAO_PADRAO, 250, 500, 1000, 2000],
  /** Combinador com "ajustar o cenário": dias de carência das vendas testados. */
  carencias: [0, 7, 15, 30],
  /** Combinador com "ajustar o cenário": quantas das melhores combinações rentáveis têm a configuração variada. */
  combinacoesAjusteCenario: 4,
  /**
   * Divisão do período para não premiar sorte, como fração [a, b] = a/b: o otimizador compara as duas metades; o
   * combinador escolhe nos 2/3 iniciais e prova no 1/3 final.
   */
  corteOtimizador: [1, 2],
  corteCombinador: [2, 3],
} as const;

/** Pregão do corte: a fração `[a, b]` da série. */
export const indiceDoCorte = (tamanho: number, [a, b]: readonly [number, number]) => Math.floor((tamanho * a) / b);
