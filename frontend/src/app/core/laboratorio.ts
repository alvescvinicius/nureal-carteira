import type { EvolucaoAtivos } from '../shared/evolucao-ativos.component';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from './api.service';

/* ---------- Modelos ---------- */

export type TipoOpVirtual = 'APORTE' | 'RETIRADA' | 'COMPRA' | 'VENDA' | 'PROVENTO';

export interface Campo {
  chave: string;
  rotulo: string;
  tipo: 'numero' | 'ativos' | 'alocacao' | 'opcao' | 'data';
  ajuda?: string;
  sufixo?: string;
  opcoes?: { valor: string; rotulo: string }[];
  /** O que acontece ao aumentar / diminuir o valor. */
  efeito?: string;
  /** Valores típicos para testar o efeito no backtest (e que o otimizador experimenta). */
  sugestoes?: number[];
  /** false = o otimizador não varia este parâmetro. */
  otimizar?: false;
  /** Botões − / + : quanto cada toque muda e os limites (sem isso: passo pelo sufixo, mínimo 0). */
  passo?: number;
  minimo?: number;
  maximo?: number;
}

export interface Explicacao {
  regras: string[];
  exemplo: string[];
  atencao: string[];
  erro?: string;
}

export interface Evidencia {
  nivel: 'FORTE' | 'MODERADA' | 'FRACA' | 'CONTRA';
  resumo: string;
  fontes: string[];
}

export interface TipoEstrategia {
  tipo: string;
  papel: 'COMPRA' | 'VENDA' | 'COMPRA_E_VENDA' | 'GESTAO' | 'APORTE';
  nome: string;
  descricao: string;
  padrao: Record<string, unknown>;
  campos: Campo[];
  /** O que os estudos publicados dizem da regra (null nas que só movem dinheiro: aportes, caixa). */
  evidencia?: Evidencia | null;
  /** Aparece no otimizador; `marcada` = já vem escolhida. */
  otimizacao?: { rotulo: string; marcada: boolean } | null;
}

export const ROTULO_PAPEL_ESTRATEGIA: Record<TipoEstrategia['papel'], string> = {
  COMPRA: 'Compra', VENDA: 'Venda/saída', COMPRA_E_VENDA: 'Compra e venda', GESTAO: 'Gestão', APORTE: 'Aportes',
};

export const ROTULO_EVIDENCIA: Record<Evidencia['nivel'], string> = {
  FORTE: 'Evidência forte',
  MODERADA: 'Evidência moderada',
  FRACA: 'Evidência fraca',
  CONTRA: 'Estudos contra',
};

export interface VersaoEstrategia {
  id: number;
  versao: number;
  parametros: Record<string, unknown>;
  criadoEm: string;
  cenarios: number;
}

export interface Estrategia {
  id: number;
  nome: string;
  tipo: string;
  descricao: string | null;
  codigo?: string;
  /** Desativada na tela de Estratégias: não decide em nenhum cenário. */
  ativa?: boolean;
  atual: VersaoEstrategia | null;
  versoes: VersaoEstrategia[];
  cenarios?: { id: number; nome: string; arquivado: boolean; ativa: boolean }[];
}

/** Backtest do cartão do cenário: a mesma configuração da tela de backtest dele (sem ela, 12 meses). */
export interface BacktestAnual {
  id: number;
  inicio: string | null;
  fim: string | null;
  periodo?: PeriodoBacktest;
  rentabilidade: number | null;
  semEstrategias: number | null;
  cdi: number | null;
  percentualCdi: number | null;
  drawdownMaximo: number | null;
  erro?: string;
}

export interface Metricas {
  inicio: string;
  fim: string;
  diasUteis: number;
  patrimonioInicial: number;
  patrimonioFinal: number;
  fluxoLiquido: number;
  resultado: number;
  rentabilidade: number;
  rentabilidadeAnualizada: number | null;
  volatilidadeAnual: number;
  drawdownMaximo: number;
  cdiPeriodo: number;
  percentualCdi: number | null;
  retornoRisco: number | null;
}

