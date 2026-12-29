import type { ISODate, Ratio } from './contratos';

/* ---------- Ajustes ---------- */

export type IdProvedor = 'gemini' | 'openai' | 'claude';
export interface LimitesAgente {
  custoMensalUsd: number;
  custoPesquisaUsd: number;
  chamadasPesquisa: number;
  simulacoesPesquisa: number;
  experimentosPesquisa: number;
  minutosPesquisa: number;
}
export interface ProvedorAgente {
  id: IdProvedor;
  nome: string;
  ondeCriar: string;
  modelo: string;
  /** Últimos 4 caracteres da chave guardada. A chave inteira nunca volta do servidor. */
  chaveFinal: string | null;
  modelos: string[];
  precoConhecido: boolean;
  /** US$ por milhão de tokens. */
  preco: { entrada: number; saida: number };
  testadoEm: string | null;
  conectado: boolean;
  ferramentas: boolean | null;
}
export interface ConfigAgente {
  disponivel: boolean;
  ativo: boolean;
  provedor: IdProvedor;
  lerCarteira: boolean;
  limites: LimitesAgente;
  faixas: Record<keyof LimitesAgente, { padrao: number; minimo: number; maximo: number }>;
  consumoMes: { custoUsd: number; chamadas: number; tokensEntrada: number; tokensSaida: number };
  provedores: ProvedorAgente[];
}

/* ---------- Pesquisas ---------- */

export type EstadoPesquisa = 'RASCUNHO' | 'ENFILEIRADA' | 'EXECUTANDO' | 'CONCLUIDA' | 'FALHOU' | 'CANCELADA' | 'LIMITE_ATINGIDO' | 'AGUARDANDO_DADOS';
export type SituacaoExperimento = 'RASCUNHO' | 'TESTADA' | 'CANDIDATA' | 'VALIDADA_HISTORICAMENTE' | 'EM_ACOMPANHAMENTO' | 'DESCARTADA' | 'INCONCLUSIVA';
export type NomeJanela = 'TREINO' | 'VALIDACAO' | 'TESTE';

export type PartidaPesquisa =
  | { tipo: 'CAPITAL'; capital: number }
  | { tipo: 'ALOCACAO'; capital: number; alocacao: { ticker: string; percentual: number }[] }
  | { tipo: 'CENARIO'; cenarioId: number }
  | { tipo: 'REAL' };
export interface PoliticasPesquisa { valorMinimoOperacao: number; cotaResidual: number; carenciaVendaDias: number; custoOperacaoPct: number; caixaPctCdi: number }
export interface CriteriosPesquisa {
  drawdownMaximoPct: number;
  superarManter: boolean;
  superarCdi: boolean;
  minimoOperacoes: number;
  giroMaximoAnual: number | null;
  pesoMaximoAtivoPct: number | null;
}
export interface LimitesPesquisa { custoUsd: number; chamadas: number; simulacoes: number; experimentos: number; minutos: number }
export interface PlanoPedido {
  universo: string[];
  partida: PartidaPesquisa;
  inicio: ISODate;
  fim?: ISODate;
  tipos: string[];
  politicas: PoliticasPesquisa;
  criterios: CriteriosPesquisa;
}
export interface PlanoPesquisa extends PlanoPedido {
  fim: ISODate;
  janelas: Record<NomeJanela, { inicio: ISODate; fim: ISODate; pregoes: number }>;
  limites: LimitesPesquisa;
}
export interface PedidoPesquisa { nome: string; objetivo: string; plano: PlanoPedido; limites?: Partial<LimitesPesquisa>; origemId?: number | null }

export interface ResumoPesquisa {
  id: number;
  nome: string;
  objetivo: string;
  estado: EstadoPesquisa;
  etapa: string | null;
  cancelando: boolean;
  custoUsd: number;
  simulacoes: number;
  universo: string[];
  criadoEm: string;
  concluidoEm: string | null;
  experimentos: number;
  validadas: number;
  propostasPendentes: number;
}
export interface PaginaPesquisas { total: number; pagina: number; porPagina: number; pesquisas: ResumoPesquisa[] }

