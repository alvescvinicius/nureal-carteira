/** Contratos de uma estratégia: o que ela recebe para decidir, o que devolve e como se descreve para a tela. */
import { z } from 'zod';

export interface Ordem {
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  /** Vazio no APORTE. */
  ticker: string;
  quantidade: number;
  /** Só no APORTE: quanto entra de dinheiro novo. */
  valor?: number;
  motivo: string;
}

export interface ContextoDecisao {
  data: string;
  caixa: number;
  patrimonio: number;
  /** Mínimo financeiro para uma operação parcial. */
  valorMinimoOperacao?: number;
  quantidade(t: string): number;
  precoMedio(t: string): number;
  tickersEmCarteira(): string[];
  /** Último fechamento conhecido até hoje. */
  preco(t: string): number | null;
  /** Houve fechamento do ativo hoje (só decide com preço novo). */
  temPregao(t: string): boolean;
  /** Último fechamento até `data` (para olhar para trás; nunca para frente). */
  precoEm(t: string, data: string): number | null;
  /** Os últimos `n` fechamentos até hoje, do mais antigo ao mais novo. */
  fechamentos(t: string, n: number): number[];
  /** Rendimento do CDI (100%) entre `de` (exclusivo) e hoje: 0,031 = 3,1%. */
  rendimentoCdi(de: string): number;
  /** Rendimento do CDI (100%) entre `de` (exclusivo) e `ate` (inclusivo, no máximo hoje). */
  rendimentoCdiEntre(de: string, ate: string): number;
}

/** Estado que a estratégia guarda entre um pregão e outro (vai para o banco como JSON). */
export type Memoria = Record<string, unknown>;

/** Como um parâmetro aparece na tela. Gerado por `parametros()`: não escreva à mão. */
export interface Campo {
  chave: string;
  rotulo: string;
  tipo: 'numero' | 'ativos' | 'alocacao' | 'opcao' | 'data';
  ajuda?: string;
  sufixo?: string;
  opcoes?: { valor: string; rotulo: string }[];
  /** O que acontece ao aumentar / diminuir o valor. */
  efeito?: string;
  /** Valores típicos para "testar valores" (efeito do parâmetro no backtest) e para o otimizador. */
  sugestoes?: number[];
  /** false = o otimizador e o combinador não variam este parâmetro (ex.: R$ que trazem dinheiro novo). */
  otimizar?: false;
  /** Botões − / + : quanto cada toque muda e os limites (sem isso: passo pelo sufixo, mínimo 0). */
  passo?: number;
  minimo?: number;
  maximo?: number;
  /** Só inteiros (pregões, meses…). */
  inteiro?: true;
  /** Tem de ser maior que isto (o mínimo não entra). */
  acimaDe?: number;
}

/** A estratégia em português, com os parâmetros dela: o que faz, um exemplo com números e cuidados. */
export interface Explicacao {
  regras: string[];
  exemplo: string[];
  atencao: string[];
}

/** O que os estudos dizem do tipo de estratégia. */
export interface Evidencia {
  /** FORTE: décadas de dados, vários mercados, publicada e replicada. MODERADA: publicada, com ressalvas. FRACA: só testes
   *  de praticantes ou resultados que somem com custos. CONTRA: os estudos apontam para o lado oposto. */
  nivel: 'FORTE' | 'MODERADA' | 'FRACA' | 'CONTRA';
  resumo: string;
  fontes: string[];
}

export interface DefinicaoEstrategia<P = unknown> {
  tipo: string;
  nome: string;
  descricao: string;
  /** Validação, valores padrão e campos da tela: gere os três juntos com `parametros({...})`. */
  schema: z.ZodType<P>;
  padrao: P;
  campos: Campo[];
  tickers(p: P): string[];
  /** Pregões de cotação de que ela precisa ANTES do primeiro dia para já poder decidir. */
  aquecimento?(p: P): number;
  decidir(ctx: ContextoDecisao, p: P, mem: Memoria): Ordem[];
  explicar(p: P): Explicacao;
  /**
   * Ativos que a estratégia usa como "caixa estacionado" (ex.: ETF de Tesouro Selic). As outras estratégias da mesma
   * parte do cenário enxergam o valor deles como caixa, não os veem como posição, e o motor vende o necessário
   * quando uma delas vai comprar e falta caixa.
   */
  estacionamento?(p: P): string[];
  /**
   * Estratégia de sinal com lista de ativos: compra só nos ativos da lista, mas a regra de VENDA vale também para os
   * outros ativos que estiverem na carteira.
   */
  vendeForaDaLista?: boolean;
  /** Aparece no otimizador (opera sozinha sobre os ativos escolhidos). `marcada` = já vem escolhida na tela. */
  otimizacao?: { rotulo: string; marcada: boolean };
  evidencia?: Evidencia;
}