/** Parte do patrimônio só de uma estratégia: % do patrimônio ou valor fixo em R$. */
export interface ConfigFatia {
  tipo: 'PCT' | 'VALOR';
  valor: number;
}

/** Situação de uma parte do cenário (a fatia de uma estratégia ou a parte livre). */
export interface ParteFatia {
  patrimonio: number;
  caixa: number;
  investido: number;
  /** Aportes menos retiradas que a parte recebeu (inclui a fatia inicial). */
  recebido: number;
  resultado: number;
  lucroRealizado: number;
  /** Quanto a fatia recebeu no início (pode ser menos que o pedido, se faltou caixa livre). */
  pago: number | null;
  posicoes: { ticker: string; quantidade: number }[];
  metricas: Metricas | null;
}

/** Estratégia associada a um cenário (um cenário pode ter várias). `id` = id da associação. */
export interface EstrategiaDoCenario {
  id: number;
  versaoId: number;
  estrategiaId: number;
  nome: string;
  tipo: string;
  versao: number;
  parametros: Record<string, unknown>;
  /** Ativos que esta associação pode comprar; null = sem restrição adicional. */
  ativosCompra?: string[] | null;
  desde: string;
  ativa: boolean;
  fatia?: ConfigFatia | null;
}

export interface Ordem {
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  ticker: string;
  quantidade: number;
  valor?: number;
  motivo: string;
}

/** Estratégia no detalhe do cenário, com o que ela já fez. */
export interface EstrategiaNoCenario extends EstrategiaDoCenario {
  nomeTipo: string;
  descricaoTipo: string;
  pendentes: Ordem[];
  operacoes: number;
  compras: number;
  vendas: number;
  lucroRealizado: number;
  ultimaOperacao: string | null;
  descricaoFatia?: string | null;
  parte?: ParteFatia | null;
}

export interface AtividadeCenario {
  total: number; compras: number; vendas: number; aportes: number;
}

export interface MonitoramentoCenario {
  situacao: 'em_dia' | 'atrasado' | 'aguardando' | 'sem_estrategia' | 'arquivado';
  estrategiasAtivas: number;
  ultimoPregao: string;
  processadoAte: string | null;
  ultimaExecucaoEm: string | null;
  historicoRecalculadoEm: string | null;
  criadoEm: string;
  cotacoesAtrasadas: { ticker: string; ultima: string | null }[];
  erro: string | null;
  pendentes: number;
  periodos: Record<string, AtividadeCenario>;
  desempenho: Record<string, { metricas: Metricas | null; cobreJanela: boolean }>;
  recentes: { id?: number; data: string; tipo: TipoOpVirtual; ticker: string | null; quantidade: number; valor: number; motivo: string | null; estrategia: string }[];
  acompanhamento: { desde: string; operacoes: AtividadeCenario; metricas: Metricas | null };
}

export interface CenarioResumo {
  id: number;
  nome: string;
  descricao: string | null;
  origem: 'ZERADA' | 'CLONE';
  dataInicio: string;
  caixaPctCdi: number;
  custoOperacaoPct: number;
  /** Dias corridos (após D+2) que o dinheiro de uma venda fica no caixa antes de as estratégias voltarem a comprar com ele. */
  carenciaVendaDias?: number;
  /** Valor mínimo (R$) de cada compra ou venda parcial das estratégias do cenário. */
  valorMinimoOperacao?: number;
  /** Cotas de cada ativo que as estratégias nunca vendem. */
  cotaResidual?: number;
  processadoAte: string | null;
  criadoEm?: string;
  ultimaExecucaoEm?: string | null;
  historicoRecalculadoEm?: string | null;
  monitoramento?: MonitoramentoCenario;
  arquivada: boolean;
  /** Promovido: as estratégias ativas mandam ordens para a carteira real (tela Ordens). */
  promovido?: boolean;
  estrategias: EstrategiaDoCenario[];
  patrimonio: number;
  caixa: number;
  operacoes: number;
  pendentes: number;
  metricas: Metricas | null;
  /** Última configuração usada na tela de backtest do cenário. */
  configBacktest?: ConfigBacktest | null;
}

