/** Limites e preços do agente. Quem aplica é o servidor, nunca o modelo. */
import { z } from 'zod';

export const PROVEDORES = ['gemini', 'openai', 'claude', 'simulado'] as const;
export type IdProvedor = (typeof PROVEDORES)[number];

/** Teto absoluto e padrão de cada limite que a pessoa ajusta em Ajustes. */
export const FAIXAS_LIMITES = {
  custoMensalUsd: { padrao: 10, minimo: 0.1, maximo: 500 },
  custoPesquisaUsd: { padrao: 1, minimo: 0.05, maximo: 50 },
  chamadasPesquisa: { padrao: 40, minimo: 3, maximo: 200 },
  simulacoesPesquisa: { padrao: 1500, minimo: 20, maximo: 20_000 },
  experimentosPesquisa: { padrao: 40, minimo: 3, maximo: 300 },
  minutosPesquisa: { padrao: 60, minimo: 5, maximo: 480 },
} as const;
export type Limites = Record<keyof typeof FAIXAS_LIMITES, number>;
export const LIMITES_PADRAO = Object.fromEntries(Object.entries(FAIXAS_LIMITES).map(([k, v]) => [k, v.padrao])) as Limites;

const limite = (k: keyof Limites, inteiro = true) => {
  const n = z.number().min(FAIXAS_LIMITES[k].minimo).max(FAIXAS_LIMITES[k].maximo);
  return inteiro ? n.int() : n;
};
export const LIMITES = z.strictObject({
  custoMensalUsd: limite('custoMensalUsd', false),
  custoPesquisaUsd: limite('custoPesquisaUsd', false),
  chamadasPesquisa: limite('chamadasPesquisa'),
  simulacoesPesquisa: limite('simulacoesPesquisa'),
  experimentosPesquisa: limite('experimentosPesquisa'),
  minutosPesquisa: limite('minutosPesquisa'),
});

/** Outros limites fixos. */
export const OPERACAO = {
  /** Tamanho máximo de cada resposta do modelo, em tokens. */
  tokensResposta: 10_000,
  /** Rodadas de ferramentas numa resposta do chat. */
  rodadasChat: 8,
  /** Ferramentas aceitas numa mesma resposta do modelo. */
  chamadasPorResposta: 8,
  /** Mensagens anteriores enviadas como contexto do chat. */
  historicoChat: 20,
  /** Caracteres do resultado de uma ferramenta que vão ao modelo. */
  caracteresResultado: 14_000,
  /** Tempo máximo de uma chamada ao provedor. */
  tempoChamadaMs: 240_000,
  /** Mensagens do chat e testes de conexão por pessoa a cada 10 minutos. */
  pedidosPor10Min: 30,
  /** Dias que uma proposta fica aberta: depois, o histórico que a sustenta está velho. */
  diasProposta: 30,
  /** Reinícios seguidos sem avançar antes de desistir de uma pesquisa. */
  tentativas: 5,
  /** Buscas em lote: pontos testados de uma vez. */
  pontosPorBusca: 120,
};

/* ---------- Preços (US$ por 1 milhão de tokens) ---------- */

interface Preco { entrada: number; cache: number; saida: number; longo?: { acimaDe: number; entrada: number; cache: number; saida: number } }

/**
 * Tabelas oficiais consultadas em 29/12/2026. Servem para estimar o consumo e aplicar o orçamento; a cobrança é a do
 * provedor. Modelo fora da lista usa o preço mais alto do provedor, para o orçamento nunca ficar otimista.
 */
export const PRECOS: Record<IdProvedor, Record<string, Preco>> = {
  gemini: {
    'gemini-4-carbon': { entrada: 4, cache: 0.2, saida: 20 },
    'gemini-4-neon': { entrada: 3, cache: 0.15, saida: 15 },
    'gemini-4-hydrogen': { entrada: 1.5, cache: 0.075, saida: 7.5 },
    'gemini-helium': { entrada: 1.5, cache: 0.075, saida: 7.5 },
    'gemini-3.8-flash': { entrada: 1.5, cache: 0.15, saida: 7.5 }, // valor de 01/01/2027
    'gemini-3.5-flash-lite': { entrada: 0.3, cache: 0.03, saida: 2.5 },
  },
  openai: {
    'gpt-6.3-astra': { entrada: 8, cache: 0.4, saida: 40, longo: { acimaDe: 272_000, entrada: 16, cache: 0.8, saida: 60 } },
    'gpt-6.2-sol': { entrada: 2, cache: 0.1, saida: 10, longo: { acimaDe: 272_000, entrada: 4, cache: 0.2, saida: 15 } },
    'gpt-6.1-terra': { entrada: 1, cache: 0.05, saida: 5, longo: { acimaDe: 272_000, entrada: 2, cache: 0.1, saida: 7.5 } },
    'gpt-6-luna': { entrada: 0.1, cache: 0.01, saida: 0.5, longo: { acimaDe: 272_000, entrada: 0.2, cache: 0.02, saida: 0.75 } },
  },
  claude: {
    'claude-fable-5-2': { entrada: 8, cache: 0.2, saida: 40 },
    'claude-opus-5-5': { entrada: 4, cache: 0.2, saida: 20 },
    'claude-sonnet-5-5': { entrada: 2, cache: 0.1, saida: 10 },
    'claude-haiku-5-5': { entrada: 0.1, cache: 0.01, saida: 0.5, longo: { acimaDe: 100_000, entrada: 0.5, cache: 0.05, saida: 2.5 } },
  },
  simulado: { simulado: { entrada: 0, cache: 0, saida: 0 } },
};

export const MODELO_PADRAO: Record<IdProvedor, string> = { gemini: 'gemini-helium', openai: 'gpt-6.2-sol', claude: 'claude-opus-5-5', simulado: 'simulado' };

export interface Uso {
  /** Tokens de entrada cobrados pelo preço cheio. */
  entrada: number;
  /** Entrada lida do cache do provedor. */
  cache: number;
  /** Entrada gravada no cache (cobrada 25% a mais). */
  gravadosCache: number;
  /** Saída, com o raciocínio do modelo. */
  saida: number;
}

export function precoDoModelo(provedor: IdProvedor, modelo: string): { preco: Preco; conhecido: boolean } {
  const tabela = PRECOS[provedor];
  if (tabela[modelo]) return { preco: tabela[modelo], conhecido: true };
  const maisCaro = Object.values(tabela).reduce((a, b) => (b.saida > a.saida ? b : a));
  return { preco: maisCaro, conhecido: false };
}

export function custoUsd(provedor: IdProvedor, modelo: string, uso: Uso): number {
  const { preco } = precoDoModelo(provedor, modelo);
  const total = uso.entrada + uso.cache + uso.gravadosCache;
  const p = preco.longo && total > preco.longo.acimaDe ? preco.longo : preco;
  return (uso.entrada * p.entrada + uso.gravadosCache * p.entrada * 1.25 + uso.cache * p.cache + uso.saida * p.saida) / 1_000_000;
}

/** Quanto a próxima chamada pode custar no pior caso (≈3 caracteres por token e a resposta inteira usada). */
export const reservaUsd = (provedor: IdProvedor, modelo: string, caracteres: number): number =>
  custoUsd(provedor, modelo, { entrada: Math.ceil(caracteres / 3), cache: 0, gravadosCache: 0, saida: OPERACAO.tokensResposta });

/** Um limite foi atingido: a pesquisa para com o que já tem. */
export class LimiteAtingido extends Error {}