export interface ResumoJanela {
  inicio: ISODate;
  fim: ISODate;
  rentabilidade: Ratio;
  rentabilidadeAnualizada: Ratio | null;
  cdi: Ratio;
  percentualCdi: Ratio | null;
  drawdownMaximo: Ratio;
  volatilidadeAnual: Ratio | null;
  retornoRisco: number | null;
  patrimonioInicial: number;
  patrimonioFinal: number;
  compras: number;
  vendas: number;
  giroAnual: number | null;
  pesoMaximo: { ticker: string; peso: Ratio } | null;
  taxas: number;
  impostoEstimado: number;
}
export type Janelas = Partial<Record<NomeJanela, ResumoJanela>>;
export interface Experimento {
  id: number;
  numero: number;
  nome: string;
  hipotese: string;
  situacao: SituacaoExperimento;
  motivos: string[];
  tipos: string[];
  janelas: Janelas;
}
export interface RegraDescrita {
  tipo: string;
  nome: string;
  fatia: { tipo: 'PCT' | 'VALOR'; valor: number } | null;
  regras: string[];
}
export interface Proposta {
  id: number;
  pesquisaId: number;
  experimentoId: number;
  experimento: number;
  nome: string;
  justificativa: string;
  impressao: string;
  estado: 'PENDENTE' | 'APROVADA' | 'REJEITADA' | 'EXPIRADA';
  expiraEm: string;
  cenario: { id: number; nome: string; arquivado: boolean } | null;
  partida: PartidaPesquisa;
  descricaoPartida: string;
  politicas: PoliticasPesquisa;
  regras: RegraDescrita[];
  teste: ResumoJanela | null;
}
export interface AcompanhamentoPesquisa {
  cenarioId: number;
  nome: string;
  desde: ISODate;
  pregoes: number;
  processadoAte: ISODate | null;
  realizado: { rentabilidade: Ratio; cdi: Ratio; drawdownMaximo: Ratio } | null;
  esperado: { rentabilidadeAnualizada: Ratio | null; drawdownMaximo: Ratio } | null;
  operacoes: number;
  amostraPequena: boolean;
  alertas: string[];
}
export interface EventoPesquisa {
  id: number;
  tipo: string;
  nome: string;
  situacao: string;
  resumo: string | null;
  modelo: string | null;
  tokensEntrada: number;
  tokensSaida: number;
  custoUsd: number;
  duracaoMs: number | null;
  criadoEm: string;
}
export interface DetalhePesquisa {
  id: number;
  origemId: number | null;
  nome: string;
  objetivo: string;
  plano: PlanoPesquisa;
  estado: EstadoPesquisa;
  etapa: string | null;
  provedor: string | null;
  modelo: string | null;
  versaoInstrucao: string | null;
  referencias: { manter: Janelas; vigente?: { nome: string; regras: string[]; janelas: Janelas } | null } | null;
  chamadas: number;
  simulacoes: number;
  custoUsd: number;
  segundos: number;
  usosValidacao: number;
  relatorio: string | null;
  avisos: string[];
  erro: string | null;
  cancelando: boolean;
  proximaTentativaEm: string | null;
  criadoEm: string;
  concluidoEm: string | null;
  impressao: string;
  cenarioPartida: string | null;
  naFrente: number;
  nomesTipos: Record<string, string>;
  dados: { assinatura: string; capturadoEm?: string; desde?: string; fim?: string; fonte?: string; avisos?: string[] } | null;
  experimentos: Experimento[];
  buscas: { id: number; tipo: string; simulacoes: number; pontos: number }[];
  eventos: EventoPesquisa[];
  propostas?: Proposta[];
  acompanhamento?: AcompanhamentoPesquisa[];
}
export interface DetalheExperimento {
  id: number;
  numero: number;
  nome: string;
  hipotese: string;
  situacao: SituacaoExperimento;
  motivos: string[];
  assinatura: string;
  regras: RegraDescrita[];
  resultados: {
    janelas: Janelas;
    avisos: string[];
    walkForward?: { teste: { inicio: ISODate; fim: ISODate }; reotimizado: Ratio; fixo: Ratio; manter: Ratio; cdi: Ratio }[];
    sensibilidade?: { vizinhos: unknown[]; acimaDeManter: Ratio | null; custoMaior: { custoOperacaoPct: number; rentabilidade: Ratio } };
    auditoria?: Partial<Record<NomeJanela, { problemas: string[] }>>;
  };
  referencias: DetalhePesquisa['referencias'];
  janelas: {
    nome: NomeJanela;
    inicio: ISODate;
    fim: ISODate;
    serie: { data: ISODate; candidato: Ratio; manter: Ratio }[];
    operacoes: { data: ISODate; tipo: string; ticker: string | null; quantidade: number; preco: number | null; valor: number; motivo: string | null; regra: string | null }[];
  }[];
}