export interface OperacaoVirtual {
  id: number;
  data: string;
  tipo: TipoOpVirtual;
  ticker: string | null;
  quantidade: number;
  preco: number | null;
  valor: number;
  taxas: number;
  origem: 'MANUAL' | 'ESTRATEGIA' | 'CLONE';
  /** id da estratégia do cenário que fez a operação. */
  estrategiaId: number | null;
  /** "Nome vN" da estratégia que fez a operação. */
  estrategia: string | null;
  /** Vendas: lucro/prejuízo pelo preço médio na hora da venda. */
  lucro: number | null;
  motivo: string | null;
}

export interface PosicaoVirtual {
  ticker: string;
  nome: string;
  quantidade: number;
  precoMedio: number;
  custo: number;
  cotacao: number | null;
  dataCotacao: string | null;
  valor: number;
  resultado: number;
  rentabilidade: number;
  peso: number;
}

export interface DetalheCenario {
  monitoramento?: MonitoramentoCenario;
  evolucaoAtivos: EvolucaoAtivos;
  carteira: Omit<CenarioResumo, 'patrimonio' | 'caixa' | 'operacoes' | 'pendentes' | 'metricas' | 'estrategias' | 'monitoramento'>;
  estrategias: EstrategiaNoCenario[];
  /** Parte que não é de nenhuma fatia (só quando o cenário tem fatias). */
  parteLivre?: ParteFatia | null;
  resumo: {
    patrimonio: number; caixa: number; investido: number; aportes: number; retiradas: number; proventos: number;
    taxas: number; lucroRealizado: number; rendimentoCaixa: number; pesoCaixa: number;
  };
  posicoes: PosicaoVirtual[];
  operacoes: OperacaoVirtual[];
  metricas: Metricas | null;
  serie: { data: string; cota: number; valor: number }[];
  avisos: string[];
}

export interface SerieComparada {
  id: string;
  tipo: 'carteira' | 'cenario' | 'ativo' | 'indice';
  nome: string;
  inicio: string | null;
  pontos: { data: string; cota: number; valor: number }[];
  metricas: Metricas | null;
}

export interface Comparacao {
  desde: string | null;
  series: SerieComparada[];
  avisos: string[];
  cdiDisponivelAte: string | null;
}

export interface Ranking {
  janela: string;
  de: string | null;
  linhas: { id: 'real' | number; nome: string; estrategia: string | null; metricas: Metricas | null; cobreJanela: boolean }[];
}

export interface Proposta {
  cenario: string;
  totalReal: number;
  itens: {
    ativo: string; pesoReal: number; pesoCenario: number; valorAtual: number; valorAlvo: number; diferenca: number;
    acao: 'MANTER' | 'COMPRAR' | 'VENDER' | 'APLICAR' | 'RESGATAR'; cotacao: number | null; quantidadeAproximada: number | null;
  }[];
}

/** Para comprar por valor: caixa utilizável na data, cotação (se houver) e custo do cenário. */
export interface LimiteCompra {
  caixa: number;
  disponivel: number;
  custoOperacaoPct: number;
  preco: number | null;
  dataPreco: string | null;
}

export interface Execucao {
  novas: number;
  processadoAte: string | null;
  diasProcessados: number;
}

export interface NovoCenario {
  nome: string;
  descricao?: string | null;
  origem: 'ZERADA' | 'CLONE';
  dataInicio?: string;
  capitalInicial?: number;
  caixaExtra?: number;
  caixaPctCdi?: number;
  custoOperacaoPct?: number;
  carenciaVendaDias?: number;
  valorMinimoOperacao?: number;
  estrategiaVersaoIds?: number[];
  /** Parâmetros e fatias só deste cenário, por id (versão) da estratégia. */
  parametros?: Record<string, unknown>;
  fatias?: Record<string, ConfigFatia | null>;
  cotaResidual?: number;
  incluirRendaFixa?: boolean;
  /** Cópia da carteira: traz também o que a carteira real fez depois da data de início. */
  acompanharReal?: boolean;
}

export const LAB = `${API}/laboratorio`;

/* ---------- Escritas ---------- */

@Injectable({ providedIn: 'root' })
export class LaboratorioService {
  private http = inject(HttpClient);

  criarEstrategia(d: { nome: string; tipo: string; descricao?: string | null; parametros: unknown }) {
    return firstValueFrom(this.http.post<{ id: number; versaoId: number }>(`${LAB}/estrategias`, d));
  }
  atualizarEstrategia(id: number, d: { nome?: string; descricao?: string | null; parametros: unknown; reprocessar?: boolean }) {
    return firstValueFrom(this.http.put<{ id: number; mudou: boolean; cenarios: number[]; reprocessados: number[] }>(`${LAB}/estrategias/${id}`, d));
  }
  /** Cópia ativa da estratégia; com `parametros`, a cópia já nasce com eles (ex.: os ajustados numa simulação). */
  duplicarEstrategia(id: number, nome?: string, parametros?: unknown) {
    return firstValueFrom(this.http.post<{ id: number; versaoId: number; nome: string; codigo: string }>(`${LAB}/estrategias/${id}/duplicar`, { ...(nome ? { nome } : {}), ...(parametros ? { parametros } : {}) }));
  }
  ativarEstrategia(id: number, ativa: boolean) {
    return firstValueFrom(this.http.post<{ id: number; ativa: boolean; cenarios: number[] }>(`${LAB}/estrategias/${id}/${ativa ? 'reativar' : 'desativar'}`, {}));
  }
  excluirEstrategia(id: number) {
    return firstValueFrom(this.http.delete<void>(`${LAB}/estrategias/${id}`));
  }