/* ---------- Conversa ---------- */

export interface ResumoConversa { id: number; titulo: string; pesquisaId: number | null; atualizadoEm: string }
export interface Conversa {
  id: number;
  titulo: string;
  pesquisaId: number | null;
  mensagens: { id: number; autor: 'PESSOA' | 'AGENTE'; situacao: 'PRONTA' | 'RESPONDENDO' | 'FALHOU'; texto: string; consultas: { nome: string; erro: boolean }[]; modelo: string | null }[];
}

/* ---------- Textos ---------- */

export const ESTADO_PESQUISA: Record<EstadoPesquisa, { rotulo: string; selo: string }> = {
  RASCUNHO: { rotulo: 'A confirmar', selo: 'badge-aviso' },
  ENFILEIRADA: { rotulo: 'Na fila', selo: '' },
  EXECUTANDO: { rotulo: 'Pesquisando', selo: 'badge-ok' },
  CONCLUIDA: { rotulo: 'Concluída', selo: '' },
  FALHOU: { rotulo: 'Falhou', selo: 'badge-neg' },
  CANCELADA: { rotulo: 'Cancelada', selo: '' },
  LIMITE_ATINGIDO: { rotulo: 'Parou no limite', selo: 'badge-aviso' },
  AGUARDANDO_DADOS: { rotulo: 'Esperando cotações', selo: 'badge-aviso' },
};
export const SITUACAO_EXPERIMENTO: Record<SituacaoExperimento, { rotulo: string; selo: string }> = {
  RASCUNHO: { rotulo: 'Sem teste', selo: '' },
  TESTADA: { rotulo: 'Testada', selo: '' },
  CANDIDATA: { rotulo: 'Candidata', selo: 'badge-aviso' },
  VALIDADA_HISTORICAMENTE: { rotulo: 'Passou no teste final', selo: 'badge-ok' },
  EM_ACOMPANHAMENTO: { rotulo: 'Em acompanhamento', selo: 'badge-ok' },
  DESCARTADA: { rotulo: 'Descartada', selo: '' },
  INCONCLUSIVA: { rotulo: 'Inconclusiva', selo: 'badge-aviso' },
};
export const NOME_JANELA: Record<NomeJanela, string> = { TREINO: 'Treino', VALIDACAO: 'Validação', TESTE: 'Teste final' };
export const JANELAS: NomeJanela[] = ['TREINO', 'VALIDACAO', 'TESTE'];

/** O servidor trabalha sozinho nestes estados: a tela só acompanha. */
export const emAndamento = (e: EstadoPesquisa) => e === 'ENFILEIRADA' || e === 'EXECUTANDO' || e === 'AGUARDANDO_DADOS';
export const podeRetomar = (e: EstadoPesquisa) => e === 'FALHOU' || e === 'CANCELADA' || e === 'LIMITE_ATINGIDO' || e === 'AGUARDANDO_DADOS';

const dolar = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' });
/** Custo de IA: abaixo de um centavo mostra "< US$ 0,01" em vez de zero. */
export const fmtUSD = (v: number) => (v > 0 && v < 0.01 ? `< ${dolar.format(0.01)}` : dolar.format(v));