  criarCenario(d: NovoCenario) {
    return firstValueFrom(this.http.post<{ id: number; avisos: string[]; execucao: Execucao | null }>(`${LAB}/carteiras`, d));
  }
  atualizarCenario(id: number, d: { nome?: string; descricao?: string | null; arquivada?: boolean; caixaPctCdi?: number; custoOperacaoPct?: number; carenciaVendaDias?: number; valorMinimoOperacao?: number; cotaResidual?: number; reprocessar?: boolean }) {
    return firstValueFrom(this.http.put<DetalheCenario>(`${LAB}/carteiras/${id}`, d));
  }
  duplicarCenario(id: number, nome?: string) {
    return firstValueFrom(this.http.post<{ id: number; nome: string; operacoes: number; estrategias: number }>(`${LAB}/carteiras/${id}/duplicar`, nome ? { nome } : {}));
  }
  excluirCenario(id: number) {
    return firstValueFrom(this.http.delete<void>(`${LAB}/carteiras/${id}`));
  }
  operar(id: number, d: { data?: string; tipo: TipoOpVirtual; ticker?: string | null; quantidade?: number; preco?: number; valor?: number; motivo?: string | null }) {
    return firstValueFrom(this.http.post<OperacaoVirtual>(`${LAB}/carteiras/${id}/operacoes`, d));
  }
  editarOperacao(id: number, opId: number, d: { data?: string; quantidade?: number; preco?: number; valor?: number; motivo?: string | null }) {
    return firstValueFrom(this.http.put<{ refeito: boolean; execucao: Execucao | null }>(`${LAB}/carteiras/${id}/operacoes/${opId}`, d));
  }
  promover(id: number, promovido: boolean) {
    return firstValueFrom(this.http.post<unknown>(`${LAB}/carteiras/${id}/promover`, { promovido }));
  }
  acompanharReal(id: number) {
    return firstValueFrom(this.http.post<{ operacoes: number; refeito: boolean; avisos: string[]; conferencia: { cenario: number; real: number; diferenca: number }; semMudancas: boolean }>(`${LAB}/carteiras/${id}/acompanhar-real`, {}));
  }
  tornarFicticio(id: number) {
    return firstValueFrom(this.http.post<{ operacoes: number }>(`${LAB}/carteiras/${id}/tornar-ficticio`, {}));
  }
  excluirOperacao(id: number, opId: number, refazer = false) {
    return firstValueFrom(this.http.delete<void>(`${LAB}/carteiras/${id}/operacoes/${opId}`, { params: refazer ? { refazer: 'true' } : {} }));
  }
  executar(id: number) {
    return firstValueFrom(this.http.post<Execucao>(`${LAB}/carteiras/${id}/executar`, {}));
  }
  reprocessar(id: number) {
    return firstValueFrom(this.http.post<Execucao>(`${LAB}/carteiras/${id}/reprocessar`, {}));
  }
  adicionarEstrategia(id: number, estrategiaVersaoId: number, desde: string | 'inicio' | 'hoje', fatia: ConfigFatia | null = null, parametros?: Record<string, unknown>, ativosCompra?: string[] | null) {
    return firstValueFrom(
      this.http.post<{ reprocessado: boolean; execucao: Execucao; avisos: string[] }>(`${LAB}/carteiras/${id}/estrategias`, { estrategiaVersaoId, desde, fatia, parametros, ativosCompra }),
    );
  }
  definirFatia(id: number, ceId: number, fatia: ConfigFatia | null) {
    return firstValueFrom(this.http.put<Execucao>(`${LAB}/carteiras/${id}/estrategias/${ceId}/fatia`, { fatia }));
  }
  trocarParametros(id: number, ceId: number, parametros: unknown, desde: 'inicio' | 'hoje', ativosCompra?: string[] | null) {
    return firstValueFrom(
      this.http.post<{ reprocessado: boolean; execucao: Execucao; outrosCenarios: number }>(`${LAB}/carteiras/${id}/estrategias/${ceId}/parametros`, { parametros, desde, ativosCompra }),
    );
  }
  salvarConfigBacktest(id: number, c: ConfigBacktest) {
    return firstValueFrom(this.http.put<void>(`${LAB}/carteiras/${id}/config-backtest`, c));
  }
  salvarSimulacao(nome: string, config: ConfigBacktest) {
    return firstValueFrom(this.http.post<{ id: number }>(`${LAB}/simulacoes`, { nome, config }));
  }
  /** Renomeia, troca a configuração ou refaz o teste com as cotações de hoje (`recalcular`). */
  atualizarSimulacao(id: number, d: { nome?: string; config?: ConfigBacktest; recalcular?: boolean }) {
    return firstValueFrom(this.http.put<{ id: number }>(`${LAB}/simulacoes/${id}`, d));
  }
  excluirSimulacao(id: number) {
    return firstValueFrom(this.http.delete<void>(`${LAB}/simulacoes/${id}`));
  }
  backtest(d: ConfigBacktest) {
    return firstValueFrom(this.http.post<ResultadoBacktest>(`${LAB}/backtest`, d));
  }
  otimizar(d: { config: ConfigBacktest; tipos: string[]; ativos: string[] }) {
    return firstValueFrom(this.http.post<ResultadoOtimizacao>(`${LAB}/otimizar`, d));
  }
  iniciarCombinacao(d: { config: ConfigBacktest; versaoIds: number[]; aplicarAosAtivos: boolean; ajustarParametros: boolean; ajustarCenario: boolean; atuais: number[] }) {
    return firstValueFrom(this.http.post<{ id: string }>(`${LAB}/combinar`, d));
  }
  estadoCombinacao(id: string) {
    return firstValueFrom(this.http.get<EstadoBusca>(`${LAB}/combinar/${id}`));
  }
  desativarEstrategia(id: number, ceId: number) {
    return firstValueFrom(this.http.delete<void>(`${LAB}/carteiras/${id}/estrategias/${ceId}`));
  }
  proposta(id: number) {
    return firstValueFrom(this.http.get<Proposta>(`${LAB}/carteiras/${id}/proposta`));
  }
  atualizarTudo() {
    return firstValueFrom(
      this.http.post<{ avisos: string[]; execucoes: ({ id: number; nome: string; erro?: string } & Partial<Execucao>)[]; tickers: number }>(`${LAB}/atualizar`, {}),
    );
  }
}

/* ---------- Apoio ---------- */

/** Resumo de uma linha dos parâmetros (ex.: "BOVA11 40% · WRLD11 40% · banda 5 p.p."). */
export function resumoParametros(tipo: TipoEstrategia | undefined, p: Record<string, unknown>): string {
  if (!tipo) return '';
  return tipo.campos
    .map((c) => {
      const v = p[c.chave];
      if (c.tipo === 'alocacao') return (v as { ticker: string; percentual: number }[]).map((a) => `${a.ticker} ${a.percentual}%`).join(' · ');
      if (c.tipo === 'ativos') return (v as string[]).length ? (v as string[]).join(', ') : 'todos os ativos';
      if (c.tipo === 'opcao') return c.opcoes?.find((o) => o.valor === v)?.rotulo ?? String(v);
      if (v === 0 && /reinici|recompr|montar/i.test(c.chave)) return '';
      if (c.sufixo === 'R$') return `${c.rotulo.toLowerCase()} R$ ${v}`;
      return `${c.rotulo.toLowerCase()} ${v}${c.sufixo?.startsWith('%') ? '%' : c.sufixo ? ` ${c.sufixo}` : ''}`;
    })
    .filter(Boolean)
    .join(' · ');
}

export interface Rentabilidade {
  serie: 'real' | number;
  nome: string;
  inicio: string | null;
  historicoDesde: string | null;
  semHistorico: string[];
  cdiDisponivelAte: string | null;
  janelas: { id: string; rotulo: string; rentabilidade: number | null; cdi: number | null; parcial: boolean }[];
  detalhes?: { id: string; pontos: { data: string; carteira: number; cdi: number }[]; metricas: Metricas | null }[];
  financeiroMensal?: { mes: string; resultado: number | null; parcial: boolean }[];
  mensal: { ano: number; meses: (number | null)[]; cdiMeses: (number | null)[]; noAno: number | null; cdiNoAno: number | null; acumulado: number | null }[];
  ativos: { ticker: string; nome: string; variacoes: (number | null)[] }[];
  avisos: string[];
}

export type PartidaBacktest = 'REAL' | 'CENARIO' | 'CAPITAL' | 'ALOCACAO';
export type PeriodoBacktest = '1m' | '3m' | '6m' | 'ano' | '1a' | '2a' | '3a' | '5a' | 'data';

/** Configuração de uma simulação (o que fica salvo). O fim é sempre o último pregão. Espelha `CONFIG_BACKTEST` em backend/src/domain/backtest.ts. */
export interface ConfigBacktest {
  periodo?: PeriodoBacktest;
  inicio?: string;
  versaoIds: number[];
  partida: PartidaBacktest;
  cenarioId?: number;
  capital?: number;
  alocacao?: { ticker: string; percentual: number }[];
  caixaPctCdi?: number;
  custoOperacaoPct?: number;
  /** Dias corridos que o dinheiro de uma venda fica preso depois do D+2 (padrão: o do cenário de partida ou 0). */
  carenciaVendaDias?: number;
  /** Valor mínimo (R$) de cada compra ou venda das estratégias nesta simulação. */
  valorMinimoOperacao?: number;
  /** Cotas de cada ativo que nunca são vendidas (padrão: o do cenário de partida ou 0). */
  cotaResidual?: number;
  /** Parâmetros ajustados só nesta simulação, por id da estratégia. */
  parametros?: Record<string, unknown>;
  /** Ativos que cada estratégia pode comprar no teste; os demais seguem disponíveis às regras de venda. */
  ativosCompra?: Record<string, string[] | null>;
  /** Fatia do patrimônio de cada estratégia, por id (versão). */
  fatias?: Record<string, ConfigFatia | null>;
  /** Ativos em que todas as estratégias podem comprar (vazio = a lista de cada uma). */
  ativos?: string[];
}