/** 0.1 -> '0,1' */
export const fmtNum = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** 'wrld11, bova11 IVVB11' -> ['WRLD11','BOVA11','IVVB11'] */
export const lerAtivos = (texto: string): string[] => [...new Set(texto.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean))];

/** Primeiras palavras do texto, sem cortar no meio de uma. */
export function resumir(texto: string, maximo = 60): string {
  const t = texto.trim().replace(/\s+/g, ' ');
  return t.length <= maximo ? t.replace(/[.,;:]$/, '') : `${t.slice(0, maximo - 1).replace(/[\s.,;:]*\s\S*$/, '')}…`;
}

export function descreverPartida(p: PartidaPesquisa, cenario: string | null, brl: (v: number) => string): string {
  switch (p.tipo) {
    case 'CAPITAL': return `${brl(p.capital)} em caixa`;
    case 'ALOCACAO': return `${brl(p.capital)}: ${p.alocacao.map((a) => `${a.ticker} ${fmtNum(a.percentual)}%`).join(', ')}`;
    case 'CENARIO': return `Cenário ${cenario ?? p.cenarioId}`;
    case 'REAL': return 'Composição da sua carteira';
  }
}

export function descreverCriterios(c: CriteriosPesquisa): string[] {
  return [
    `Queda máxima de ${fmtNum(c.drawdownMaximoPct)}%`,
    ...(c.superarManter ? ['Render mais que não fazer nada'] : []),
    ...(c.superarCdi ? ['Render mais que o CDI'] : []),
    ...(c.minimoOperacoes ? [`Pelo menos ${c.minimoOperacoes} ${c.minimoOperacoes === 1 ? 'operação' : 'operações'}`] : []),
    ...(c.giroMaximoAnual ? [`Giro de até ${fmtNum(c.giroMaximoAnual)}× o patrimônio por ano`] : []),
    ...(c.pesoMaximoAtivoPct ? [`Nenhum ativo acima de ${fmtNum(c.pesoMaximoAtivoPct)}%`] : []),
  ];
}

export type TrechoTexto = { texto: string; forte: boolean };
export type BlocoTexto = { tipo: 'titulo' | 'paragrafo'; trechos: TrechoTexto[] } | { tipo: 'lista'; itens: TrechoTexto[][] };

const trechos = (s: string): TrechoTexto[] =>
  s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((t) => (/^\*\*[^*]+\*\*$/.test(t) ? { texto: t.slice(2, -2), forte: true } : { texto: t.replace(/`([^`]*)`/g, '$1'), forte: false }));

/**
 * Texto do modelo em blocos simples (títulos, parágrafos, listas e negrito). Nada vira HTML:
 * o que o modelo escreve entra na tela sempre como texto.
 */
export function blocosDeTexto(texto: string): BlocoTexto[] {
  const blocos: BlocoTexto[] = [];
  let continua = false; // a linha anterior era do mesmo parágrafo
  for (const bruta of texto.split('\n')) {
    const l = bruta.trim();
    const titulo = l.match(/^#{1,6}\s+(.*)$/);
    const item = l.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    const ultimo = blocos.at(-1);
    if (!l || /^(-{3,}|\|?[\s:|-]+\|)$/.test(l)) { continua = false; continue; }
    if (titulo) blocos.push({ tipo: 'titulo', trechos: trechos(titulo[1].replace(/\*\*/g, '')) });
    else if (item) {
      if (ultimo?.tipo === 'lista') ultimo.itens.push(trechos(item[1]));
      else blocos.push({ tipo: 'lista', itens: [trechos(item[1])] });
    } else {
      const t = l.startsWith('|') ? l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join(' · ') : l;
      if (continua && ultimo?.tipo === 'paragrafo' && !l.startsWith('|')) ultimo.trechos.push(...trechos(` ${t}`));
      else blocos.push({ tipo: 'paragrafo', trechos: trechos(t) });
    }
    continua = !titulo && !item;
  }
  return blocos;
}