export interface CandidataOtimizacao {
  tipo: string;
  nomeTipo: string;
  parametros: Record<string, unknown>;
  regras?: { tipo: string; nomeTipo: string; parametros: Record<string, unknown> }[];
  rentabilidade: number;
  h1: number;
  h2: number;
  drawdown: number;
  operacoes: number;
  /** Média do resultado das combinações vizinhas (um parâmetro um passo acima/abaixo). */
  vizinhos: number | null;
  /** Bateu o "manter" nas duas metades do período. */
  robusta: boolean;
  /** Melhor ponto do ajuste um a um (cada parâmetro testado em toda a faixa, um por vez). */
  ajustada?: boolean;
}

export interface ResultadoOtimizacao {
  inicio: string;
  fim: string;
  meio: string;
  simulacoes: number;
  ativos: string[];
  manter: { rentabilidade: number; h1: number; h2: number; drawdown: number };
  cdi: number;
  melhores: CandidataOtimizacao[];
  quantasBatem: number;
  quantasRobustas: number;
  recomendada: CandidataOtimizacao | null;
  /** Buscas um a um feitas (uma por ponto de partida de cada tipo). */
  ajustes?: number;
  avisos: string[];
}

/** Uma combinação das estratégias salvas, simulada junta. */
export interface CombinacaoTestada {
  versaoIds: number[];
  /** Parâmetros usados, das estratégias em que diferem dos salvos (por versaoId). */
  parametros: Record<number, Record<string, unknown>>;
  /** Valor mínimo por operação (R$) e carência das vendas (dias) usados nesta simulação. */
  valorMinimo: number;
  carencia: number;
  rentabilidade: number;
  /** Rendimento nos 2/3 iniciais (onde a busca escolhe) e no 1/3 final (prova). */
  escolha: number;
  prova: number;
  drawdown: number;
  operacoes: number;
  /** Média do resultado com cada parâmetro um passo acima ou abaixo. */
  vizinhos: number | null;
  /** Bateu o "manter" na escolha e na prova. */
  robusta: boolean;
  /** Melhor ponto do ajuste um a um de todos os parâmetros desta combinação. */
  ajustada?: boolean;
}

export interface ResultadoCombinacao {
  inicio: string;
  fim: string;
  corte: string;
  simulacoes: number;
  ajustouParametros: boolean;
  ajustouCenario: boolean;
  /** Combinações com todos os parâmetros ajustados um a um, de quantas havia. */
  combinacoesAjustadas?: number;
  combinacoesParaAjustar?: number;
  /** Configuração do cenário como está hoje. */
  cenario: { valorMinimo: number; carencia: number };
  ativos: string[];
  aplicouAosAtivos: boolean;
  manter: { rentabilidade: number; escolha: number; prova: number; drawdown: number };
  cdi: number;
  estrategias: { versaoId: number; estrategiaId: number; codigo: string; nome: string; tipo: string; nomeTipo: string; parametros: Record<string, unknown>; ajustada: boolean }[];
  melhores: CombinacaoTestada[];
  atual: CombinacaoTestada | null;
  quantasBatem: number;
  quantasRobustas: number;
  recomendada: CombinacaoTestada | null;
  segundos: number;
  avisos: string[];
}

export interface EstadoBusca {
  pronta: boolean;
  progresso: { fase: string; feitas: number; total: number };
  resultado: ResultadoCombinacao | null;
  erro: string | null;
}

export const NOME_PARTIDA: Record<PartidaBacktest, string> = {
  ALOCACAO: 'carteira montada', CAPITAL: 'capital em caixa', REAL: 'carteira real na data', CENARIO: 'posições de um cenário',
};
export const NOME_PERIODO: Record<PeriodoBacktest, string> = {
  '1m': '1 mês', '3m': '3 meses', '6m': '6 meses', ano: 'Este ano', '1a': '1 ano', '2a': '2 anos', '3a': '3 anos', '5a': '5 anos', data: 'Data',
};

/** Simulação salva, com o resumo que a linha minimizada mostra. */
export interface SimulacaoResumo {
  id: number;
  nome: string;
  config: ConfigBacktest;
  inicio: string;
  fim: string | null;
  capitalInicial: number;
  patrimonioFinal: number;
  comEstrategias: { metricas: Metricas | null; pontos: { data: string; cota: number; valor: number }[] };
  semEstrategias: { metricas: Metricas | null; pontos: { data: string; cota: number; valor: number }[] };
  precisao: { foraDoCalculo: { custoConfigurado: number; custo01pp: number } };
  estrategias: { versaoId: number; codigo: string | null; nome: string; nomeTipo: string }[];
  compras: number;
  vendas: number;
  /** Estratégias do grupo desativadas hoje: não podem entrar num cenário novo. */
  desativadas: string[];
  calculadoEm: string;
}

export interface SimulacaoDetalhe { id: number; nome: string; config: ConfigBacktest; calculadoEm: string; resultado: ResultadoBacktest }

/** Tudo de que depende uma simulação que parte deste cenário. */
export const situacaoDoCenario = (v: DetalheCenario | undefined): string =>
  v ? JSON.stringify([v.posicoes.map((p) => [p.ticker, p.quantidade, p.cotacao]), v.resumo.caixa, v.carteira.caixaPctCdi, v.carteira.custoOperacaoPct, v.carteira.valorMinimoOperacao ?? 0, v.carteira.cotaResidual ?? 0]) : '';

export interface ResultadoBacktest {
  inicio: string;
  fim: string | null;
  partida: PartidaBacktest;
  capitalInicial: number;
  comEstrategias: { metricas: Metricas | null; pontos: { data: string; cota: number; valor: number }[] };
  semEstrategias: { metricas: Metricas | null; pontos: { data: string; cota: number; valor: number }[] };
  cdi: { data: string; cota: number }[];
  estrategias: { versaoId: number; codigo?: string | null; nome: string; versao: number; tipo: string; nomeTipo: string; parametros?: Record<string, unknown>; ajustada?: boolean; fatia?: ConfigFatia | null; descricaoFatia?: string | null; parte?: ParteFatia | null; operacoes: number; compras: number; vendas: number; lucroRealizado: number; pendentes: Ordem[] }[];
  parteLivre?: ParteFatia | null;
  posicoesFinais: { ticker: string; quantidade: number; precoMedio: number; valor: number; peso: number }[];
  caixaFinal: number;
  patrimonioFinal: number;
  operacoes: (OperacaoVirtual & { estrategia: string; lucro: number | null })[];
  avisos: string[];
  /** Primeiro dia com CDI no banco. */
  cdiDesde: string | null;
  evolucaoAtivos: EvolucaoAtivos;
  precisao: {
    porAtivo: { ticker: string; com: number; sem: number; diferenca: number; operacoes: number; quantidadeFinalCom: number; quantidadeFinalSem: number; variacaoPreco: number | null }[];
    caixa: { com: number; sem: number; diferenca: number };
    diferencaTotal: number;
    aportesEstrategias: number;
    conferencia: { patrimonioSerie: number | null; patrimonioRecalculado: number; diferenca: number | null };
    foraDoCalculo: {
      operacoes: number; giro: number; custoConfigurado: number; custo01: number; custo05: number; custo01pp: number; custo05pp: number;
      lucroRealizado: number; impostoEstimado: number; irMin: number; irMax: number; irMaxPp: number; semCotacaoNoInicio: string[]; ativos: number;
    };
  };
  auditoria: {
    maioresDias: { data: string; anterior: string; variacao: number; contribuicoes: { ticker: string; de: number; para: number; variacaoAtivo: number; contribuicao: number }[] }[];
    saltos: { ticker: string; data: string; anterior: string; de: number; para: number; variacao: number }[];
    lacunas: { ticker: string; de: string; ate: string; dias: number }[];
  };
}
